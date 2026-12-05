// Local launcher for the companion static ZIP in the lab distribution.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
if (!process.argv[2]) throw Error('Укажите папку распакованного Кухонного бюро.');
const root = path.resolve(process.argv[2]);
const version = JSON.parse(fs.readFileSync(path.join(root, 'pwa-version.json'), 'utf8'));
const allowed = new Set([...Object.keys(version.files), 'pwa-version.json']);
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.css': 'text/css',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};
const origin = 'http://127.0.0.1:8791';
const server = http.createServer((req, res) => {
  if (req.method !== 'GET' || req.headers.host !== '127.0.0.1:8791') {
    res.writeHead(403).end();
    return;
  }
  const name = req.url.split('?')[0].slice(1) || 'index.html';
  if (
    !allowed.has(name) ||
    name.split('/').some((part) => !part || part === '..') ||
    name.includes('\\')
  ) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, {
    'Content-Type': types[path.extname(name)] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  });
  fs.createReadStream(path.join(root, name))
    .on('error', () => res.destroy())
    .pipe(res);
});
server.on('error', (e) => {
  console.error('Не удалось открыть Кухонное бюро:', e.code);
  process.exitCode = 1;
});
server.listen(8791, '127.0.0.1', () => console.log('Кухонное бюро · ' + origin));
