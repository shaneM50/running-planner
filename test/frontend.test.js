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

  test('every setting has a control: ongoing ones in Your running, the starting point when getting started', () => {
    const P = require('../public/plan.js');
    const known = Object.keys(P.defaults().settings);
    const inPage = [...html.matchAll(/data-s="(\w+)"/g)].map((m) => m[1]);
    assert.deepEqual(inPage.sort(), ['days', 'longDay', 'units']);
    for (const k of inPage) assert.ok(known.includes(k), `unknown setting ${k}`);
    for (const k of ['baseVol', 'longRun']) assert.ok(app.includes(`name="${k}"`), `${k} is asked when getting started`);
    assert.ok(!html.includes('data-s="start"'), 'the start date is set automatically');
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

describe('the app script starts without errors', () => {
  // Runs app.js against a stand-in page: every element and property is a
  // harmless dummy. That's enough to catch mistakes that stop the script as
  // it loads (like using something before it's set up), which would show a
  // blank page, without needing a real browser.
  const vm = require('node:vm');
  function dummy() {
    const fn = function () { return proxy; };
    const proxy = new Proxy(fn, {
      get(target, key) {
        if (key === Symbol.toPrimitive) return () => '';
        if (key === 'then') return undefined; // not a promise
        if (key === Symbol.iterator) return function* () {};
        if (key === 'length') return 0;
        return proxy;
      },
      set() { return true; },
      apply() { return proxy; },
      construct() { return proxy; },
    });
    return proxy;
  }

  test('loading plan.js and app.js throws nothing', async () => {
    const errors = [];
    const ctx = {
      console, setTimeout, clearTimeout, setInterval, clearInterval, URL, URLSearchParams, Intl, Date, Math, JSON, Promise, Map, Set, Object, Array, Number, String, Boolean, RegExp, Error, Symbol,
      document: dummy(), navigator: { language: 'en-GB' }, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      location: { hash: '', pathname: '/', search: '' }, history: { replaceState() {} },
      fetch: () => Promise.reject(new Error('offline in tests')),
      FormData: function () { return dummy(); }, File: function () {}, Blob: function () {},
    };
    ctx.window = ctx; ctx.self = ctx;
    ctx.addEventListener = () => {};
    vm.createContext(ctx);
    vm.runInContext(read('plan.js'), ctx);
    assert.ok(ctx.Planner, 'plan.js sets up Planner');
    try { vm.runInContext(read('app.js'), ctx); } catch (e) { errors.push(e.message); }
    await new Promise((r) => setTimeout(r, 50)); // let the start-up code settle
    assert.deepEqual(errors, []);
  });
});

describe('getting started', () => {
  test('the popup can’t be closed by clicking outside or Escape, only by Build my plan', () => {
    const fn = app.slice(app.indexOf('function openGettingStarted'), app.indexOf('function openRestart'));
    assert.match(fn, /\{ locked: true \}/);
    assert.match(app, /addEventListener\('cancel', \(e\) => \{ if \(modal\.dataset\.locked\) e\.preventDefault\(\); \}\)/);
    assert.match(app, /e\.target === modal && !modal\.dataset\.locked/);
  });

  test('it names the settings that can be changed later', () => {
    const fn = app.slice(app.indexOf('function openGettingStarted'), app.indexOf('function openRestart'));
    assert.match(fn, /change your units, run days and long run day/);
    assert.ok(!/last three/.test(fn));
  });
});

describe('home screen app', () => {
  test('the page links the manifest, icons and phone settings', () => {
    const head = html.slice(0, html.indexOf('</head>'));
    for (const bit of ['rel="manifest" href="/manifest.webmanifest"', 'rel="apple-touch-icon"', 'name="theme-color"', 'name="apple-mobile-web-app-capable" content="yes"', 'viewport-fit=cover']) {
      assert.ok(head.includes(bit), bit);
    }
  });

  test('the service worker only keeps the offline page: the app itself always loads from the server', () => {
    const sw = read('sw.js');
    const files = JSON.parse(/const FILES = (\[[^\]]*\])/.exec(sw)[1].replace(/'/g, '"'));
    assert.deepEqual(files, ['/offline.html', '/icons/icon-192.png']);
    for (const f of files) assert.ok(fs.existsSync(path.join(__dirname, '..', 'public', f)), f);
    assert.ok(!/caches\.match\('\/'\)/.test(sw), 'no cached copy of the app');
  });

  test('app.js registers the service worker and offers installing', () => {
    assert.match(app, /navigator\.serviceWorker\.register\('\/sw\.js'\)/);
    assert.match(app, /beforeinstallprompt/);
  });
});

describe('the scrolling chart', () => {
  test('the scale is pinned while the weeks scroll, and nothing forces the chart’s width', () => {
    const css = read('styles.css');
    assert.match(css, /\.strip #axis\{position:sticky;left:0/);
    assert.ok(!/\.strip svg\{[^}]*min-width/.test(css), 'a minimum width would cover the bars with the scale');
    assert.match(html, /id="axis"/);
  });

  test('the chart draws every week of the plan, not just 52', () => {
    const fn = app.slice(app.indexOf('function renderChart()'), app.indexOf('function renderChartNav()'));
    assert.match(fn, /PLAN\.forEach/);
    assert.ok(!/windowWeeks\(\)\.forEach|win\.forEach/.test(fn));
  });
});
