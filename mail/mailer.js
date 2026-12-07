'use strict';
/*
 * Sending email with no dependencies.
 *
 * Transports:
 *   smtp     Any SMTP provider (Resend, Postmark, Mailgun, SendGrid, Amazon SES,
 *            Gmail, your host's mail server...). Supports implicit TLS (port 465),
 *            STARTTLS (port 587, the default) and AUTH PLAIN / LOGIN.
 *   console  Prints emails to the terminal. Used in development when no SMTP
 *            server is configured, so you can click reset links locally.
 *   memory   Keeps emails in an array. Used by the tests.
 */
const net = require('node:net');
const tls = require('node:tls');
const os = require('node:os');
const crypto = require('node:crypto');

// Deliberately strict: no spaces, quotes, angle brackets or line breaks,
// which also rules out header injection.
const EMAIL_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
const isEmail = (s) => typeof s === 'string' && s.length <= 254 && EMAIL_RE.test(s);

/** "Name <addr@x>" or "addr@x" → { name, address } */
function parseFrom(from) {
  const m = /^\s*(?:"?([^"<]*?)"?\s*)?<([^>]+)>\s*$/.exec(from || '');
  const address = m ? m[2].trim() : String(from || '').trim();
  const name = m && m[1] ? m[1].trim() : '';
  if (!isEmail(address)) throw new Error(`MAIL_FROM is not a valid address: ${from}`);
  if (/[\r\n]/.test(name)) throw new Error('MAIL_FROM name contains a line break');
  return { name, address };
}

/** RFC 2047 encode a header value if it isn't plain ASCII. */
function encodeHeader(value) {
  if (/[\r\n]/.test(value)) throw new Error('Header contains a line break');
  return /^[\x20-\x7e]*$/.test(value) ? value : `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`;
}
const b64lines = (s) => Buffer.from(s, 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n');

/** Build a complete MIME message with plain-text and HTML parts. */
function buildMessage({ from, to, subject, text, html, date = new Date() }) {
  const sender = parseFrom(from);
  if (!isEmail(to)) throw new Error('Invalid recipient address');
  const boundary = 'b' + crypto.randomBytes(12).toString('hex');
  const fromHeader = sender.name ? `${encodeHeader(sender.name)} <${sender.address}>` : sender.address;
  const domain = sender.address.split('@')[1];
  const headers = [
    `From: ${fromHeader}`,
    `To: ${to}`,
    `Subject: ${encodeHeader(subject)}`,
    `Date: ${date.toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${crypto.randomBytes(16).toString('hex')}@${domain}>`,
    'MIME-Version: 1.0',
    'Auto-Submitted: auto-generated',
  ];
  let body;
  if (html) {
    headers.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);
    body = [
      `--${boundary}`, 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', b64lines(text),
      `--${boundary}`, 'Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: base64', '', b64lines(html),
      `--${boundary}--`, '',
    ].join('\r\n');
  } else {
    headers.push('Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64');
    body = b64lines(text) + '\r\n';
  }
  return { envelope: { from: sender.address, to }, data: headers.join('\r\n') + '\r\n\r\n' + body };
}

/* ---------- SMTP client ---------- */
class SmtpError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}

/** Reads SMTP replies (including multi-line "250-..." ones) from a socket. */
function replyReader(getSocket) {
  let buffer = '';
  let waiting = null;
  const queue = [];
  let lines = [];
  const onData = (chunk) => {
    buffer += chunk.toString('utf8');
    let i;
    while ((i = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, i).replace(/\r$/, '');
      buffer = buffer.slice(i + 1);
      lines.push(line);
      if (/^\d{3}(?: |$)/.test(line)) { // last line of a reply
        const reply = { code: Number(line.slice(0, 3)), lines: lines.map((l) => l.slice(4)) };
        lines = [];
        if (waiting) { const w = waiting; waiting = null; w.resolve(reply); } else queue.push(reply);
      }
    }
  };
  const fail = (err) => { if (waiting) { const w = waiting; waiting = null; w.reject(err); } };
  return {
    attach(sock) { sock.on('data', onData); sock.on('error', fail); sock.on('close', () => fail(new SmtpError('Connection closed by mail server'))); },
    detach(sock) { sock.removeListener('data', onData); sock.removeAllListeners('error'); sock.removeAllListeners('close'); },
    next() {
      if (queue.length) return Promise.resolve(queue.shift());
      return new Promise((resolve, reject) => { waiting = { resolve, reject }; });
    },
    get socket() { return getSocket(); },
  };
}

