'use strict';
// Small helpers for handling requests and responses.
const crypto = require('node:crypto');

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function sendJson(res, status, body, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(JSON.stringify(body));
}

function readJson(req, limit = 1_000_000) {
  return new Promise((resolve, reject) => {
    const type = req.headers['content-type'] || '';
    // Requiring JSON blocks cross-site form posts (a basic CSRF defence
    // alongside SameSite cookies).
    if (!type.startsWith('application/json')) return reject(new HttpError(415, 'Send JSON'));
    let size = 0;
    let tooBig = false;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (tooBig) {
        // Keep draining so the client gets a clean 413, but cut off
        // anything absurdly large.
        if (size > limit * 10) req.destroy();
        return;
      }
      if (size > limit) { tooBig = true; chunks.length = 0; reject(new HttpError(413, 'Request too large')); }
      else chunks.push(c);
    });
    req.on('end', () => {
      if (tooBig) return;
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new HttpError(400, 'Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

module.exports = { HttpError, sendJson, readJson, parseCookies, sha256 };
