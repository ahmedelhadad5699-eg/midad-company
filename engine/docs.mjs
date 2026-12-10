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

// الأرقام: نسبة مئوية إنجليزية أو عربية، أو سعر بالجنيه، ومعاها الجملة اللي جت فيها.
const NUM_EN = /(\d+(?:[.,]\d+)?)\s*percent/gi;
const NUM_AR = /(\d+(?:[.,]\d+)?)\s*[٪%]/g;
// الأسعار المطلقة: النشرة بتاعة متوسط أسعار السلع بتكتب «87.53 جنيه» — ده الرقم اللي القناة محتاجاه.
const NUM_EGP = /(\d+(?:[.,]\d+)?)\s*(?:جنيه|جنيها|جنيهاً|ج\.م|EGP|L\.E\.?)/gi;

// PDF بيطلع الحروف العربية في صور العرض (presentation forms) فبتتقرا مقطعة؛ NFKC بيرجّعها عربي عادي.
const norm = (t) => String(t || '').normalize('NFKC').replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');

// صف السعر في النشرة مكتوب بالإنجليزي كده:
// "reached to 87.53 pound in Oct 2026 compared to 80.78 pound in Sept 2026 with an increase 8.4%,
//  while the average sale price was 77.05 pound in Oct 2025 with an increase 13.6%."
// بنقراه كصف كامل عشان الفترة (شهري/سنوي) تفضل مربوطة برقمها زي ما المصدر بيقول.
// نص الـ PDF فيه بقايا تخطيط (أرقام صفحة وأسطر عربية بين الشهر والسنة)، فبنسيب مسافة صغيرة بينهم.
const MY = String.raw`([A-Za-z]{3,9})\.?[\s\S]{0,60}?(\d{4})`;
const PRICE_ROW = new RegExp(
  String.raw`(\d+(?:\.\d+)?)\s*pound\s*in\s*` + MY +
  String.raw`\s*compared to\s*(\d+(?:\.\d+)?)\s*pound\s*in\s*` + MY +
  String.raw`\s*with an?\s*(increase|decrease)\s*(?:of\s*)?([\d.]+)\s*%` +
  String.raw`[\s\S]{0,260}?(\d+(?:\.\d+)?)\s*pound\s*in\s*` + MY +
  String.raw`\s*with an?\s*(increase|decrease)\s*(?:of\s*)?([\d.]+)\s*%`,
  'gi');

function priceRowsFromPage(flat, page) {
  const out = [];
  for (const m of flat.matchAll(PRICE_ROW)) {
    const [all, price, mon, yr, prevPrice, prevMon, prevYr, dirMM, pctMM, agoPrice, agoMon, agoYr, dirYY, pctYY] = m;
    out.push({
      value: Number(price),
      raw: `${price} جنيه (${mon} ${yr})`,
      page,
      kind: 'price',
      quote: flat.slice(Math.max(0, m.index - 60), Math.min(flat.length, m.index + all.length + 10)).trim(),
      detail: {
        price_egp: Number(price), month: `${mon} ${yr}`,
        prev_price_egp: Number(prevPrice), prev_month: `${prevMon} ${prevYr}`,
        mom_pct: Number(pctMM), mom_dir: dirMM.toLowerCase(),
        year_ago_price_egp: Number(agoPrice), year_ago_month: `${agoMon} ${agoYr}`,
        yoy_pct: Number(pctYY), yoy_dir: dirYY.toLowerCase(),
      },
    });
  }
  return out;
}

// أي سعر مطلق في النص: «36.38 pound in Oct 2026» — بيغطي البنود اللي صفها اتقطع.
const PRICE_SIMPLE = /(\d+(?:\.\d+)?)\s*pound\s*in\s*([A-Za-z]{3,9})\.?[\s\S]{0,40}?(\d{4})/gi;