/**
 * Send one message over SMTP.
 * secure: 'tls' (implicit TLS, port 465), 'starttls' (upgrade, port 587; the
 * default and required unless disabled) or 'none' (local test servers only).
 */
async function smtpSend({ host, port, secure = 'starttls', user, pass, timeoutMs = 20000, tlsOptions = {}, name = os.hostname() }, { envelope, data }) {
  let sock;
  const reader = replyReader(() => sock);
  const connect = () => new Promise((resolve, reject) => {
    const opts = { host, port, servername: host, ...tlsOptions };
    sock = secure === 'tls' ? tls.connect(opts, resolve) : net.connect({ host, port }, resolve);
    sock.once('error', reject);
  });
  const write = (line) => sock.write(line + '\r\n');
  const expect = async (codes, what) => {
    const reply = await reader.next();
    if (!codes.includes(reply.code)) throw new SmtpError(`${what} failed: ${reply.code} ${reply.lines.join(' ')}`, reply.code);
    return reply;
  };
  const command = async (line, codes, what = line.split(' ')[0]) => { write(line); return expect(codes, what); };

  const timer = setTimeout(() => sock && sock.destroy(new SmtpError('Mail server timed out')), timeoutMs);
  try {
    await connect();
    reader.attach(sock);
    await expect([220], 'Greeting');
    let ehlo = await command(`EHLO ${name}`, [250], 'EHLO');
    if (secure === 'starttls') {
      if (!ehlo.lines.some((l) => /^STARTTLS\b/i.test(l))) throw new SmtpError('Mail server does not offer STARTTLS; refusing to send without encryption');
      await command('STARTTLS', [220]);
      reader.detach(sock);
      sock = await new Promise((resolve, reject) => {
        const s = tls.connect({ socket: sock, servername: host, ...tlsOptions }, () => resolve(s));
        s.once('error', reject);
      });
      reader.attach(sock);
      ehlo = await command(`EHLO ${name}`, [250], 'EHLO');
    }
    if (user) {
      const auth = ehlo.lines.find((l) => /^AUTH\b/i.test(l)) || '';
      if (/\bPLAIN\b/i.test(auth) || !/\bLOGIN\b/i.test(auth)) {
        await command('AUTH PLAIN ' + Buffer.from(`\0${user}\0${pass || ''}`).toString('base64'), [235], 'Login');
      } else {
        await command('AUTH LOGIN', [334], 'Login');
        await command(Buffer.from(user).toString('base64'), [334], 'Login');
        await command(Buffer.from(pass || '').toString('base64'), [235], 'Login');
      }
    }
    await command(`MAIL FROM:<${envelope.from}>`, [250], 'MAIL FROM');
    await command(`RCPT TO:<${envelope.to}>`, [250, 251], 'RCPT TO');
    await command('DATA', [354]);
    // Dot-stuffing: a line starting with "." gets an extra "."
    sock.write(data.replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..') + '\r\n.\r\n');
    const done = await expect([250], 'Sending message');
    // The message is accepted at this point; a missing goodbye doesn't matter.
    const quit = command('QUIT', [221]).catch(() => {});
    let quitTimer;
    await Promise.race([quit, new Promise((r) => { quitTimer = setTimeout(r, 2000); })]);
    clearTimeout(quitTimer);
    return { response: done.lines.join(' ') };
  } finally {
    clearTimeout(timer);
    if (sock) sock.end();
  }
}

/* ---------- email provider APIs (HTTPS) ---------- */
// Some hosts block SMTP: Render's free plan blocks ports 25, 465 and 587.
// Providers' web APIs work everywhere because they use ordinary HTTPS.
const API_DEFAULTS = {
  resend: 'https://api.resend.com',
  brevo: 'https://api.brevo.com',
};

class EmailApiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

async function postJson(url, headers, body, timeoutMs) {
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new EmailApiError(err.name === 'TimeoutError' ? 'Email provider timed out' : `Couldn’t reach the email provider: ${err.message}`);
  }
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* not JSON */ }
  if (!res.ok) {
    const detail = (data && (data.message || data.error || (data.code && `${data.code}`))) || text.slice(0, 200) || res.statusText;
    throw new EmailApiError(`Email provider refused the message (${res.status}): ${detail}`, res.status);
  }
  return data || {};
}

