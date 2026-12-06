# delphy: personal site of Daniil Bodnar

A static personal website in **Kazakh, Russian and English**, built with [Hugo](https://gohugo.io/) for the KBTU Software Engineering assignment *TSIS #01: Vibe-coded personal website*.

- Live: https://pheldairo.freehosting.dev/ (InfinityFree, HTTPS)
- Pages, in every language: home, education, projects, interests and activities, plans, contact + privacy statement
- No analytics, no trackers, no backend. The only thing kept on the visitor's device is a remembered language choice in `localStorage`.

## Quick start
```sh
nix develop                 # hugo, node, chromium, lftp
hugo server                 # http://localhost:1313/en/
hugo --minify               # production build into public/
scripts/check-i18n.sh       # same i18n keys in kk/ru/en, every page in all three languages
bash tests/run.sh           # 23 headless-Chromium tests (builds into a temp dir)
FTP_USER=… FTP_PASS=… SITE_URL=https://<subdomain>/ ./scripts/deploy.sh
```
Without flakes: `nix shell nixpkgs#hugo nixpkgs#nodejs nixpkgs#chromium -c bash tests/run.sh`.

## Layout
| Path | What |
|---|---|
| `hugo.toml` | languages (kk, ru, en, each in its own subdirectory) |
| `content/*.{kk,ru,en}.md` | page text, one file per page per language |
| `i18n/{kk,ru,en}.toml` | UI strings: nav, status tags, footer, table label |
| `layouts/` | `baseof`, `home`, `page`, header/footer partials, table and heading render hooks |
| `assets/` | `css/main.css` (design tokens, windows, motion) and `js/boot.js`, `js/site.js`; minified by `hugo --minify` |
| `static/` | root language picker `index.html`, trilingual `404.html`, `.htaccess`, `fonts/` (self-hosted woff2 + licences), `js/root.js`, favicon |
| `tests/` | Node `node:test` + puppeteer-core + axe-core suite (writes `results.md` and `screenshots/` when run) |
| `docs/diagrams/` | Mermaid sources: sitemap, language-switch sequence, components |
| `scripts/check-i18n.sh` | translation consistency check |
| `scripts/deploy.sh` | build + `lftp mirror` (FTPS) to InfinityFree `htdocs/` |

## Licenses
Code is MIT and the personal text is all rights reserved (see `LICENSE`). The only third-party files shipped to the browser are two self-hosted fonts under the SIL OFL 1.1 (GNU Unifont and a renamed Fira Sans subset); see `static/fonts/LICENSE-fonts.txt`. Build and test tools: Hugo (Apache-2.0), puppeteer-core (Apache-2.0), axe-core (MPL-2.0), Chromium (BSD-3-Clause), lftp (GPL-3.0).