function figuresFromPage(text, page) {
  const flat = norm(text).replace(/\s+/g, ' ').trim();
  const out = [];
  const seen = new Set();
  const rows = priceRowsFromPage(flat, page);
  const covered = new Set(rows.map((r) => r.value));
  out.push(...rows);
  // أرقام المقارنة (الشهر اللي فات والسنة اللي فاتت) بتتعلّم عشان محدش يستشهد بيها كسعر النهاردة.
  const comparison = new Set();
  for (const r of rows) {
    if (r.detail?.prev_price_egp) comparison.add(r.detail.prev_price_egp);
    if (r.detail?.year_ago_price_egp) comparison.add(r.detail.year_ago_price_egp);
  }
  for (const m of flat.matchAll(PRICE_SIMPLE)) {
    const v = Number(m[1]);
    if (covered.has(v)) continue;
    covered.add(v);
    out.push({
      value: v,
      raw: `${m[1]} جنيه (${m[2]} ${m[3]})`,
      page,
      kind: 'price',
      quote: flat.slice(Math.max(0, m.index - 80), Math.min(flat.length, m.index + m[0].length + 60)).trim(),
      detail: { price_egp: v, month: `${m[2]} ${m[3]}`, comparison: comparison.has(v) },
    });
  }
  for (const re of [NUM_EN, NUM_AR, NUM_EGP]) {
    for (const m of flat.matchAll(re)) {
      const value = m[1].replace(',', '.');
      const start = Math.max(0, m.index - 120);
      const quote = flat.slice(start, Math.min(flat.length, m.index + 90)).trim();
      const raw = m[0].trim();
      const isPrice = /جنيه|pound|EGP|L\.E/i.test(raw);
      if (isPrice && covered.has(Number(value))) continue;
      const key = `${raw}|${page}|${quote.slice(0, 40)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ value: Number(value), raw, page, quote, kind: isPrice ? 'price' : 'rate' });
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

// النشرة الشهرية لمتوسط أسعار المستهلك لأهم السلع الغذائية: بنسأل الـ API عن آخر عدد،
// بنجيب ملفه من نفس المضيف، وبنقرا الأسعار بالجنيه بالصفحة. المعرّف ثابت والعدد هو اللي بيتغيّر.
async function readPublicationApi(doc) {
  const cached = readCache(doc.id);
  // الكاش القديم اتحفظ قبل ما نحفظ نص الصفحات، والتحقق محتاج النص. كاش مالوش صفحات
  // بيتقرا من جديد بدل ما يفضل يرجّع أرقام من غير إثبات.
  if (cached && cached[0]?.pages?.length) return cached;
  const metaRes = await fetch(`https://www.capmas.gov.eg:8080/api/Publication/SearchPublicationDetail?PublicationId=${doc.publicationId}`, {
    headers: { 'User-Agent': UA, Accept: 'application/json', Origin: 'https://www.capmas.gov.eg', Referer: 'https://www.capmas.gov.eg/' },
    signal: AbortSignal.timeout(45000),
  });
  if (!metaRes.ok) throw new Error(`HTTP ${metaRes.status} على بيانات النشرة`);
  const meta = await metaRes.json();
  const info = meta?.data || {};
  if (!info.pdfUrl) throw new Error('مفيش ملف PDF للنشرة');
  const buf = await fetchBytes(`https://www.capmas.gov.eg:8080${info.pdfUrl}`, 'https://www.capmas.gov.eg/');
  const text = await pdfText(buf);
  const entry = {
    id: doc.id,
    name_ar: `${doc.name_ar} — عدد ${info.studyPeriodAsString || ''}`.trim(),
    url: `https://www.capmas.gov.eg/publications/${doc.publicationId}`,
    date: String(info.releaseDate || '').slice(0, 10),
    locator: 'صفحة',
    figures: [],
  };
  const ppages = text.split('\f');
  ppages.forEach((page, i) => {
    if (!page.trim()) return;
    entry.figures.push(...figuresFromPage(page, i + 1));
  });
  // نص الصفحات بيتحفظ للتحقق: الرقم لازم يكون مطبوع على الصفحة نفسها.
  entry.pages = ppages.map((p) => norm(p).replace(/\s+/g, ' ').trim());
  if (!entry.figures.length) entry.error = 'النشرة اتقرت بس مفيش أسعار في نصها';
  const out = [entry];
  writeCache(doc.id, out);
  return out;
}

export async function readDocuments(docs = []) {
  const results = [];
  for (const doc of docs) {
    if (doc.type !== 'publication-api') continue;
    try {
      const got = await readPublicationApi(doc);
      for (const g of got) {
        if (!g.figures.length && !g.error) g.error = 'مفيش أرقام في النشرة';
        results.push(g);
      }
    } catch (err) {
      results.push({ id: doc.id, name_ar: doc.name_ar, url: `https://www.capmas.gov.eg/publications/${doc.publicationId}`, date: doc.date || '', figures: [], error: String(err.message).slice(0, 90) });
    }
  }
  docs = docs.filter((d) => d.type !== 'publication-api');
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
      // نص كل صفحة بيتحفظ عشان التحقق: الرقم بيتأكد إنه مطبوع على الصفحة نفسها،
      // مش بس إن المستخرج شافه. ده بيمسك الصفحات اللي المستخرج بيقراها ناقص.
      entry.pages = pages.map((p) => norm(p).replace(/\s+/g, ' ').trim());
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
  // بلوك مختصر: الطبقة المجانية عندها سقف توكنز لكل طلب (Groq ٨٠٠٠ في الدقيقة)،
  // و٨٧ رقم مقتبس بيعدّي السقف ويرجّع 413 بدل رد. ٦ أرقام لكل مستند واقتباس قصير بيفي بالغرض.
  if (!docs?.length) return '';
  const seen = new Set();
  const lines = [];
  for (const d of docs) {
    if (seen.has(d.id)) continue;
    seen.add(d.id);
    if (d.error) { lines.push(`- ${d.name_ar} (${d.url}): ${d.error} — ممنوع الاستشهاد بأي رقم منه.`); continue; }
    const sorted = [...d.figures].sort((a, b) => (b.kind === 'price') - (a.kind === 'price'));
    const figs = sorted.slice(0, 6).map((f) => {
      const t = f.detail;
      if (t && t.mom_pct !== undefined) {
        const sign = (dir) => (dir === 'decrease' ? '−' : '+');
        return `   · ${t.price_egp} جنيه في ${t.month} — شهري ${sign(t.mom_dir)}${t.mom_pct}% عن ${t.prev_month} — سنوي ${sign(t.yoy_dir)}${t.yoy_pct}% عن ${t.year_ago_month} (صفحة ${f.page})`;
      }
      if (t) return `   · ${t.price_egp} جنيه في ${t.month}${t.comparison ? ' [سعر مقارنة]' : ''} (صفحة ${f.page})`;
      return `   · ${f.raw} (صفحة ${f.page}) — «…${String(f.quote).slice(0, 90)}…»`;
    });
    lines.push(`- ${d.name_ar} — ${d.date || ''}\n${figs.join('\n')}`);
  }
  return `أرقام مقروءة من مستندات رسمية النهاردة:
${lines.join('\n')}

قاعدة: الرقم ما يدخلش السكريبت غير لو هو من اللي فوق، ومكتوب بعده [الجهة — البيان والتاريخ — الصفحة]. اللي مش من فوق بيتشال والجملة تتكتب من غيره. النسب بالفترة اللي المصدر بيقولها (شهري/سنوي) زي ما هي.`;
}

