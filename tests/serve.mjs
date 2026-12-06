// Tiny zero-dependency static file server for the built site.
// Mimics the production Apache setup closely enough for tests:
//   - "/dir/" serves "/dir/index.html", "/dir" redirects (301) to "/dir/"
//   - text types are sent with "charset=utf-8"
//   - response headers from `Header always set` lines in .htaccess (CSP etc.)
//   - unknown paths get HTTP 404 with the body of the ErrorDocument
//     (read from the build's .htaccess, default "/404.html")
//
// CLI:    node tests/serve.mjs <builddir> [port]
// Module: const { url, close } = await serve(dir, { port });

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.pdf': 'application/pdf',
};

/** Read "ErrorDocument 404 /path" from <root>/.htaccess, if present. */
export function errorDocumentFor(root) {
  const ht = path.join(root, '.htaccess');
  if (existsSync(ht)) {
    const m = readFileSync(ht, 'utf8').match(/^\s*ErrorDocument\s+404\s+(\S+)/m);
    if (m) return m[1];
  }
  return '/404.html';
}

/** Read `Header always set Name "value"` lines from <root>/.htaccess (mod_headers). */
export function headersFor(root) {
  const ht = path.join(root, ".htaccess");
  const out = {};
  if (!existsSync(ht)) return out;
  for (const m of readFileSync(ht, "utf8").matchAll(/^\s*Header\s+(?:always\s+)?set\s+(\S+)\s+"([^"]*)"/gm)) out[m[1]] = m[2];
  return out;
}

/** Resolve a URL path to a file inside root, or null (also blocks "../" escapes). */
async function resolveFile(root, urlPath) {
  const file = path.join(root, urlPath);
  if (file !== root && !file.startsWith(root + path.sep)) return null;
  try {
    const s = await stat(file);
    if (s.isDirectory()) {
      const index = path.join(file, 'index.html');
      return existsSync(index) ? { file: index, dir: true } : null;
    }
    return { file, dir: false };
  } catch {
    return null;
  }
}

export async function serve(rootDir, { port = 0, host = '127.0.0.1', errorDocument } = {}) {
  const root = path.resolve(rootDir);
  const errDoc = errorDocument ?? errorDocumentFor(root);
  const extra = headersFor(root); // e.g. CSP, so tests see production policy

  const server = createServer(async (req, res) => {
    let urlPath;
    try {
      urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    } catch {
      res.writeHead(400).end('Bad request');
      return;
    }
    const hit = await resolveFile(root, urlPath);

    // Apache adds the trailing slash to directory URLs with a redirect.
    if (hit?.dir && !urlPath.endsWith('/')) {
      res.writeHead(301, { Location: urlPath + '/' }).end();
      return;
    }
    if (hit) {
      const type = TYPES[path.extname(hit.file).toLowerCase()] ?? 'application/octet-stream';
      res.writeHead(200, { ...extra, "Content-Type": type });
      res.end(req.method === 'HEAD' ? undefined : await readFile(hit.file));
      return;
    }

    // Not found: status 404, body of the configured ErrorDocument.
    const errHit = await resolveFile(root, errDoc);
    if (errHit) {
      res.writeHead(404, { ...extra, "Content-Type": TYPES[".html"] });
      res.end(req.method === 'HEAD' ? undefined : await readFile(errHit.file));
    } else {
      res.writeHead(404, { 'Content-Type': TYPES['.txt'] });
      res.end(`Not Found (ErrorDocument ${errDoc} is missing from the build)`);
    }
  });

  await new Promise((ok, fail) => server.once('error', fail).listen(port, host, ok));
  const { port: actual } = server.address();
  return {
    server,
    url: `http://${host}:${actual}`,
    errorDocument: errDoc,
    close: () => new Promise((ok) => server.close(ok)),
  };
}

// CLI entry point.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [dir, port] = process.argv.slice(2);
  if (!dir) {
    console.error('usage: node serve.mjs <builddir> [port]');
    process.exit(2);
  }
  const s = await serve(dir, { port: Number(port ?? 8080) });
  console.log(`Serving ${path.resolve(dir)} at ${s.url}/ (404 -> ${s.errorDocument})`);
}
