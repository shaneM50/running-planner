'use strict';
// Checks that the browser files fit together. If app.js looks for an element
// that index.html doesn't have, the page goes blank, so catch it here first.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
const html = read('index.html');
const app = read('app.js');

describe('index.html and app.js match', () => {
  test('every element app.js looks up by id exists', () => {
    // Ids on the page, plus ids app.js creates itself (dialogs, toasts, rows).
    const defined = new Set([
      ...[...html.matchAll(/\bid="([\w-]+)"/g)].map((m) => m[1]),
      ...[...app.matchAll(/\bid="([\w-]+)"/g)].map((m) => m[1]),
      ...[...app.matchAll(/\.id = '([\w-]+)'/g)].map((m) => m[1]),
    ]);
    const used = new Set([...app.matchAll(/\$\('#([\w-]+)'\)/g)].map((m) => m[1]));
    const missing = [...used].filter((id) => !defined.has(id));
    assert.deepEqual(missing, [], `app.js uses ids that don't exist: ${missing.join(', ')}. Is index.html up to date?`);
  });

  test('every setting in the setup panel is one the plan understands', () => {
    const P = require('../public/plan.js');
    const known = Object.keys(P.defaults().settings);
    const inPage = [...html.matchAll(/data-s="(\w+)"/g)].map((m) => m[1]);
    assert.ok(inPage.length >= 6);
    for (const k of inPage) assert.ok(known.includes(k), `unknown setting ${k}`);
    for (const k of known) assert.ok(inPage.includes(k), `setting ${k} has no control on the page`);
  });

  test('the page loads plan.js before app.js', () => {
    assert.ok(html.indexOf('/plan.js') > 0 && html.indexOf('/plan.js') < html.indexOf('/app.js'));
  });
});

describe('appearance', () => {
  const vm = require('node:vm');
  const run = (stored) => {
    const attrs = {};
    const ctx = {
      localStorage: { getItem: () => stored },
      document: { documentElement: { setAttribute: (k, v) => { attrs[k] = v; } } },
    };
    vm.runInNewContext(read('theme.js'), ctx);
    return attrs['data-theme'];
  };

  test('a chosen theme is applied before the page draws', () => {
    assert.equal(run('light'), 'light');
    assert.equal(run('dark'), 'dark');
  });

  test('with no choice (or nonsense), the page follows the device', () => {
    assert.equal(run(null), undefined);
    assert.equal(run('purple'), undefined);
  });

  test('theme.js loads in the head, before the stylesheet', () => {
    const head = html.slice(0, html.indexOf('</head>'));
    assert.ok(head.indexOf('/theme.js') > 0 && head.indexOf('/theme.js') < head.indexOf('/styles.css'));
  });

  test('the styles have light and dark versions that a choice can override', () => {
    const css = read('styles.css');
    assert.match(css, /prefers-color-scheme:\s*dark/);
    assert.match(css, /:root:not\(\[data-theme="light"\]\)/);
    assert.match(css, /:root\[data-theme="dark"\]/);
  });
});
