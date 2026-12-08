// قراءة أرقام من مستندات رسمية (PDF) بالاقتباس الحرفي: اسم البيان، التاريخ، الصفحة.
// القاعدة: الرقم بيتاخد من نص المستند نفسه. لو الصفحة ما فتحتش أو الملف مش PDF، بنقول كده
// ومش بنستنتج رقم. مفيش تقريب ولا تخمين.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const ROOT_DIR = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

async function fetchBytes(url, referer) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/pdf,*/*', Referer: referer || 'https://www.cbe.org.eg/' },
    signal: AbortSignal.timeout(30000),
    redirect: 'follow',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const head = buf.subarray(0, 5).toString('latin1');
  if (head !== '%PDF-') throw new Error(`مش PDF (${buf.length} بايت)`);
  return buf;
}

async function pdfText(buf) {
  const tmp = path.join(os.tmpdir(), `midad-doc-${Date.now()}.pdf`);
  fs.writeFileSync(tmp, buf);
  try {
    const { stdout } = await run('pdftotext', ['-layout', tmp, '-'], { maxBuffer: 12 * 1024 * 1024, timeout: 40000 });
    return stdout;
  } finally {
    try { fs.unlinkSync(tmp); } catch {}
  }
}

// الأرقام: نسبة مئوية إنجليزية أو عربية، ومعاها الجملة اللي جت فيها.
const NUM_EN = /(\d+(?:[.,]\d+)?)\s*percent/gi;
const NUM_AR = /(\d+(?:[.,]\d+)?)\s*[٪%]/g;

function figuresFromPage(text, page) {
  const flat = text.replace(/\s+/g, ' ').trim();
  const out = [];
  for (const re of [NUM_EN, NUM_AR]) {
    for (const m of flat.matchAll(re)) {
      const value = m[1].replace(',', '.');
      const start = Math.max(0, m.index - 110);
      const quote = flat.slice(start, Math.min(flat.length, m.index + 40)).trim();
      out.push({ value: Number(value), raw: m[0].trim(), page, quote });
    }
  }
  return out;
}

function stripHtml(html) {
  return String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

// الجهات اللي بتنشر البيان كنص في API (مش PDF): بنقرا الفقرات ونرقّمها بدل الصفحة.
const CACHE_PATH = path.join(ROOT_DIR, 'company', 'memory', 'doc-cache.json');

function todayKey() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
}

function readCache(id) {
  try {
    const all = JSON.parse(fs.readFileSync(CACHE_PATH, 'utf8'));
    const hit = all[id];
    if (hit && hit.day === todayKey()) return hit.docs;
  } catch {}
  return null;
}

function writeCache(id, docs) {
  let all = {};
  try { all = JSON.parse(fs.readFileSync(CACHE_PATH, 'utf8')); } catch {}
  all[id] = { day: todayKey(), docs };
  fs.mkdirSync(path.dirname(CACHE_PATH), { recursive: true });
  fs.writeFileSync(CACHE_PATH, JSON.stringify(all, null, 1));
}

async function readNewsApi(doc) {
  const cached = readCache(doc.id);
  if (cached) return cached;
  const res = await fetch(doc.api, {
    headers: { 'User-Agent': UA, Accept: 'application/json', Origin: 'https://www.capmas.gov.eg', Referer: 'https://www.capmas.gov.eg/' },
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  const items = Array.isArray(json?.data) ? json.data : json?.data ? [json.data] : [];
  const re = new RegExp(doc.match || '.', 'i');
  const hits = items.filter((it) => re.test(`${it.title || ''} ${it.brief || ''}`)).slice(0, doc.max || 1);
  if (!hits.length) throw new Error('مفيش بيان مطابق في القائمة');
  const docs = hits.map((it) => {
    const text = stripHtml(it.content);
    const paras = text.split('\n').map((x) => x.trim()).filter(Boolean);
    const figures = [];
    paras.forEach((p, i) => figures.push(...figuresFromPage(p, i + 1)));
    return {
      id: doc.id,
      name_ar: `${doc.name_ar} — ${String(it.title || '').trim()}`,
      url: doc.api,
      date: it.newsDate || it.date || doc.date || '',
      locator: 'فقرة',
      figures: figures.slice(0, 20),
    };
  });
  writeCache(doc.id, docs);
  return docs;
}

export async function readDocuments(docs = []) {
  const results = [];
  for (const doc of docs) {
    if (doc.type === 'news-api') {
      try {
        const got = await readNewsApi(doc);
        for (const g of got) {
          if (!g.figures.length) g.error = 'البيان اتقرا بس مفيش أرقام في نصه';
          results.push(g);
        }
      } catch (err) {
        results.push({ id: doc.id, name_ar: doc.name_ar, url: doc.api, date: doc.date || '', figures: [], error: String(err.message).slice(0, 90) });
      }
      continue;
    }
    const entry = { id: doc.id, name_ar: doc.name_ar, url: doc.url, date: doc.date || '', locator: 'صفحة', figures: [] };
    try {
      const buf = await fetchBytes(doc.url, doc.referer);
      const text = await pdfText(buf);
      const pages = text.split('\f');
      pages.forEach((p, i) => {
        if (!p.trim()) return;
        entry.figures.push(...figuresFromPage(p, i + 1));
      });
      if (!entry.figures.length) entry.error = 'المستند اتقرا بس مفيش أرقام في النص';
    } catch (err) {
      entry.error = String(err.message).slice(0, 90);
    }
    results.push(entry);
  }
  return results;
}

// بلوك بيتحط في تعليمات الوكيل: الأرقام بالاقتباس، ولو مفيش، بنقول مفيش.
export function documentsBlock(docs) {
  if (!docs?.length) return '';
  const lines = docs.map((d) => {
    if (d.error) return `- ${d.name_ar} (${d.url}): ${d.error} — ممنوع الاستشهاد بأي رقم منه في التشغيلة دي.`;
    const figs = d.figures.slice(0, 14).map((f) => `   · ${f.raw} (${d.locator || 'صفحة'} ${f.page}) — «…${f.quote}…»`);
    return `- ${d.name_ar} — ${d.date || ''}\n${figs.join('\n')}`;
  });
  return `أرقام مقروءة من مستندات رسمية النهاردة (اقتباس حرفي بالصفحة):
${lines.join('\n')}

قاعدة الاستشهاد: لو استخدمت رقم من دول، اكتب بعده بالظبط: [الجهة — اسم البيان والتاريخ — الصفحة/الفقرة رقم]. لو الرقم مش موجود فيهم، اكتب «مصدر غير متاح». ممنوع تقريب رقم أو تغيير نسبته.`;
}
