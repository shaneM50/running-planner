'use strict';
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { createMailer, mailerFromEnv, buildMessage, smtpSend, isEmail, SmtpError } = require('../mail/mailer');
const templates = require('../mail/templates');

/**
 * A tiny fake SMTP server. `ehlo` lists the extensions it advertises;
 * `replies` can override the reply to a command (e.g. { RCPT: '550 No such user' }).
 */
async function fakeSmtp({ ehlo = ['AUTH PLAIN LOGIN'], replies = {} } = {}) {
  const session = { commands: [], data: '' };
  const server = net.createServer((sock) => {
    let buf = '', inData = false, loginStep = 0;
    sock.write('220 fake.smtp ESMTP ready\r\n');
    sock.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (inData) {
          if (line === '.') { inData = false; sock.write('250 2.0.0 Queued as ABC123\r\n'); }
          else session.data += line + '\r\n';
          continue;
        }
        session.commands.push(line);
        if (loginStep === 1) { loginStep = 2; sock.write('334 UGFzc3dvcmQ6\r\n'); continue; }
        if (loginStep === 2) { loginStep = 0; sock.write('235 2.7.0 Authenticated\r\n'); continue; }
        const verb = line.split(/[ :]/)[0].toUpperCase();
        if (replies[verb]) { sock.write(replies[verb] + '\r\n'); continue; }
        if (verb === 'EHLO') sock.write(['250-fake.smtp hello', ...ehlo.map((e) => '250-' + e)].join('\r\n').replace(/250-([^\r]*)$/, '250 $1') + '\r\n');
        else if (verb === 'AUTH' && /^AUTH LOGIN$/i.test(line)) { loginStep = 1; sock.write('334 VXNlcm5hbWU6\r\n'); }
        else if (verb === 'AUTH') sock.write('235 2.7.0 Authenticated\r\n');
        else if (verb === 'DATA') { inData = true; sock.write('354 Go ahead\r\n'); }
        else if (verb === 'QUIT') { sock.write('221 Bye\r\n'); sock.end(); }
        else sock.write('250 OK\r\n');
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { session, port: server.address().port, close: () => new Promise((r) => server.close(r)) };
}

const msg = (over = {}) => buildMessage({
  from: 'Running planner <no-reply@planner.example>', to: 'runner@example.com',
  subject: 'Reset your password', text: 'Hello\n.hidden line\nBye', html: '<p>Hello</p>', ...over,
});
const decodePart = (data, type) => {
  const m = new RegExp(`Content-Type: ${type}; charset=utf-8\\r\\nContent-Transfer-Encoding: base64\\r\\n\\r\\n([A-Za-z0-9+/=\\r\\n]+?)\\r\\n--`).exec(data);
  return Buffer.from(m[1].replace(/\r\n/g, ''), 'base64').toString('utf8');
};

describe('addresses', () => {
  test('accepts normal addresses and rejects risky ones', () => {
    for (const ok of ['a@example.com', 'first.last+tag@sub.example.co.uk', "o'neil@example.ie"]) assert.ok(isEmail(ok), ok);
    for (const bad of ['', 'a', 'a@b', 'a b@example.com', 'a@example.com\r\nBcc: x@y.com', '<a@example.com>', 'a@-example.com', 'x'.repeat(250) + '@e.com', null, 5]) {
      assert.ok(!isEmail(bad), String(bad));
    }
  });
});

describe('building messages', () => {
  test('has the right headers and both text and HTML parts', () => {
    const { envelope, data } = msg();
    assert.deepEqual(envelope, { from: 'no-reply@planner.example', to: 'runner@example.com' });
    assert.match(data, /^From: Running planner <no-reply@planner\.example>\r\n/);
    assert.match(data, /\r\nTo: runner@example\.com\r\n/);
    assert.match(data, /\r\nSubject: Reset your password\r\n/);
    assert.match(data, /\r\nMessage-ID: <[0-9a-f]{32}@planner\.example>\r\n/);
    assert.match(data, /\r\nContent-Type: multipart\/alternative; boundary="b[0-9a-f]{24}"\r\n/);
    assert.equal(decodePart(data, 'text/plain'), 'Hello\n.hidden line\nBye');
    assert.equal(decodePart(data, 'text/html'), '<p>Hello</p>');
  });

  test('encodes non-ASCII subjects and sender names', () => {
    const { data } = msg({ from: 'Planificador ñ <no-reply@planner.example>', subject: 'Contraseña' });
    assert.match(data, /Subject: =\?UTF-8\?B\?Q29udHJhc2XDsWE=\?=/);
    assert.match(data, /From: =\?UTF-8\?B\?[A-Za-z0-9+/=]+\?= <no-reply@planner\.example>/);
  });

  test('refuses line breaks in headers and bad addresses', () => {
    assert.throws(() => msg({ subject: 'Hi\r\nBcc: x@example.com' }), /line break/);
    assert.throws(() => msg({ to: 'not an address' }), /Invalid recipient/);
    assert.throws(() => msg({ from: 'nobody' }), /MAIL_FROM/);
  });

  test('plain-text-only messages work too', () => {
    const { data } = msg({ html: undefined });
    assert.match(data, /Content-Type: text\/plain; charset=utf-8/);
    assert.ok(!data.includes('multipart'));
  });
});

describe('SMTP client', () => {
  test('sends a message with AUTH PLAIN, and dot-stuffs lines starting with "."', async () => {
    const s = await fakeSmtp();
    try {
      const r = await smtpSend({ host: '127.0.0.1', port: s.port, secure: 'none', user: 'me', pass: 'secret' }, msg());
      assert.match(r.response, /Queued/);
      const verbs = s.session.commands.map((c) => c.split(/[ :]/)[0]);
      assert.deepEqual(verbs, ['EHLO', 'AUTH', 'MAIL', 'RCPT', 'DATA', 'QUIT']);
      assert.equal(s.session.commands[1], 'AUTH PLAIN ' + Buffer.from('\0me\0secret').toString('base64'));
      assert.equal(s.session.commands[2], 'MAIL FROM:<no-reply@planner.example>');
      assert.equal(s.session.commands[3], 'RCPT TO:<runner@example.com>');
      assert.match(s.session.data, /Subject: Reset your password/);
    } finally { await s.close(); }
  });

  test('a body line that is just "." can’t end the message early', async () => {
    const s = await fakeSmtp();
    try {
      const m = msg({ html: undefined });
      m.data = m.data + '.\r\nInjected: yes\r\n';
      await smtpSend({ host: '127.0.0.1', port: s.port, secure: 'none' }, m);
      assert.match(s.session.data, /^\.\.\r\nInjected: yes/m);
      assert.ok(!s.session.commands.includes('Injected: yes'));
    } finally { await s.close(); }
  });

  test('falls back to AUTH LOGIN when that’s all the server offers', async () => {
    const s = await fakeSmtp({ ehlo: ['AUTH LOGIN'] });
    try {
      await smtpSend({ host: '127.0.0.1', port: s.port, secure: 'none', user: 'me', pass: 'secret' }, msg());
      assert.equal(s.session.commands[1], 'AUTH LOGIN');
      assert.equal(s.session.commands[2], Buffer.from('me').toString('base64'));
      assert.equal(s.session.commands[3], Buffer.from('secret').toString('base64'));
    } finally { await s.close(); }
  });

  test('skips AUTH when no username is configured', async () => {
    const s = await fakeSmtp();
    try {
      await smtpSend({ host: '127.0.0.1', port: s.port, secure: 'none' }, msg());
      assert.ok(!s.session.commands.some((c) => c.startsWith('AUTH')));
    } finally { await s.close(); }
  });

  test('refuses to send unencrypted when STARTTLS is required but not offered', async () => {
    const s = await fakeSmtp({ ehlo: ['AUTH PLAIN'] });
    try {
      await assert.rejects(smtpSend({ host: '127.0.0.1', port: s.port, secure: 'starttls', user: 'me', pass: 'secret' }, msg()), /STARTTLS/);
      assert.ok(!s.session.commands.some((c) => c.startsWith('AUTH') || c.startsWith('MAIL')), 'no credentials or mail sent in the clear');
    } finally { await s.close(); }
  });

  test('reports server errors with their code', async () => {
    const s = await fakeSmtp({ replies: { RCPT: '550 5.1.1 No such user' } });
    try {
      await assert.rejects(smtpSend({ host: '127.0.0.1', port: s.port, secure: 'none' }, msg()), (err) => {
        assert.ok(err instanceof SmtpError);
        assert.equal(err.code, 550);
        assert.match(err.message, /RCPT TO failed: 550/);
        return true;
      });
    } finally { await s.close(); }
  });

  test('reports a failed login', async () => {
    const s = await fakeSmtp({ replies: { AUTH: '535 5.7.8 Bad credentials' } });
    try {
      await assert.rejects(smtpSend({ host: '127.0.0.1', port: s.port, secure: 'none', user: 'me', pass: 'wrong' }, msg()), /Login failed: 535/);
    } finally { await s.close(); }
  });

  test('times out if the server goes quiet', async () => {
    const server = net.createServer(() => { /* never greets */ });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    try {
      await assert.rejects(smtpSend({ host: '127.0.0.1', port: server.address().port, secure: 'none', timeoutMs: 200 }, msg()), /timed out|closed/);
    } finally { await new Promise((r) => server.close(r)); }
  });

  test('fails cleanly when nothing is listening', async () => {
    const server = net.createServer();
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const port = server.address().port;
    await new Promise((r) => server.close(r));
    await assert.rejects(smtpSend({ host: '127.0.0.1', port, secure: 'none', timeoutMs: 2000 }, msg()));
  });
});

describe('mailer setup', () => {
  test('SMTP needs a host and a sender address', () => {
    assert.throws(() => createMailer({ transport: 'smtp', from: 'a@example.com' }), /SMTP_HOST/);
    assert.throws(() => createMailer({ transport: 'smtp', host: 'smtp.example.com' }), /MAIL_FROM is required/);
    assert.throws(() => createMailer({ transport: 'console', from: 'not valid' }), /MAIL_FROM/);
  });

  test('without SMTP_HOST, emails are printed instead of sent', async () => {
    const lines = [];
    const m = createMailer({ transport: 'console', log: (s) => lines.push(s) });
    await m.send({ to: 'a@example.com', subject: 'Hi', text: 'Link: https://x.example/#reset=abc' });
    assert.match(lines[0], /not sent/);
    assert.match(lines[0], /#reset=abc/);
    assert.equal(mailerFromEnv({}).kind, 'console');
    assert.equal(mailerFromEnv({ SMTP_HOST: 'smtp.example.com', MAIL_FROM: 'a@example.com' }).kind, 'smtp');
  });

  test('the SMTP mailer delivers through the configured server', async () => {
    const s = await fakeSmtp();
    try {
      const m = createMailer({ transport: 'smtp', host: '127.0.0.1', port: s.port, secure: 'none', from: 'Planner <no-reply@planner.example>' });
      await m.send({ to: 'runner@example.com', ...templates.passwordReset({ username: 'ana', link: 'https://p.example/#reset=x', minutes: 60 }) });
      assert.match(s.session.data, /Subject: Reset your password/);
    } finally { await s.close(); }
  });
});

describe('email templates', () => {
  test('include the link in both versions and escape HTML', () => {
    const t = templates.passwordReset({ email: '<b>ana</b>@example.com', link: 'https://p.example/#reset=abc', minutes: 60 });
    assert.match(t.text, /https:\/\/p\.example\/#reset=abc/);
    assert.match(t.html, /href="https:\/\/p\.example\/#reset=abc"/);
    assert.ok(!t.html.includes('<b>ana</b>'));
    assert.match(t.html, /&lt;b&gt;ana&lt;\/b&gt;/);
    const v = templates.verifyEmail({ email: 'ana@example.com', link: 'https://p.example/#verify=abc', hours: 24 });
    assert.match(v.text, /24 hours/);
    assert.match(templates.passwordChanged({ email: 'ana@example.com' }).text, /signed out/);
    const c = templates.emailChanged({ oldEmail: 'old@example.com', newEmail: 'new@example.com' });
    assert.match(c.text, /old@example\.com to new@example\.com/);
    assert.match(templates.accountDeleted({ email: 'ana@example.com' }).text, /ana@example\.com and all its data/);
  });
});

describe('SMTP over TLS', () => {
  const tls = require('node:tls');
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { execFileSync } = require('node:child_process');

  // A throwaway self-signed certificate. Skipped if openssl isn't installed.
  let key, cert;
  try {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smtp-tls-'));
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(dir, 'k.pem'), '-out', path.join(dir, 'c.pem'),
      '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost'], { stdio: 'ignore' });
    key = fs.readFileSync(path.join(dir, 'k.pem'));
    cert = fs.readFileSync(path.join(dir, 'c.pem'));
    fs.rmSync(dir, { recursive: true, force: true });
  } catch { /* no openssl */ }
  const skip = !key && 'openssl not available';

  /** Line-based SMTP conversation on a socket; returns what it saw. */
  function converse(sock, session, { onStarttls, encrypted }) {
    let buf = '', inData = false;
    const onData = (chunk) => {
      buf += chunk.toString('utf8');
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (inData) { if (line === '.') { inData = false; sock.write('250 Queued\r\n'); } else session.data += line + '\r\n'; continue; }
        session.commands.push({ line, encrypted });
        const verb = line.split(/[ :]/)[0].toUpperCase();
        if (verb === 'EHLO') sock.write(encrypted ? '250-hi\r\n250 AUTH PLAIN\r\n' : '250-hi\r\n250 STARTTLS\r\n');
        else if (verb === 'STARTTLS') { sock.write('220 Ready\r\n'); sock.removeListener('data', onData); onStarttls(); return; }
        else if (verb === 'AUTH') sock.write('235 OK\r\n');
        else if (verb === 'DATA') { inData = true; sock.write('354 Go\r\n'); }
        else if (verb === 'QUIT') { sock.write('221 Bye\r\n'); sock.end(); }
        else sock.write('250 OK\r\n');
      }
    };
    sock.on('data', onData);
    sock.on('error', () => {});
  }

  test('upgrades with STARTTLS before logging in', { skip }, async () => {
    const session = { commands: [], data: '' };
    const server = net.createServer((raw) => {
      raw.write('220 ready\r\n');
      converse(raw, session, {
        encrypted: false,
        onStarttls: () => {
          const secure = new tls.TLSSocket(raw, { isServer: true, key, cert });
          converse(secure, session, { encrypted: true, onStarttls: () => {} });
        },
      });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    try {
      await smtpSend({ host: 'localhost', port: server.address().port, secure: 'starttls', user: 'me', pass: 'secret', tlsOptions: { ca: cert } }, msg());
      const auth = session.commands.find((c) => c.line.startsWith('AUTH'));
      assert.ok(auth && auth.encrypted, 'password only sent after encryption');
      assert.ok(session.commands.filter((c) => c.line.startsWith('MAIL')).every((c) => c.encrypted));
      assert.match(session.data, /Subject: Reset your password/);
    } finally { await new Promise((r) => server.close(r)); }
  });

  test('refuses a server with an untrusted certificate', { skip }, async () => {
    const server = net.createServer((raw) => {
      raw.write('220 ready\r\n');
      converse(raw, { commands: [], data: '' }, { encrypted: false, onStarttls: () => { const s = new tls.TLSSocket(raw, { isServer: true, key, cert }); s.on('error', () => {}); } });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    try {
      await assert.rejects(smtpSend({ host: 'localhost', port: server.address().port, secure: 'starttls', user: 'me', pass: 'secret', timeoutMs: 3000 }, msg()));
    } finally { await new Promise((r) => server.close(r)); }
  });

  test('connects with implicit TLS (port 465 style)', { skip }, async () => {
    const session = { commands: [], data: '' };
    const server = tls.createServer({ key, cert }, (sock) => {
      sock.write('220 ready\r\n');
      converse(sock, session, { encrypted: true, onStarttls: () => {} });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    try {
      await smtpSend({ host: 'localhost', port: server.address().port, secure: 'tls', user: 'me', pass: 'secret', tlsOptions: { ca: cert } }, msg());
      assert.ok(session.commands.some((c) => c.line.startsWith('AUTH PLAIN')));
    } finally { await new Promise((r) => server.close(r)); }
  });
});

describe('sending through email provider APIs (for hosts that block SMTP)', () => {
  const http = require('node:http');
  const { EmailApiError } = require('../mail/mailer');

  /** A fake provider API that records requests and answers with `reply`. */
  async function fakeApi(reply = { status: 200, body: { id: 'msg_123' } }) {
    const calls = [];
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        calls.push({ method: req.method, url: req.url, headers: req.headers, body: JSON.parse(body || '{}') });
        if (reply.hang) return; // never answer
        res.writeHead(reply.status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(reply.body));
      });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    return { calls, apiBase: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) };
  }
  const message = () => ({ to: 'runner@example.com', ...templates.passwordReset({ email: 'runner@example.com', link: 'https://p.example/#reset=abc', minutes: 60 }) });

  test('Resend: posts the message with the API key', async () => {
    const api = await fakeApi();
    try {
      const m = createMailer({ transport: 'resend', apiKey: 're_test', apiBase: api.apiBase, from: 'Running planner <no-reply@planner.example>' });
      assert.equal(m.kind, 'resend');
      const r = await m.send(message());
      assert.match(r.response, /msg_123/);
      const call = api.calls[0];
      assert.equal(call.method, 'POST');
      assert.equal(call.url, '/emails');
      assert.equal(call.headers.authorization, 'Bearer re_test');
      assert.equal(call.body.from, 'Running planner <no-reply@planner.example>');
      assert.deepEqual(call.body.to, ['runner@example.com']);
      assert.equal(call.body.subject, 'Reset your password');
      assert.match(call.body.text, /#reset=abc/);
      assert.match(call.body.html, /#reset=abc/);
    } finally { await api.close(); }
  });

  test('Brevo: posts the message with the api-key header', async () => {
    const api = await fakeApi({ status: 201, body: { messageId: '<abc@smtp-relay.mailin.fr>' } });
    try {
      const m = createMailer({ transport: 'brevo', apiKey: 'xkeysib-test', apiBase: api.apiBase, from: 'Running planner <no-reply@planner.example>' });
      await m.send(message());
      const call = api.calls[0];
      assert.equal(call.url, '/v3/smtp/email');
      assert.equal(call.headers['api-key'], 'xkeysib-test');
      assert.deepEqual(call.body.sender, { name: 'Running planner', email: 'no-reply@planner.example' });
      assert.deepEqual(call.body.to, [{ email: 'runner@example.com' }]);
      assert.equal(call.body.subject, 'Reset your password');
      assert.match(call.body.htmlContent, /#reset=abc/);
    } finally { await api.close(); }
  });

  test('a refused message reports the provider’s reason', async () => {
    const api = await fakeApi({ status: 403, body: { message: 'The domain is not verified' } });
    try {
      const m = createMailer({ transport: 'resend', apiKey: 're_test', apiBase: api.apiBase, from: 'a@planner.example' });
      await assert.rejects(m.send(message()), (err) => {
        assert.ok(err instanceof EmailApiError);
        assert.equal(err.status, 403);
        assert.match(err.message, /403.*domain is not verified/);
        return true;
      });
    } finally { await api.close(); }
  });

  test('times out instead of hanging', async () => {
    const api = await fakeApi({ hang: true });
    try {
      const m = createMailer({ transport: 'brevo', apiKey: 'k', apiBase: api.apiBase, from: 'a@planner.example', timeoutMs: 200 });
      await assert.rejects(m.send(message()), /timed out/);
    } finally { await api.close(); }
  });

  test('unreachable providers fail cleanly', async () => {
    const m = createMailer({ transport: 'resend', apiKey: 'k', apiBase: 'http://127.0.0.1:1', from: 'a@planner.example' });
    await assert.rejects(m.send(message()), /Couldn’t reach the email provider/);
  });

  test('the same address checks apply as for SMTP', async () => {
    const m = createMailer({ transport: 'resend', apiKey: 'k', apiBase: 'http://127.0.0.1:1', from: 'a@planner.example' });
    await assert.rejects(m.send({ ...message(), to: 'x@example.com\r\nBcc: y@example.com' }), /Invalid recipient/);
  });

  test('needs an API key and MAIL_FROM', () => {
    assert.throws(() => createMailer({ transport: 'resend', from: 'a@planner.example' }), /API key/);
    assert.throws(() => createMailer({ transport: 'brevo', apiKey: 'k' }), /MAIL_FROM is required/);
  });

  test('environment settings pick the provider: Resend, then Brevo, then SMTP, else print', () => {
    const from = { MAIL_FROM: 'a@planner.example' };
    assert.equal(mailerFromEnv({ ...from, RESEND_API_KEY: 'r', BREVO_API_KEY: 'b', SMTP_HOST: 'h' }).kind, 'resend');
    assert.equal(mailerFromEnv({ ...from, BREVO_API_KEY: 'b', SMTP_HOST: 'h' }).kind, 'brevo');
    assert.equal(mailerFromEnv({ ...from, SMTP_HOST: 'h' }).kind, 'smtp');
    assert.equal(mailerFromEnv({}).kind, 'console');
    assert.match(mailerFromEnv({ ...from, RESEND_API_KEY: 'r' }).describe, /Resend/);
  });
});
