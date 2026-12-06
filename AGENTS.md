# AGENTS.md: instructions for AI coding agents

## Scope
This is a static, trilingual (kk / ru / en) personal site built with Hugo 0.170. There is no backend, no auth and no database. It is hosted on InfinityFree (Apache, static files over FTP).

## Commands
- Dev server: `hugo server` (inside `nix develop`)
- Build: `hugo --minify` writes to `public/`. Don't commit `public/`.
- Tests: `bash tests/run.sh` (23 headless-Chromium tests) and `scripts/check-i18n.sh` (key parity, every page in kk/ru/en). Both must pass before a change is done.
- Deploy: `scripts/deploy.sh` (needs `FTP_USER`, `FTP_PASS`, `SITE_URL` in env). Never write credentials to files.

## Conventions
- Text goes in `content/<page>.<lang>.md` and `i18n/<lang>.toml`, never hard-coded in `layouts/`. Any new UI string needs a key in **all three** i18n files.
- Every page exists in all three languages with the same section structure. Kazakh uses proper letters (ә ғ қ ң ө ұ ү һ і).
- Hand-written CSS in `assets/css/main.css` and JS in `assets/js/` (Hugo minifies them to `*.min.css` / `*.min.js`; `static/index.html` and `static/404.html` link those names). Use the tokens in `:root` (colours, 4px spacing, `--ease-spring`, durations); no CSS frameworks, no third-party scripts or CDNs (the CSP in `static/.htaccess` is `'self'` only, so no inline scripts or styles).
- Visual language ("party menu": a JRPG command window crossed with a tiling WM): every section is a `.tile > .panel` window; menus are `.menu` lists inside a `.menu-host` and get the ▶ cursor from `site.js`. Headings, menus and tags use Unifont at 16 or 32 px only; body text uses Delphy Body (Fira Sans subset).
- Fonts are self-hosted in `static/fonts/` with their licences in `LICENSE-fonts.txt`. Any new font must cover Kazakh (ә ғ қ ң ө ұ ү һ і and capitals); verify before adding (T-21).
- Motion: animate only `transform` and `opacity`; everything must be off under `prefers-reduced-motion: reduce` and the page fully visible with JS off (T-16, T-22). Budget: ≤ 300 KB per page, ≤ 3 KB JS (T-23).
- JS is progressive enhancement only. Every page must work with JS disabled.
- Accessibility target: WCAG 2.2 AA. Use semantic landmarks, keep the skip link, give visible focus.

## Content rules (privacy and truth)
- Only facts the owner has provided (their notes are kept outside this repository for privacy). Never invent achievements, numbers or employers.
- Never publish: phone, address, IIN/student ID, grades/GPA, documents, age, employer details, photos of other people, or server security details beyond a high-level description.

## Acceptance criteria
Defined in the project report (US-xx / AC-xx). Each AC maps to a test ID (T-01…T-23) in `tests/site.test.mjs`.
