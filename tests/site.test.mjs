// Headless-Chromium acceptance tests for the trilingual (kk/ru/en) Hugo site.
//
//   node tests/site.test.mjs <builddir>      (normally via tests/run.sh)
//
// Env: CHROME_PATH (Chromium binary), TEST_PORT (port the site was built for).
// Each test is named with its ID (T-01 ...) for the report's traceability table.
// Results are also written to tests/results.json and tests/results.md.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { serve } from './serve.mjs';

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(TESTS_DIR);
const BUILD_DIR = process.argv[2];
const PORT = Number(process.env.TEST_PORT ?? 8137);
const CHROME_PATH = process.env.CHROME_PATH;
const AXE_PATH = path.join(TESTS_DIR, 'node_modules/axe-core/axe.min.js');
const SHOTS_DIR = path.join(TESTS_DIR, 'screenshots');

if (!BUILD_DIR || !existsSync(BUILD_DIR)) {
  console.error('usage: node tests/site.test.mjs <builddir>');
  process.exit(2);
}
if (!CHROME_PATH) {
  console.error('CHROME_PATH is not set (tests/run.sh resolves it)');
  process.exit(2);
}

// ---------------------------------------------------------------- site contract
const LANGS = ['kk', 'ru', 'en'];
const SECTIONS = ['education', 'projects', 'life', 'plans', 'contact'];
const PAGES = ['', ...SECTIONS]; // '' = home
const VIEWPORTS = [
  { width: 360, height: 740 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
];
const EMAIL = 'daniil@delphy.dev';
const KK_GLYPHS = /[әғқңөұүһіӘҒҚҢӨҰҮҺІ]/;
const PLACEHOLDER = /\bTODO\b|\bFIXME\b|\bTBD\b|lorem|ipsum|\bplaceholder\b|\bXXX\b/i;
const PRIVATE_PATTERNS = [
  ['phone number', /(?<!\d)\+?7[\s-]?\(?\d{3}\)?[\s-]?\d{3}[\s-]?\d{2}[\s-]?\d{2}(?!\d)/],
  ['phone number (+7 prefix)', /\+7[\s-]?\(?\d{3}/],
  ['phone number (8 prefix)', /(?<!\d)8[\s-]?\(?7\d{2}\)?[\s-]?\d{3}[\s-]?\d{2}[\s-]?\d{2}(?!\d)/],
  ['IIN', /\bIIN\b|\bИИН\b|\bЖСН\b/],
  ['GPA', /\bGPA\b/],
];

// Visible label of the "life" section in the main nav (renamed to "Interests").
const LIFE_LABEL = { kk: "Қызығушылықтар", ru: "Интересы", en: "Interests" };
// Not-found phrases of the single trilingual static/404.html.
const NOT_FOUND_TEXT = ["Бет табылмады", "Страница не найдена", "Page not found"];

const pagePath = (lang, page) => `/${lang}/${page ? page + '/' : ''}`;
const pageName = (page) => page || 'home';
const ALL_PAGES = LANGS.flatMap((lang) => PAGES.map((page) => ({ lang, page, path: pagePath(lang, page) })));

/** Parse the simple `key = "value"` lines of an i18n TOML file. */
function readI18n(lang) {
  const out = {};
  const file = path.join(ROOT, 'i18n', `${lang}.toml`);
  if (!existsSync(file)) return out;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*"((?:[^"\\]|\\.)*)"/);
    // Render the only template variable used in the strings, as Hugo does with `T key (dict "email" ...)`.
    if (m) out[m[1]] = JSON.parse(`"${m[2]}"`).replaceAll("{{ .email }}", EMAIL);
  }
  return out;
}
const I18N = Object.fromEntries(LANGS.map((l) => [l, readI18n(l)]));

// ---------------------------------------------------------------- harness
let site, browser, BASE, BROWSER_VERSION = "unknown";
const results = [];

before(async () => {
  site = await serve(BUILD_DIR, { port: PORT });
  BASE = site.url;
  browser = await puppeteer.launch({
    executablePath: CHROME_PATH,
    headless: true,
    // In CI (GitLab sets CI=true) Chromium runs as root inside a container, which needs --no-sandbox.
    args: ['--no-first-run', '--no-default-browser-check', ...(process.env.CI ? ['--no-sandbox'] : [])],
  });
  BROWSER_VERSION = await browser.version();
});

after(async () => {
  await browser?.close();
  await site?.close();
  writeResults();
});

/**
 * Register a test with a traceable ID. `fn` returns a short details string on
 * success; thrown errors become the failure details.
 */
function check(id, description, fn) {
  test(`${id} ${description}`, { timeout: 300_000 }, async (t) => {
    const row = { id, description, status: 'fail', details: '' };
    results.push(row);
    try {
      row.details = (await fn(t)) ?? '';
      row.status = 'pass';
    } catch (err) {
      row.details = err.message;
      throw err;
    }
  });
}

/** Collect soft failures, then fail once with all of them listed. */
function problems() {
  const list = [];
  return {
    add: (msg) => list.push(msg),
    get count() { return list.length; },
    assertNone(what) {
      if (list.length) {
        const shown = list.slice(0, 25).join('\n  - ');
        const more = list.length > 25 ? `\n  ... and ${list.length - 25} more` : '';
        assert.fail(`${list.length} problem(s) in ${what}:\n  - ${shown}${more}`);
      }
    },
  };
}

/**
 * Run `fn(page)` in a fresh incognito browser context (clean localStorage),
 * with optional JS toggle, viewport and media emulation.
 */
async function withPage(fn, { js = true, viewport = { width: 1280, height: 800 }, media = [], bypassCSP = false } = {}) {
  const ctx = await browser.createBrowserContext();
  try {
    const page = await ctx.newPage();
    // Never hand a mailto:/tel: link to the OS: headless Chromium would launch the desktop mail
    // client (e.g. Thunderbird) in the middle of a test run. No test needs to follow such links.
    await page.evaluateOnNewDocument(() => {
      document.addEventListener('click', (e) => {
        const a = e.target.closest && e.target.closest('a[href^="mailto:"], a[href^="tel:"]');
        if (a) e.preventDefault();
      }, true);
    });
    await page.setJavaScriptEnabled(js);
    if (bypassCSP) await page.setBypassCSP(true); // needed to inject axe-core under the site CSP
    await page.setViewport(viewport);
    if (media.length) await page.emulateMediaFeatures(media);
    return await fn(page);
  } finally {
    await ctx.close();
  }
}

