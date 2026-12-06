// معاينة محلية: بيخدم dashboard/ زي ما GitHub Pages بيخدمه بالظبط.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'dashboard');
const PORT = Number(process.env.PORT || 4173);
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml' };

http.createServer((req, res) => {
  const clean = decodeURIComponent(req.url.split('?')[0]);
  const file = clean === '/' ? path.join(ROOT, 'index.html') : path.join(ROOT, clean);
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
    res.end(buf);
  });
}).listen(PORT, () => console.log(`معاينة: http://localhost:${PORT}`));
