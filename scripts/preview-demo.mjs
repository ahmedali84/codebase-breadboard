#!/usr/bin/env bun
// Tiny local static server to preview `hosts/demo/dist` in a browser.
// Usage: `bun run build:demo && bun run demo:preview` (or `--port=4173`).

import { existsSync, statSync } from 'node:fs';
import { dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const distDir = resolve(rootDir, 'hosts/demo/dist');

const portArg = process.argv.find((arg) => arg.startsWith('--port='));
const port = portArg ? Number(portArg.slice('--port='.length)) : Number(process.env.PORT ?? 4173);

if (!existsSync(resolve(distDir, 'index.html'))) {
  console.error('hosts/demo/dist/index.html not found. Run `bun run build:demo` first.');
  process.exit(1);
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.css': 'text/css; charset=utf-8',
};

const server = Bun.serve({
  port: Number.isFinite(port) && port > 0 ? port : 4173,
  fetch(req) {
    const url = new URL(req.url);
    const relPath = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '');
    const filePath = resolve(distDir, relPath);

    if (!filePath.startsWith(distDir) || !existsSync(filePath) || !statSync(filePath).isFile()) {
      return new Response('Not found', { status: 404 });
    }

    const contentType = MIME_TYPES[extname(filePath)] ?? 'application/octet-stream';
    return new Response(Bun.file(filePath), {
      headers: {
        'content-type': contentType,
        'cache-control': 'no-cache',
      },
    });
  },
});

console.log(`Serving Codebase Breadboard Live Demo at http://localhost:${server.port}/`);
