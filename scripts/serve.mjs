// معاينة محلية: بيركّب نفس شكل الموقع المنشور (dashboard + data).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const PORT = Number(process.env.PORT || 4173);
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml' };

function resolvePath(url) {
  const clean = decodeURIComponent(url.split('?')[0]);
  if (clean === '/' || clean === '') return path.join(ROOT, 'dashboard', 'index.html');
  if (clean === '/data/org.json') return path.join(ROOT, 'company', 'org.json');
  if (clean.startsWith('/data/')) return path.join(ROOT, clean.replace('/data/', ''));
  const inDash = path.join(ROOT, 'dashboard', clean);
  if (fs.existsSync(inDash)) return inDash;
  return path.join(ROOT, clean);
}

http.createServer((req, res) => {
  const file = resolvePath(req.url);
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
    res.end(buf);
  });
}).listen(PORT, () => console.log(`معاينة اللوحة: http://localhost:${PORT}`));