/** Navigate and wait for the load event (static site: all assets loaded). Returns the HTTP response. */
const go = (page, p, waitUntil = 'load') => page.goto(BASE + p, { waitUntil });

/** Wait until every running CSS animation/transition (e.g. the content fade-in) has finished. */
async function settle(page) {
  // Windows pop in when scrolled into view (IntersectionObserver), so scroll through the page
  // first; then wait for every finite animation. Looping ones (blinking ▼, cursor bob) are skipped.
  await page.evaluate(async () => {
    for (let y = 0; y < document.documentElement.scrollHeight; y += 300) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 40));
    }
    window.scrollTo(0, 0);
  });
  await page.evaluate(() => Promise.race([
    Promise.all(document.getAnimations()
      .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
      .map((a) => a.finished.catch(() => {}))),
    new Promise((r) => setTimeout(r, 3000)), // guard
  ]));
}

/** Click a link and wait for the resulting navigation. */
async function clickAndWait(page, selector) {
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click(selector)]);
}

/** HTTP fetch from Node (no browser), without following redirects. */
async function fetchStatus(url) {
  const res = await fetch(url, { redirect: 'manual' });
  const body = await res.text();
  return { status: res.status, location: res.headers.get('location'), type: res.headers.get('content-type'), body };
}

// ---------------------------------------------------------------- tests

check('T-01', 'Every page in all 3 languages returns 200 with correct <html lang> and UTF-8', async () => {
  const p = problems();
  await withPage(async (page) => {
    for (const { lang, path: url } of ALL_PAGES) {
      const res = await go(page, url);
      if (res.status() !== 200) { p.add(`${url}: HTTP ${res.status()}`); continue; }
      const type = res.headers()['content-type'] ?? '';
      if (!/charset=utf-8/i.test(type)) p.add(`${url}: Content-Type "${type}" lacks charset=utf-8`);
      const info = await page.evaluate(() => ({
        lang: document.documentElement.lang,
        charset: document.characterSet,
        meta: document.querySelector('meta[charset]')?.getAttribute('charset') ?? null,
      }));
      if (info.lang !== lang) p.add(`${url}: <html lang="${info.lang}">, expected "${lang}"`);
      if (info.charset !== 'UTF-8') p.add(`${url}: document.characterSet ${info.charset}`);
      if (!/^utf-8$/i.test(info.meta ?? '')) p.add(`${url}: <meta charset> is ${info.meta}`);
    }
  });
  p.assertNone('status/lang/charset');
  return `${ALL_PAGES.length} pages: HTTP 200, lang matches, UTF-8 header + meta`;
});

check('T-02', 'Titles and meta descriptions present and translated (distinct per language)', async () => {
  const p = problems();
  const meta = {}; // page -> lang -> {title, desc}
  await withPage(async (page) => {
    for (const { lang, page: pg, path: url } of ALL_PAGES) {
      await go(page, url);
      const m = await page.evaluate(() => ({
        title: document.title.trim(),
        desc: document.querySelector('meta[name="description"]')?.content.trim() ?? '',
      }));
      (meta[pg] ??= {})[lang] = m;
      if (!m.title) p.add(`${url}: empty <title>`);
      if (!m.desc) p.add(`${url}: missing/empty meta description`);
    }
  });
  for (const pg of PAGES) {
    for (const key of ['title', 'desc']) {
      const values = LANGS.map((l) => meta[pg][l][key]);
      if (new Set(values).size !== LANGS.length) {
        p.add(`${pageName(pg)}: ${key} not distinct across languages: ${JSON.stringify(values)}`);
      }
    }
  }
  p.assertNone('titles/descriptions');
  return `${PAGES.length} pages x 3 languages: titles + descriptions non-empty and distinct`;
});

check('T-03', 'hreflang alternates for all 3 languages on every page', async () => {
  const p = problems();
  await withPage(async (page) => {
    for (const { page: pg, path: url } of ALL_PAGES) {
      await go(page, url);
      const alts = await page.$$eval('link[rel="alternate"][hreflang]', (ls) =>
        ls.map((l) => ({ hreflang: l.getAttribute('hreflang'), href: l.getAttribute('href') })));
      const got = alts.map((a) => a.hreflang).sort();
      if (JSON.stringify(got) !== JSON.stringify([...LANGS].sort())) {
        p.add(`${url}: hreflang set ${JSON.stringify(got)}`);
      }
      for (const a of alts) {
        const expected = BASE + pagePath(a.hreflang, pg);
        if (a.href !== expected) p.add(`${url}: hreflang=${a.hreflang} href ${a.href}, expected ${expected}`);
      }
    }
  });
  p.assertNone('hreflang alternates');
  return `${ALL_PAGES.length} pages: kk/ru/en alternates with absolute URLs of the same page`;
});

check('T-04', 'Language switcher links to the same page in the other languages', async () => {
  const p = problems();
  let clicks = 0;
  await withPage(async (page) => {
    for (const { lang, page: pg, path: url } of ALL_PAGES) {
      await go(page, url);
      const sw = await page.evaluate(() => ({
        links: [...document.querySelectorAll('nav.lang-switch a[data-lang]')].map((a) => a.dataset.lang),
        current: document.querySelector('nav.lang-switch .lang-current[aria-current]')?.textContent.trim() ?? null,
      }));
      const others = LANGS.filter((l) => l !== lang);
      if (JSON.stringify([...sw.links].sort()) !== JSON.stringify([...others].sort())) {
        p.add(`${url}: switcher links ${JSON.stringify(sw.links)}, expected ${JSON.stringify(others)}`);
      }
      if (!sw.current) p.add(`${url}: no .lang-current[aria-current] in switcher`);
      for (const target of others.filter((o) => sw.links.includes(o))) {
        await go(page, url);
        await clickAndWait(page, `nav.lang-switch a[data-lang="${target}"]`);
        clicks++;
        const now = await page.evaluate(() => ({ path: location.pathname, lang: document.documentElement.lang }));
        const want = pagePath(target, pg);
        if (now.path !== want || now.lang !== target) {
          p.add(`${url} -> ${target}: landed on ${now.path} (lang=${now.lang}), expected ${want}`);
        }
      }
    }
  });
  p.assertNone('language switching');
  return `${clicks} switcher clicks across ${ALL_PAGES.length} pages kept the same page`;
});

