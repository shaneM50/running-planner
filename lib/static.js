'use strict';
// Serves the files in public/: the app's page, scripts, styles and icons,
// with security headers, and the service worker with the app's version.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
};
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': [
    "default-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src https://fonts.gstatic.com",
    "img-src 'self' data:",
    "connect-src 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
};

/**
 * The app's version: a fingerprint of everything in public/. The service
 * worker is served with it, so each deploy picks up a fresh offline page.
 */
function appVersion() {
  const hash = crypto.createHash('sha256');
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      if (fs.statSync(full).isDirectory()) walk(full);
      else { hash.update(path.relative(PUBLIC_DIR, full)); hash.update(fs.readFileSync(full)); }
    }
  };
  walk(PUBLIC_DIR);
  return hash.digest('hex').slice(0, 12);
}
const APP_VERSION = appVersion();

function serveServiceWorker(req, res) {
  fs.readFile(path.join(PUBLIC_DIR, 'sw.js'), 'utf8', (err, text) => {
    if (err) { res.writeHead(404); return res.end(); }
    res.writeHead(200, {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cache-Control': 'no-cache', // always check for a new version
      ...SECURITY_HEADERS,
    });
    res.end(req.method === 'HEAD' ? undefined : text.replace('__VERSION__', APP_VERSION));
  });
}

function serveStatic(req, res, pathname) {
  if (pathname === '/sw.js') return serveServiceWorker(req, res);
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { rel = '/'; }
  if (rel === '/' || !path.extname(rel)) rel = '/index.html';
  const file = path.join(PUBLIC_DIR, path.normalize(rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': file.endsWith('.html') || file.endsWith('.webmanifest') ? 'no-cache' : 'public, max-age=300',
      ...SECURITY_HEADERS,
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  });
}

module.exports = { serveStatic, SECURITY_HEADERS, APP_VERSION };