/** Send with Resend (resend.com): POST /emails with a Bearer API key. */
function resendTransport({ apiKey, apiBase = API_DEFAULTS.resend, timeoutMs = 15000 }) {
  return async (from, msg) => {
    const data = await postJson(`${apiBase}/emails`, { authorization: `Bearer ${apiKey}` }, {
      from: from.name ? `${from.name} <${from.address}>` : from.address,
      to: [msg.to], subject: msg.subject, text: msg.text, html: msg.html,
    }, timeoutMs);
    return { response: data.id ? `accepted as ${data.id}` : 'accepted' };
  };
}

/** Send with Brevo (brevo.com): POST /v3/smtp/email with an api-key header. */
function brevoTransport({ apiKey, apiBase = API_DEFAULTS.brevo, timeoutMs = 15000 }) {
  return async (from, msg) => {
    const data = await postJson(`${apiBase}/v3/smtp/email`, { 'api-key': apiKey }, {
      sender: from.name ? { name: from.name, email: from.address } : { email: from.address },
      to: [{ email: msg.to }],
      subject: msg.subject,
      // Brevo takes one body type per message; the HTML version already
      // contains everything the text version does, including the link.
      htmlContent: msg.html || `<pre>${String(msg.text).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))}</pre>`,
    }, timeoutMs);
    return { response: data.messageId ? `accepted as ${data.messageId}` : 'accepted' };
  };
}

/* ---------- mailer ---------- */
const NEEDS_FROM = ['smtp', 'resend', 'brevo'];

function createMailer(config = {}) {
  if (NEEDS_FROM.includes(config.transport) && !config.from) {
    throw new Error('MAIL_FROM is required when sending email, e.g. "Running planner <no-reply@yourdomain.com>"');
  }
  const from = config.from || 'Running planner <no-reply@planner.local>';
  const sender = parseFrom(from); // fail fast on a bad MAIL_FROM

  if (config.transport === 'memory') {
    const sent = [];
    return {
      kind: 'memory', sent,
      async send(msg) { const built = buildMessage({ from, ...msg }); sent.push({ ...msg, raw: built.data }); return { response: 'stored' }; },
    };
  }
  if (config.transport === 'smtp') {
    if (!config.host) throw new Error('SMTP_HOST is required to send email');
    const secure = config.secure || (Number(config.port) === 465 ? 'tls' : 'starttls');
    const port = Number(config.port) || (secure === 'tls' ? 465 : 587);
    const opts = { host: config.host, port, secure, user: config.user, pass: config.pass, tlsOptions: config.tlsOptions };
    return { kind: 'smtp', describe: `SMTP server ${config.host}:${port}`, send: (msg) => smtpSend(opts, buildMessage({ from, ...msg })) };
  }
  if (config.transport === 'resend' || config.transport === 'brevo') {
    if (!config.apiKey) throw new Error(`An API key is required to send email with ${config.transport}`);
    const send = (config.transport === 'resend' ? resendTransport : brevoTransport)(config);
    const name = config.transport === 'resend' ? 'Resend' : 'Brevo';
    return {
      kind: config.transport,
      describe: `${name} (web API)`,
      async send(msg) {
        buildMessage({ from, ...msg }); // same address and header checks as SMTP
        return send(sender, msg);
      },
    };
  }
  const log = config.log || console.log;
  return {
    kind: 'console',
    describe: 'printed to this log (no email provider set up)',
    async send(msg) {
      buildMessage({ from, ...msg }); // same validation as real sending
      log(`\n----- Email (not sent: no email provider configured) -----\nTo: ${msg.to}\nSubject: ${msg.subject}\n\n${msg.text}\n----------------------------------------------------------\n`);
      return { response: 'logged' };
    },
  };
}

/**
 * Build a mailer from environment variables. The first one configured wins:
 * RESEND_API_KEY, then BREVO_API_KEY, then SMTP_HOST. With none of them,
 * emails are printed to the log, which is what you want when developing.
 */
function mailerFromEnv(env = process.env) {
  const common = { from: env.MAIL_FROM };
  if (env.RESEND_API_KEY) return createMailer({ ...common, transport: 'resend', apiKey: env.RESEND_API_KEY });
  if (env.BREVO_API_KEY) return createMailer({ ...common, transport: 'brevo', apiKey: env.BREVO_API_KEY });
  if (env.SMTP_HOST) {
    return createMailer({
      ...common, transport: 'smtp', host: env.SMTP_HOST, port: env.SMTP_PORT,
      secure: env.SMTP_SECURE, user: env.SMTP_USER, pass: env.SMTP_PASS,
    });
  }
  return createMailer({ ...common, transport: 'console' });
}

module.exports = { createMailer, mailerFromEnv, buildMessage, smtpSend, isEmail, SmtpError, EmailApiError };