check('T-05', 'Main navigation: 5 section links resolve and aria-current marks the current page', async () => {
  const p = problems();
  await withPage(async (page) => {
    for (const { lang, page: pg, path: url } of ALL_PAGES) {
      await go(page, url);
      const nav = await page.$$eval('nav.main-nav a', (as) =>
        as.map((a) => ({ path: new URL(a.href).pathname, current: a.getAttribute("aria-current"), label: a.textContent.trim() })));
      const want = SECTIONS.map((s) => pagePath(lang, s));
      const got = nav.map((n) => n.path);
      if (JSON.stringify(got) !== JSON.stringify(want)) p.add(`${url}: nav ${JSON.stringify(got)}`);
      const life = nav.find((n) => n.path === pagePath(lang, "life"));
      if (life && life.label !== LIFE_LABEL[lang]) p.add(`${url}: life nav label "${life.label}", expected "${LIFE_LABEL[lang]}"`);
      const current = nav.filter((n) => n.current === 'page').map((n) => n.path);
      const expectCurrent = pg ? [url] : [];
      if (JSON.stringify(current) !== JSON.stringify(expectCurrent)) {
        p.add(`${url}: aria-current="page" on ${JSON.stringify(current)}, expected ${JSON.stringify(expectCurrent)}`);
      }
      if (!pg) {
        const brand = await page.$eval('a.brand', (a) => a.getAttribute('aria-current')).catch(() => null);
        if (brand !== 'page') p.add(`${url}: home brand link lacks aria-current="page"`);
      }
    }
  });
  for (const lang of LANGS) {
    for (const s of SECTIONS) {
      const r = await fetchStatus(BASE + pagePath(lang, s));
      if (r.status !== 200) p.add(`${pagePath(lang, s)}: HTTP ${r.status}`);
    }
  }
  p.assertNone('main navigation');
  return `${ALL_PAGES.length} pages: 5 links in order with translated labels, all 200; aria-current correct (home: on brand link)`;
});

check('T-06', 'All internal links resolve; external links use https', async (t) => {
  const p = problems();
  const internal = new Map(); // absolute URL -> set of pages linking to it
  const external = new Map();
  const sources = [...ALL_PAGES.map((x) => x.path), '/'];
  await withPage(async (page) => {
    for (const url of sources) {
      await go(page, url);
      const refs = await page.evaluate(() => [
        ...[...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')),
        ...[...document.querySelectorAll('link[href]')].map((l) => l.getAttribute('href')),
        ...[...document.querySelectorAll('script[src], img[src], source[src]')].map((e) => e.getAttribute('src')),
      ]);
      for (const ref of refs) {
        if (/^(mailto|tel):/i.test(ref)) continue;
        const abs = new URL(ref, BASE + url);
        const map = abs.origin === BASE ? internal : external;
        if (!map.has(abs.href)) map.set(abs.href, new Set());
        map.get(abs.href).add(url);
      }
    }
  });
  const bodies = new Map();
  for (const [href, from] of internal) {
    const u = new URL(href);
    const key = u.origin + u.pathname;
    if (!bodies.has(key)) {
      let r = await fetchStatus(key);
      if (r.status >= 300 && r.status < 400) {
        p.add(`${u.pathname}: redirects (${r.status} -> ${r.location}), linked from ${[...from][0]}`);
        r = await fetchStatus(new URL(r.location, key).href);
      }
      bodies.set(key, r);
      if (r.status !== 200) p.add(`${u.pathname}: HTTP ${r.status}, linked from ${[...from].join(', ')}`);
    }
    // Fragment links must point at an existing id.
    const frag = decodeURIComponent(u.hash.slice(1));
    if (frag && bodies.get(key).status === 200) {
      const idRe = new RegExp(`\\bid=["']?${frag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=["'\\s>])`);
      if (!idRe.test(bodies.get(key).body)) p.add(`${u.pathname}#${frag}: no element with that id (linked from ${[...from][0]})`);
    }
  }
  for (const href of external.keys()) {
    t.diagnostic(`external link: ${href}`);
    if (!href.startsWith('https://')) p.add(`external link is not https: ${href}`);
  }
  p.assertNone('link check');
  return `${internal.size} internal URLs OK from ${sources.length} pages; ${external.size} external (all https): ${[...external.keys()].join(', ') || 'none'}`;
});

check('T-07', 'Responsive: no horizontal overflow and visible nav at 360/768/1280 px', async () => {
  const p = problems();
  mkdirSync(SHOTS_DIR, { recursive: true });
  let shots = 0;
  for (const vp of VIEWPORTS) {
    await withPage(async (page) => {
      for (const { lang, page: pg, path: url } of ALL_PAGES) {
        await go(page, url);
        const r = await page.evaluate(() => {
          const vw = window.innerWidth;
          const hidden = [];
          for (const el of document.querySelectorAll('nav.main-nav a, nav.lang-switch a, nav.lang-switch .lang-current')) {
            el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            const b = el.getBoundingClientRect();
            const cs = getComputedStyle(el);
            const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
            const ok = b.width > 0 && b.height > 0 && b.left >= -1 && b.right <= vw + 1 &&
              cs.visibility !== 'hidden' && (hit === el || el.contains(hit));
            if (!ok) hidden.push(`"${el.textContent.trim()}" [${Math.round(b.left)}..${Math.round(b.right)}]`);
          }
          window.scrollTo(0, 0);
          return { sw: document.documentElement.scrollWidth, vw, hidden };
        });
        if (r.sw > r.vw) p.add(`${url} @${vp.width}: scrollWidth ${r.sw} > innerWidth ${r.vw}`);
        if (r.hidden.length) p.add(`${url} @${vp.width}: nav items not visible/clipped: ${r.hidden.join(', ')}`);
        if (pg === '' || pg === 'contact') {
          await settle(page); // let the content fade-in finish before capturing
          await page.screenshot({ path: path.join(SHOTS_DIR, `${lang}-${pageName(pg)}-${vp.width}.png`), fullPage: true });
          shots++;
        }
      }
    }, { viewport: vp });
  }
  p.assertNone('responsive layout');
  return `${ALL_PAGES.length} pages x ${VIEWPORTS.length} viewports OK; ${shots} screenshots in tests/screenshots/`;
});

check('T-08', 'Contact page: email and GitHub as plain links in every language, no form or input fields', async () => {
  const p = problems();
  for (const lang of LANGS) {
    const url = pagePath(lang, 'contact');
    await withPage(async (page) => {
      await go(page, url);
      const r = await page.evaluate(() => ({
        mailto: [...document.querySelectorAll('main a[href^="mailto:"]')].map((a) => a.getAttribute('href')),
        github: [...document.querySelectorAll('main a[href^="https://github.com/pheldairo"]')].length,
        privacy: !!document.getElementById('privacy'),
        forms: document.querySelectorAll('form').length,
        inputs: document.querySelectorAll('input, textarea, select, button[type="submit"]').length,
      }));
      if (r.mailto.length !== 1 || r.mailto[0] !== `mailto:${EMAIL}`) p.add(`${url}: mailto links ${JSON.stringify(r.mailto)}`);
      if (r.github < 1) p.add(`${url}: no GitHub link`);
      if (!r.privacy) p.add(`${url}: no #privacy section`);
      if (r.forms || r.inputs) p.add(`${url}: ${r.forms} form(s), ${r.inputs} input field(s); the contact page must only list contacts`);
    });
  }
  p.assertNone('contact page');
  return `3 languages: one mailto:${EMAIL} link and the GitHub link, #privacy present, 0 forms and 0 input fields`;
});

check('T-09', 'axe-core: no serious/critical accessibility violations (light and dark scheme)', async (t) => {
  const p = problems();
  const seen = new Map(); // rule -> {impact, help, pages:Set}
  const targets = [...ALL_PAGES.map((x) => x.path), '/', '/no-such-page/'];
  let runs = 0;
  for (const scheme of ['light', 'dark']) {
    await withPage(async (page) => {
      for (const url of targets) {
        await go(page, url);
        await settle(page); // measure contrast after the fade-in, not mid-animation
        await page.addScriptTag({ path: AXE_PATH });
        const violations = await page.evaluate(async () => {
          const r = await window.axe.run(document, { resultTypes: ['violations'] });
          return r.violations.map((v) => ({
            id: v.id, impact: v.impact, help: v.help,
            nodes: v.nodes.map((n) => n.target.join(' ')).slice(0, 5),
          }));
        });
        runs++;
        for (const v of violations) {
          const key = `${v.id} (${v.impact})`;
          if (!seen.has(key)) seen.set(key, { ...v, pages: new Set() });
          seen.get(key).pages.add(`${url}[${scheme}]`);
          if (v.impact === 'serious' || v.impact === 'critical') {
            p.add(`${url} [${scheme}]: ${v.id} (${v.impact}) ${v.help} -> ${v.nodes.join(' | ')}`);
          }
        }
      }
    }, { media: [{ name: "prefers-color-scheme", value: scheme }], bypassCSP: true });
  }
  for (const [key, v] of seen) t.diagnostic(`axe ${key}: ${v.help} on ${[...v.pages].join(', ')}`);
  p.assertNone('axe-core scan');
  const minor = [...seen.keys()];
  return `${runs} axe runs (${targets.length} pages x light/dark): 0 serious/critical` +
    (minor.length ? `; minor/moderate: ${minor.join(', ')}` : '; no violations at all');
});

check('T-10', 'Keyboard: first Tab focuses skip link to #main; images have alt; favicon present', async () => {
  const p = problems();
  let imgs = 0;
  await withPage(async (page) => {
    for (const { path: url } of ALL_PAGES) {
      await go(page, url);
      await page.keyboard.press('Tab');
      const f = await page.evaluate(() => {
        const a = document.activeElement;
        const b = a.getBoundingClientRect();
        return {
          isSkip: a.matches('a.skip'), href: a.getAttribute('href'),
          visible: b.width > 1 && b.height > 1 && b.bottom > 0 && b.top < innerHeight,
          target: !!document.querySelector('main#main'),
        };
      });
      if (!f.isSkip) { p.add(`${url}: first Tab did not focus a.skip`); continue; }
      if (f.href !== '#main' || !f.target) p.add(`${url}: skip link href ${f.href}, main#main exists=${f.target}`);
      if (!f.visible) p.add(`${url}: skip link is not visible when focused`);
      await page.keyboard.press('Enter');
      const after = await page.evaluate(() => ({ hash: location.hash, focus: document.activeElement?.id }));
      if (after.hash !== '#main') p.add(`${url}: Enter on skip link -> hash ${after.hash}`);
      if (after.focus !== 'main') p.add(`${url}: after skip, focus on #${after.focus} (expected #main)`);

      const a11y = await page.evaluate(() => ({
        noAlt: [...document.querySelectorAll('img:not([alt])')].map((i) => i.src),
        imgs: document.images.length,
        icon: document.querySelector('link[rel~="icon"]')?.href ?? null,
      }));
      imgs += a11y.imgs;
      for (const src of a11y.noAlt) p.add(`${url}: <img> without alt: ${src}`);
      if (!a11y.icon) p.add(`${url}: no <link rel="icon">`);
      else if ((await fetchStatus(a11y.icon)).status !== 200) p.add(`${url}: favicon ${a11y.icon} not found`);
    }
  });
  p.assertNone('keyboard/alt');
  return `${ALL_PAGES.length} pages: Tab -> visible skip link -> Enter focuses main#main; ${imgs} <img> all with alt; favicon resolves`;
});

check('T-11', 'Unknown URL returns 404 with the trilingual not-found page and working home links', async () => {
  const p = problems();
  // The single static /404.html is the error page for every path (no per-language 404 pages).
  const root404 = await fetchStatus(BASE + '/404.html');
  if (root404.status !== 200) p.add(`/404.html itself: HTTP ${root404.status}`);
  const urls = ['/no-such-page/', '/en/no-such-page/', '/kk/missing.html', '/ru/404.html'];
  for (const url of urls) {
    const raw = await fetchStatus(BASE + url);
    if (raw.body !== root404.body) p.add(`${url}: 404 body differs from /404.html`);
    await withPage(async (page) => {
      const res = await go(page, url);
      if (res.status() !== 404) p.add(`${url}: HTTP ${res.status()}, expected 404`);
      const info = await page.evaluate(() => ({
        text: document.body?.innerText ?? '',
        home: [...document.querySelectorAll('main a[href]')].map((a) => new URL(a.href).pathname),
        css: [...document.styleSheets].some((s) => s.cssRules?.length > 0),
      }));
      for (const s of NOT_FOUND_TEXT) if (!info.text.includes(s)) p.add(`${url}: body lacks "${s}"`);
      const homes = info.home.filter((h) => /^\/(kk|ru|en)\/$/.test(h)).sort();
      if (JSON.stringify(homes) !== JSON.stringify(['/en/', '/kk/', '/ru/'])) {
        p.add(`${url}: home links in <main> ${JSON.stringify(info.home)}, expected /kk/ /ru/ /en/`);
      }
      for (const h of homes) if ((await fetchStatus(BASE + h)).status !== 200) p.add(`${url}: home link ${h} broken`);
      if (!info.css) p.add(`${url}: stylesheet not applied on 404 page (relative asset paths?)`);
    });
  }
  p.assertNone('404 handling');
  return `${urls.length} unknown URLs (incl. /ru/404.html) -> HTTP 404 with the body of ${site.errorDocument}: kk/ru/en not-found text, styled, 3 working home links`;
});

check('T-12', 'Root language picker: links, saved-preference redirect, works without JS', async () => {
  const p = problems();
  const pickerLinks = (page) => page.$$eval('a[data-lang]', (as) =>
    as.map((a) => `${a.dataset.lang}:${new URL(a.href).pathname}`).sort());
  const want = ['en:/en/', 'kk:/kk/', 'ru:/ru/'];

  // a) No saved preference: stay on / and show the three links.
  await withPage(async (page) => {
    const res = await go(page, '/');
    if (res.status() !== 200) p.add(`/: HTTP ${res.status()}`);
    await new Promise((r) => setTimeout(r, 500)); // give any redirect a chance
    const where = await page.evaluate(() => location.pathname);
    if (where !== '/') p.add(`/ without preference redirected to ${where}`);
    const links = await pickerLinks(page);
    if (JSON.stringify(links) !== JSON.stringify(want)) p.add(`/ picker links ${JSON.stringify(links)}`);
    // The picker nav is named by visible text via aria-labelledby.
    const label = await page.evaluate(() => {
      const nav = document.querySelector('nav:has(a[data-lang])');
      const id = nav?.getAttribute('aria-labelledby');
      return { id, text: id ? document.getElementById(id)?.textContent.trim() ?? null : null };
    });
    if (label.id !== 'picker-label' || !label.text) p.add(`/ picker nav aria-labelledby=${label.id}, label text "${label.text}"`);
  });

  // b) Saved preference "ru": / redirects to /ru/. c) Invalid value: stays.
  for (const [value, expected] of [['ru', '/ru/'], ['xx', '/']]) {
    await withPage(async (page) => {
      await go(page, '/');
      await page.evaluate((v) => localStorage.setItem('lang', v), value);
      await page.goto(BASE + '/', { waitUntil: 'networkidle0' }).catch(() => {});
      try {
        await page.waitForFunction((e) => location.pathname === e, { timeout: 5000 }, expected);
      } catch {
        p.add(`lang=${value}: ended at ${await page.evaluate(() => location.pathname)}, expected ${expected}`);
      }
    });
  }

  // d) JS disabled (even with a saved preference): no redirect, links still work.
  await withPage(async (page) => {
    await go(page, '/');
    await page.evaluate(() => localStorage.setItem('lang', 'ru'));
    await page.setJavaScriptEnabled(false);
    await go(page, '/');
    const where = await page.evaluate(() => location.pathname);
    if (where !== '/') p.add(`no-JS: / navigated to ${where}`);
    const links = await pickerLinks(page);
    if (JSON.stringify(links) !== JSON.stringify(want)) p.add(`no-JS picker links ${JSON.stringify(links)}`);
    if (links.length) {
      await clickAndWait(page, 'a[data-lang="kk"]');
      const now = await page.evaluate(() => location.pathname);
      if (now !== '/kk/') p.add(`no-JS: clicking kk link went to ${now}`);
    }
  });
  p.assertNone('root picker');
  return 'no pref -> stays on / with kk/ru/en links (nav labelled by #picker-label); lang=ru -> /ru/; invalid -> stays; no-JS -> links work, no redirect';
});

check('T-13', 'Language preference persists: choose ҚАЗ on /en/, then / opens /kk/', async () => {
  const p = problems();
  await withPage(async (page) => {
    await go(page, '/en/');
    await clickAndWait(page, 'nav.lang-switch a[data-lang="kk"]');
    const st = await page.evaluate(() => ({ path: location.pathname, saved: localStorage.getItem('lang') }));
    if (st.path !== '/kk/') p.add(`switcher click landed on ${st.path}`);
    if (st.saved !== 'kk') p.add(`localStorage lang = ${st.saved}, expected kk`);
    await page.goto(BASE + '/', { waitUntil: 'networkidle0' }).catch(() => {});
    try {
      await page.waitForFunction(() => location.pathname === '/kk/', { timeout: 5000 });
    } catch {
      p.add(`/ after choosing kk ended at ${await page.evaluate(() => location.pathname)}`);
    }
  });
  p.assertNone('preference persistence');
  return '/en/ -> click ҚАЗ -> localStorage lang=kk -> / redirects to /kk/';
});

check('T-14', 'Content quality: Kazakh glyphs on kk pages, no placeholders, no private data', async () => {
  const p = problems();
  const targets = [...ALL_PAGES, { lang: null, page: null, path: '/' }, { lang: null, page: null, path: '/no-such-page/' }];
  await withPage(async (page) => {
    for (const { lang, path: url } of targets) {
      await go(page, url);
      const text = await page.evaluate(() => [
        document.title,
        document.querySelector('meta[name="description"]')?.content ?? '',
        document.body.innerText,
      ].join('\n'));
      const body = await page.evaluate(() => document.querySelector('main')?.innerText ?? '');
      if (lang === 'kk' && !KK_GLYPHS.test(body)) p.add(`${url}: main text has no Kazakh-specific letters (әғқңөұүһі)`);
      const ph = text.match(PLACEHOLDER);
      if (ph) p.add(`${url}: placeholder text "${ph[0]}" near "${text.slice(Math.max(0, ph.index - 30), ph.index + 30).replace(/\s+/g, ' ')}"`);
      for (const [label, re] of PRIVATE_PATTERNS) {
        const m = text.match(re);
        if (m) p.add(`${url}: possible private data (${label}): "${m[0]}"`);
      }
    }
  });
  p.assertNone('content checks');
  return `${targets.length} pages: kk pages use Kazakh letters; no TODO/lorem; no phone/IIN/GPA`;
});

check('T-15', 'No console errors, JS exceptions or failed requests on any page', async () => {
  const p = problems();
  const targets = [...ALL_PAGES.map((x) => x.path), '/'];
  for (const url of targets) {
    await withPage(async (page) => {
      page.on('console', (m) => { if (m.type() === 'error') p.add(`${url}: console.error ${m.text()}`); });
      page.on('pageerror', (e) => p.add(`${url}: uncaught ${e.message}`));
      page.on('requestfailed', (r) => {
        if (!r.url().startsWith('mailto:')) p.add(`${url}: request failed ${r.url()} (${r.failure()?.errorText})`);
      });
      page.on('response', (r) => { if (r.status() >= 400) p.add(`${url}: HTTP ${r.status()} for ${r.url()}`); });
      await go(page, url, 'networkidle0');
    });
  }
  p.assertNone('console/network');
  return `${targets.length} pages loaded with no console errors, exceptions or failed requests`;
});

check('T-16', 'prefers-reduced-motion: reduce disables content animations', async (t) => {
  const p = problems();
  const seconds = (v) => Math.max(...v.split(',').map((x) => (x.trim().endsWith('ms') ? parseFloat(x) / 1000 : parseFloat(x))));
  const probe = (page) => page.evaluate(() => ({
    els: [...document.querySelectorAll('main > *')].map((el) => {
      const cs = getComputedStyle(el);
      return { tag: el.tagName.toLowerCase() + (el.className ? '.' + String(el.className).split(' ')[0] : ''), name: cs.animationName, dur: cs.animationDuration };
    }),
    long: document.getAnimations().filter((a) => (a.effect?.getTiming().duration ?? 0) > 10).length,
  }));
  let animatedNormally = 0;
  await withPage(async (page) => {
    for (const { path: url } of ALL_PAGES) {
      await go(page, url);
      const r = await probe(page);
      animatedNormally += r.els.filter((e) => e.name !== 'none' && seconds(e.dur) > 0.01).length;
    }
  });
  t.diagnostic(`without reduced motion: ${animatedNormally} animated "main > *" elements across all pages`);
  await withPage(async (page) => {
    for (const { path: url } of ALL_PAGES) {
      await go(page, url);
      const r = await probe(page);
      if (!r.els.length) p.add(`${url}: <main> has no child elements`);
      for (const e of r.els) {
        if (e.name !== 'none' && seconds(e.dur) > 0.01) p.add(`${url}: ${e.tag} animation ${e.name} ${e.dur}`);
      }
      if (r.long) p.add(`${url}: ${r.long} running animation(s) longer than 10 ms`);
    }
  }, { media: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  p.assertNone('reduced motion');
  return `${ALL_PAGES.length} pages: no animation > 10 ms under reduced motion (${animatedNormally} animated elements without it)`;
});

check('T-17', 'No data collection: no page has a form or input field, and the CSP forbids form submission', async () => {
  const p = problems();
  const targets = [...ALL_PAGES.map((x) => x.path), '/', '/no-such-page/'];
  for (const url of targets) {
    const res = await fetch(BASE + url, { redirect: 'manual' });
    const csp = res.headers.get('content-security-policy') || '';
    if (!/form-action 'none'/.test(csp)) p.add(`${url}: CSP has no form-action 'none' (${csp || 'no CSP header'})`);
    const html = await res.text();
    if (/<(form|input|textarea|select)\b/i.test(html)) p.add(`${url}: contains a form or input element`);
  }
  p.assertNone('no data collection');
  return `${targets.length} pages: 0 forms or input fields; CSP form-action 'none' on every response`;
});

check('T-18', 'Progressive enhancement: every page is usable with JavaScript disabled', async () => {
  const p = problems();
  await withPage(async (page) => {
    for (const { lang, page: pg, path: url } of ALL_PAGES) {
      const res = await go(page, url);
      const r = await page.evaluate(() => ({
        h1: document.querySelector('main h1')?.textContent.trim() ?? '',
        text: document.querySelector('main')?.innerText.trim().length ?? 0,
        nav: document.querySelectorAll('nav.main-nav a').length,
        sw: document.querySelectorAll('nav.lang-switch a[data-lang]').length,
        css: [...document.styleSheets].some((s) => s.cssRules?.length > 0),
      }));
      if (res.status() !== 200) p.add(`${url}: HTTP ${res.status()}`);
      if (!r.h1) p.add(`${url}: no <h1> in <main>`);
      if (r.text < 50) p.add(`${url}: main text only ${r.text} chars`);
      if (r.nav !== 5 || r.sw !== 2) p.add(`${url}: nav=${r.nav} switcher=${r.sw}`);
      if (!r.css) p.add(`${url}: stylesheet not applied`);
      void lang;
    }
  }, { js: false });
  p.assertNone('no-JS rendering');
  return `${ALL_PAGES.length} pages render h1, content, CSS, nav and switcher with JS off`;
});

check('T-19', 'Document structure: one <h1>, unique ids, accessible table wrappers, privacy section on contact pages', async () => {
  const p = problems();
  let tables = 0;
  await withPage(async (page) => {
    for (const { page: pg, path: url } of ALL_PAGES) {
      await go(page, url);
      const r = await page.evaluate(() => {
        const ids = [...document.querySelectorAll('[id]')].map((e) => e.id);
        return {
          h1: document.querySelectorAll('h1').length,
          dupes: ids.filter((id, i) => ids.indexOf(id) !== i),
          mains: document.querySelectorAll('main').length,
          privacy: !!document.getElementById('privacy'),
          tables: document.querySelectorAll('main table').length,
          // Wide tables must sit in a focusable, labelled scroll region (keyboard-scrollable on phones).
          badTables: [...document.querySelectorAll('main table')].filter((t) => {
            const w = t.parentElement;
            return !(w?.matches('div.table-scroll[role="region"][tabindex="0"]') && w.getAttribute('aria-label')?.trim());
          }).length,
        };
      });
      if (r.h1 !== 1) p.add(`${url}: ${r.h1} <h1> elements`);
      if (r.dupes.length) p.add(`${url}: duplicate ids ${r.dupes.join(', ')}`);
      if (r.mains !== 1) p.add(`${url}: ${r.mains} <main> elements`);
      if (pg === 'contact' && !r.privacy) p.add(`${url}: no #privacy section`);
      if (r.badTables) p.add(`${url}: ${r.badTables} table(s) not wrapped in div.table-scroll[role=region][tabindex=0][aria-label]`);
      tables += r.tables;
    }
  });
  p.assertNone('document structure');
  return `${ALL_PAGES.length} pages: exactly one h1 and one main, unique ids; ${tables} table(s) all in labelled focusable scroll regions; #privacy on all contact pages`;
});

check('T-20', 'Privacy and root suggestion: no third-party requests, no cookies set; browser language kk-KZ highlights Қазақша', async () => {
  const p = problems();
  const targets = [...ALL_PAGES.map((x) => x.path), '/'];
  let requests = 0;
  for (const url of targets) {
    await withPage(async (page) => {
      page.on('request', (r) => {
        requests++;
        const u = r.url();
        if (!u.startsWith(BASE) && !u.startsWith('data:')) p.add(`${url}: request to another origin ${u}`);
      });
      await go(page, url, 'networkidle0');
      const cookies = await page.cookies();
      if (cookies.length) p.add(`${url}: cookies set: ${cookies.map((c) => c.name).join(', ')}`);
      const docCookie = await page.evaluate(() => document.cookie);
      if (docCookie) p.add(`${url}: document.cookie = "${docCookie}"`);
    });
  }
  // AC-26: empty storage + Kazakh browser language -> stay on / and suggest kk.
  await withPage(async (page) => {
    await page.evaluateOnNewDocument(() => {
      Object.defineProperty(navigator, 'languages', { get: () => ['kk-KZ', 'ru-RU'] });
      Object.defineProperty(navigator, 'language', { get: () => 'kk-KZ' });
    });
    await go(page, '/');
    const r = await page.evaluate(() => ({
      path: location.pathname,
      suggested: [...document.querySelectorAll('a.suggested')].map((a) => a.dataset.lang),
    }));
    if (r.path !== '/') p.add(`root with kk-KZ and no saved choice navigated to ${r.path}`);
    if (JSON.stringify(r.suggested) !== '["kk"]') p.add(`root suggested ${JSON.stringify(r.suggested)}, expected ["kk"]`);
  });
  p.assertNone('privacy / suggestion');
  return `${targets.length} pages, ${requests} requests: all same-origin, 0 cookies; kk-KZ browser -> stays on /, Қазақша marked .suggested`;
});

// ---------------------------------------------------------------- redesign ("party menu")

check('T-21', 'Fonts: self-hosted Unifont + Delphy Body load and cover every Kazakh letter on kk pages', async () => {
  const p = problems();
  const KZ = 'ӘәҒғҚқҢңӨөҰұҮүҺһІі';
  let checked = 0;
  for (const { page: pg, path: url } of ALL_PAGES.filter((x) => x.lang === 'kk')) {
    await withPage(async (page) => {
      const fontRequests = [];
      page.on('request', (r) => { if (r.resourceType() === 'font') fontRequests.push(r.url()); });
      await go(page, url, 'networkidle0');
      const r = await page.evaluate(async (kz) => {
        await document.fonts.ready;
        // Load both faces explicitly for the Kazakh letters, then confirm they resolved to our files.
        const pixel = await document.fonts.load(`16px "Unifont"`, kz);
        const body = await document.fonts.load(`17px "Delphy Body"`, kz);
        const h1 = getComputedStyle(document.querySelector('main h1')).fontFamily;
        const p = getComputedStyle(document.querySelector('main p') || document.body).fontFamily;
        return { pixel: pixel.length, body: body.length, h1, p,
          check: document.fonts.check(`16px "Unifont"`, kz) && document.fonts.check(`17px "Delphy Body"`, kz) };
      }, KZ);
      if (!r.pixel || !r.body || !r.check) p.add(`${url}: Kazakh letters not covered by loaded fonts (${JSON.stringify(r)})`);
      if (!/Unifont/.test(r.h1)) p.add(`${url}: h1 font-family is ${r.h1}`);
      if (!/Delphy Body/.test(r.p)) p.add(`${url}: body font-family is ${r.p}`);
      const foreign = fontRequests.filter((u) => !u.startsWith(BASE));
      if (foreign.length) p.add(`${url}: fonts from another origin ${foreign.join(', ')}`);
      checked++;
    });
  }
  p.assertNone('fonts');
  return `${checked} kk pages: Unifont (headings, menus) and Delphy Body (text) load from the site itself and cover ӘҒҚҢӨҰҮҺІ әғқңөұүһі`;
});

check('T-22', 'Motion: windows pop in, name types, ▼ blinks; reduced motion and no-JS show everything at once', async () => {
  const p = problems();
  // a) Full motion: dialogue name types, ▼ blinks, windows end visible after scrolling.
  await withPage(async (page) => {
    await go(page, '/en/');
    const r = await page.evaluate(() => {
      const h1 = document.querySelector('.dialogue h1');
      const mask = getComputedStyle(h1, '::after');
      return { text: h1.textContent.trim(), n: h1.style.getPropertyValue('--n'), maskAnim: mask.animationName,
        cont: getComputedStyle(document.querySelector('.continue')).animationName,
        contHidden: document.querySelector('.continue').getAttribute('aria-hidden') };
    });
    if (r.text !== 'Daniil Bodnar') p.add(`typing: h1 text in DOM is "${r.text}"`);
    if (r.n !== String(r.text.length)) p.add(`typing: --n is "${r.n}", expected ${r.text.length}`);
    if (r.maskAnim !== 'type') p.add(`typing: mask animation is "${r.maskAnim}"`);
    if (r.cont !== 'blink' || r.contHidden !== 'true') p.add(`▼: animation "${r.cont}", aria-hidden=${r.contHidden}`);
    await settle(page);
    const hidden = await page.$$eval('.tile', (ts) => ts.filter((t) => getComputedStyle(t).opacity !== '1').length);
    if (hidden) p.add(`${hidden} window(s) still transparent after scrolling`);
  });
  // b) Reduced motion: no animation or transform anywhere, windows visible without scrolling.
  await withPage(async (page) => {
    await go(page, '/en/projects/');
    await page.hover('.tile:nth-of-type(1)').catch(() => {});
    const r = await page.evaluate(() => {
      const all = [...document.querySelectorAll('*')];
      return {
        animated: all.filter((e) => getComputedStyle(e).animationName !== 'none').length,
        invisible: [...document.querySelectorAll('.tile')].filter((t) => getComputedStyle(t).opacity !== '1').length,
        lifted: [...document.querySelectorAll('.tile .panel')].filter((e) => getComputedStyle(e).transform !== 'none').length,
      };
    });
    if (r.animated) p.add(`reduced motion: ${r.animated} element(s) still animated`);
    if (r.invisible) p.add(`reduced motion: ${r.invisible} window(s) not visible`);
    if (r.lifted) p.add(`reduced motion: ${r.lifted} window(s) transformed on hover`);
  }, { media: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  // c) No JS: everything visible immediately, no typing mask.
  await withPage(async (page) => {
    await go(page, '/kk/');
    const r = await page.evaluate(() => ({
      invisible: [...document.querySelectorAll('.tile')].filter((t) => getComputedStyle(t).opacity !== '1').length,
      mask: getComputedStyle(document.querySelector('.dialogue h1'), '::after').content,
    }));
    if (r.invisible) p.add(`no JS: ${r.invisible} window(s) not visible`);
    if (r.mask !== 'none' && r.mask !== 'normal') p.add(`no JS: typing mask present (${r.mask})`);
  }, { js: false });
  p.assertNone('motion');
  return 'name types (mask steps one cell per letter, text always in DOM), ▼ blinks (aria-hidden), all windows visible after scroll; reduced motion: 0 animations, 0 transforms; no JS: all visible, no mask';
});

check('T-23', 'Command menu ▶ cursor follows keyboard focus; page weight ≤ 300 KB and JS ≤ 3 KB', async () => {
  const p = problems();
  await withPage(async (page) => {
    await go(page, '/ru/education/');
    const before = await page.$eval('.main-nav .cursor', (c) => ({ t: c.style.transform, o: c.style.opacity }));
    if (before.o !== '1') p.add(`cursor not resting on current item (opacity ${before.o})`);
    await page.focus('.main-nav a[href$="/projects/"]');
    const after = await page.$eval('.main-nav .cursor', (c) => ({ t: c.style.transform, o: c.style.opacity, hidden: c.getAttribute('aria-hidden') }));
    if (after.t === before.t) p.add('cursor did not move to the focused menu item');
    if (after.hidden !== 'true') p.add('cursor is not aria-hidden');
    const ring = await page.$eval('.main-nav a[href$="/projects/"]', (a) => getComputedStyle(a).outlineStyle);
    if (ring === 'none') p.add('focused menu item has no outline');
  });
  let maxKB = 0, jsBytes = 0;
  for (const { path: url } of ALL_PAGES) {
    await withPage(async (page) => {
      let bytes = 0, js = 0;
      page.on('response', async (res) => {
        try {
          const len = (await res.buffer()).length;
          bytes += len;
          if (res.request().resourceType() === 'script') js += len;
        } catch { /* redirects have no body */ }
      });
      await go(page, url, 'networkidle0');
      maxKB = Math.max(maxKB, bytes / 1024);
      jsBytes = Math.max(jsBytes, js);
    });
  }
  if (maxKB > 300) p.add(`heaviest page ${maxKB.toFixed(1)} KB > 300 KB`);
  if (jsBytes > 3 * 1024) p.add(`JS per page ${jsBytes} B > 3 KB`);
  p.assertNone('cursor / budget');
  return `cursor rests on current item and moves to the keyboard-focused one (focus ring kept); heaviest page ${maxKB.toFixed(1)} KB uncompressed; JS ${jsBytes} B per page`;
});

// ---------------------------------------------------------------- report

function writeResults() {
  const order = (a, b) => a.id.localeCompare(b.id);
  results.sort(order);
  const passed = results.filter((r) => r.status === 'pass').length;
  const env = {
    date: new Date().toISOString(),
    browser: `${BROWSER_VERSION} (${CHROME_PATH})`,
    hugo: process.env.HUGO_VERSION_STRING ?? 'unknown',
    node: process.version,
    baseURL: BASE,
  };
  writeFileSync(path.join(TESTS_DIR, 'results.json'),
    JSON.stringify({ env, summary: { total: results.length, passed, failed: results.length - passed }, results }, null, 2) + '\n');

  const cell = (s) => String(s).replace(/</g, '&lt;').replace(/\|/g, '\\|').replace(/\n/g, '<br>');
  const md = [
    '# Automated test results',
    '',
    `Run: ${env.date} · Node ${env.node} · ${env.hugo.split(' ')[0] ?? ''} ${env.hugo.split(' ')[1] ?? ''} · headless \`${env.browser}\``,
    '',
    `**${passed}/${results.length} passed**`,
    '',
    '| ID | Description | Status | Details |',
    '|----|-------------|--------|---------|',
    ...results.map((r) => `| ${r.id} | ${cell(r.description)} | ${r.status === 'pass' ? 'PASS' : '**FAIL**'} | ${cell(r.details)} |`),
    '',
  ].join('\n');
  writeFileSync(path.join(TESTS_DIR, 'results.md'), md);
}
