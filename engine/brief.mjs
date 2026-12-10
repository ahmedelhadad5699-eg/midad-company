// بريف تنفيذي مبني بالحساب مش بالتوليد: الأرقام من ملف مراجَع بالعين، وكل رقم بيتأكد
// ضد البيان الرسمي نفسه (نفس القيمة ونفس الصفحة) قبل ما يدخل البريف. مفيش موديل بيكتب هنا،
// فمفيش احتمال إن البريف يتقطع أو يكرر نفسه أو يخترع رقم. الكاتب بيكتب الكلام حوالين الأرقام.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { saveRun } from './memory.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIG_DIR = path.join(HERE, '..', 'company', 'figures');

const SECONDS = [5, 7, 7, 7, 7, 7, 7, 13]; // ٦٠ بالظبط
const TOTAL = 60;

export function loadFigureSet(month) {
  const files = fs.readdirSync(FIG_DIR).filter((f) => f.endsWith('.json')).sort();
  if (!files.length) throw new Error('مفيش ملف أرقام مراجَع في company/figures');
  const pick = month ? `${month}.json` : files[files.length - 1];
  const file = files.includes(pick) ? pick : files[files.length - 1];
  return { ...JSON.parse(fs.readFileSync(path.join(FIG_DIR, file), 'utf8')), file };
}

// التحقق: الرقم لازم يكون موجود في البيان الرسمي بنفس القيمة على نفس الصفحة.
// صفحة النشرة المطبوعة = صفحة ملف الـPDF ناقص الإزاحة المكتوبة في الملف.
export function verifyFigureSet(set, docs) {
  const pool = [];
  for (const d of docs || []) for (const f of d.figures || []) pool.push({ ...f, doc: d });
  const pageText = (docName, pageNo) => {
    const d = (docs || []).find((x) => x.name_ar === docName);
    return d?.pages?.[pageNo - 1] || '';
  };
  const printed = (v) => {
    const t = String(v);
    const esc = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^\\d.])${esc}([^\\d]|$)`);
  };
  // التحقق على مرحلتين: (١) الرقم موجود في المستخرج على الصفحة المتوقعة،
  // أو (٢) الرقم مطبوع فعلًا في نص الصفحة نفسها. التانية بتغطي الصفحات اللي
  // المستخرج بيقراها ناقص، ومش بتقبل رقم من صفحة تانية.
  const check = (row) => {
    const off = row.source ? (set.rateOffset ?? 0) : (set.pdfOffset ?? 0);
    const wantPage = Number(row.page) + off;
    const hit = pool.find(
      (g) => Math.abs(Number(g.value) - Number(row.value)) < 0.011 && Number(g.page) === wantPage,
    );
    if (hit) return { ...row, verified: true, doc: hit.doc?.name_ar || null, how: 'مستخرج' };
    const docName = (docs || []).map((d) => d.name_ar).find((n) => {
      if (row.source) return n.includes('البنك المركزي');
      return n.includes('أسعار المستهلك') && n.includes('نشرة');
    });
    const txt = docName ? pageText(docName, wantPage) : '';
    if (txt && printed(row.value).test(txt)) return { ...row, verified: true, doc: docName, how: 'نص الصفحة' };
    return { ...row, verified: false, doc: docName || null, how: null };
  };
  const figures = (set.figures || []).map(check);
  const rates = (set.rates || []).map(check);
  return {
    figures,
    rates,
    verifiedCount: figures.filter((f) => f.verified).length,
    staleCount: figures.filter((f) => !f.verified).length,
    rateVerified: rates.filter((r) => r.verified).length,
  };
}

const sign = (dir) => (dir === 'decrease' ? '−' : '+');
const n2 = (v) => (Number.isInteger(Number(v)) ? String(Number(v)) : Number(v).toFixed(2));
const pct = (v) => Number(v).toFixed(1);
const rateNum = (v) => (Number(v) % 1 === 0 ? String(Number(v)) : Number(v).toFixed(1));

function cite(set, row) {
  if (row.kind === 'rate' || row.source) return `${row.source || set.source} — ${row.asOf || set.edition} — ص ${row.page}`;
  return `${set.source} — ${set.bulletin} — ${set.edition} — ص ${row.page}`;
}

// جملة الرقم: الرقم والوحدة والقوس مثبتين، والكاتب بيكتب حواليهم بس.
function slot(set, row) {
  const unit = row.unit === '%' ? '%' : ` ${row.unit}`;
  return `«${row.item} ______ ${n2(row.value)}${unit} ______ [${cite(set, row)}]»`;
}

function pickShots(v) {
  const prices = v.figures.filter((f) => f.verified);
  const used = new Set();
  // الرقم بإشارته: النازل بيبقى سالب، فالمقارنة واحدة لكل البنود.
  const sMom = (f) => (f.momDir === 'decrease' ? -Math.abs(f.mom) : Math.abs(f.mom));
  const sYoy = (f) => (f.yoyDir === 'decrease' ? -Math.abs(f.yoy) : Math.abs(f.yoy));
  const takeBest = (score, keep = () => true) => {
    const c = prices.filter((f) => !used.has(f.item) && keep(f)).sort((a, b) => score(b) - score(a))[0];
    if (c) used.add(c.item);
    return c;
  };
  const shots = [];
  shots.push({ label: 'هوك', text: 'سؤال مباشر عن فلوس المرتب: راحت فين الشهر ده؟ من غير أي رقم.', row: null });
  const topMom = takeBest(sMom, (f) => sMom(f) > 0);
  shots.push({ label: 'أعلى زيادة شهرية', text: topMom ? `أكبر زيادة في شهر واحد: ${topMom.item} ${sign(topMom.momDir)}${pct(topMom.mom)}% عن الشهر اللي فات.` : '', row: topMom });
  const secondMom = takeBest(sMom, (f) => sMom(f) > 0);
  shots.push({ label: 'بند تاني زاد', text: secondMom ? `وبعده ${secondMom.item}: ${sign(secondMom.momDir)}${pct(secondMom.mom)}% في الشهر.` : '', row: secondMom });
  const topYoy = takeBest(sYoy);
  shots.push({ label: 'المقارنة السنوية', text: topYoy ? `${topYoy.item} على سنة: ${sign(topYoy.yoyDir)}${pct(topYoy.yoy)}% عن نفس الشهر السنة اللي فاتت.` : '', row: topYoy });
  const faller = takeBest((f) => -sMom(f), (f) => sMom(f) < 0);
  shots.push({ label: 'البند اللي نزل', text: faller ? `وفي بند نزل فعلًا: ${faller.item} ${sign(faller.momDir)}${pct(faller.mom)}% في الشهر.` : '', row: faller });
  const biggest = takeBest((f) => f.value);
  shots.push({ label: 'أغلى بند في القايمة', text: biggest ? `وأغلى حاجة في القايمة: ${biggest.item}.` : '', row: biggest });
  const rate = v.rates.find((r) => r.verified) || v.rates[0];
  shots.push({ label: 'الفايدة', text: rate ? `والفايدة لسه عالية: ${rate.item} ${rateNum(rate.value)}%.` : '', row: rate });
  shots.push({ label: 'قفلة', text: 'جملة واحدة يقول فيها المشاهد يعمل إيه دلوقتي.', row: null });
  return shots.map((s, i) => ({ ...s, i: i + 1, seconds: SECONDS[i] }));
}

export function buildBrief({ directive, set, v, now = new Date() }) {
  const shots = pickShots(v);
  const sum = shots.reduce((a, s) => a + s.seconds, 0);
  if (sum !== TOTAL) throw new Error(`اللقطات بتجمع ${sum} ثانية مش ${TOTAL}`);
  const rows = v.figures.slice().sort((a, b) => Number(b.verified) - Number(a.verified) || b.value - a.value);
  const stamp = now.toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
  const L = [];
  L.push(`# بريف تنفيذي — ${directive}`);
  L.push('');
  L.push(`البيان: ${set.source} — ${set.bulletin} — ${set.edition}.`);
  L.push(`التحقق: ${v.verifiedCount}/${v.figures.length} رقم اتأكد من البيان نفسه (نفس القيمة ونفس الصفحة)، و${v.rateVerified}/${v.rates.length} سعر فايدة.`);
  if (v.staleCount) L.push(`أرقام ما اتأكدتش ومتشالة من اللقطات: ${v.figures.filter((f) => !f.verified).map((f) => f.item).join('، ')}.`);
  L.push(`اتولّد: ${stamp} · البريف ده محسوب من ملف الأرقام المراجَع، مش مكتوب بموديل.`);
  L.push('');
  L.push('## ١. الخطوط العريضة');
  L.push('');
  for (const s of shots) {
    const from = shots.slice(0, s.i - 1).reduce((a, x) => a + x.seconds, 0);
    L.push(`${s.i}. [${from}–${from + s.seconds} ث] ${s.label}: ${s.text}`);
  }
  L.push('');
  L.push('## ٢. بلوك الأرقام');
  L.push('');
  L.push('| البند | الرقم | الوحدة | الشهر | شهري | سنوي | الصفحة | التحقق |');
  L.push('|---|---|---|---|---|---|---|---|');
  for (const f of rows) {
    L.push(`| ${f.item} | ${n2(f.value)} | ${f.unit} | ${f.month || set.edition} | ${sign(f.momDir)}${pct(f.mom)}% | ${sign(f.yoyDir)}${pct(f.yoy)}% | ${f.page} | ${f.verified ? 'متحقق' : 'مش متحقق — متشال'} |`);
  }
  for (const r of v.rates) {
    L.push(`| ${r.item} | ${rateNum(r.value)} | ${r.unit} | ${r.asOf || set.edition} | — | — | ${r.page} | ${r.verified ? 'متحقق' : 'مش متحقق'} |`);
  }
  L.push('');
  L.push(`مصدر الأسعار: ${set.source} — ${set.bulletin} — ${set.edition}. أرقام الفايدة: البنك المركزي المصري — بيان لجنة السياسة النقدية — ٢٩ أكتوبر ٢٠٢٦.`);
  L.push('');
  L.push('## ٣. جدول اللقطات');
  L.push('');
  L.push('| # | الثواني | اللقطة | الرقم اللي في الجملة |');
  L.push('|---|---|---|---|');
  for (const s of shots) {
    const from = shots.slice(0, s.i - 1).reduce((a, x) => a + x.seconds, 0);
    L.push(`| ${s.i} | ${from}–${from + s.seconds} | ${s.row?.shot || s.label} | ${s.row ? `${n2(s.row.value)}${s.row.unit === '%' ? '%' : ' ' + s.row.unit} — ص ${s.row.page}` : 'من غير رقم'} |`);
  }
  L.push('');
  L.push('المجموع: ٦٠ ثانية بالظبط.');
  L.push('');
  L.push('## ٤. الجمل — الرقم في مكانه');
  L.push('');
  L.push('الكاتب يكتب الكلام حوالين الرقم بس. الرقم والوحدة والقوس مثبتين: ممنوع يتغيروا، وممنوع يتزود رقم جديد.');
  L.push('');
  for (const s of shots) {
    L.push(`**لقطة ${s.i}** — ${s.label}`);
    if (s.row) L.push(`- الجملة: ${slot(set, s.row)}`);
    else L.push(`- الجملة: مفيش رقم في اللقطة دي.`);
    L.push(`- اللقطة المقترحة: ${s.row?.shot || s.label}`);
    L.push('');
  }
  L.push('## ٥. اللي ممنوع');
  L.push('');
  L.push('- ممنوع تغيير رقم أو وحدة أو قوس مصدر.');
  L.push('- ممنوع رقم مش في بلوك الأرقام فوق.');
  L.push('- ممنوع «أعلى» من غير تحديد أعلى في إيه، وممنوع خلط النسبة الشهرية بالسنوية.');
  L.push('- الجملة اللي فيها رقم من غير قوس بتتشال هي والقوس اللي معاها لوحدها.');
  L.push('');
  return { markdown: L.join('\n'), shots, sum, verifiedCount: v.verifiedCount, staleCount: v.staleCount };
}

// تشغيلة كاملة في وضع البريف: بتقرا الأرقام، بتتحقق، بتكتب brief.md وfinal.md، وبتحفظ السجل.
export function writeBriefRun({ runId, RUNS, directive, docs, job, org, log = () => {}, month }) {
  const set = loadFigureSet(month);
  const v = verifyFigureSet(set, docs);
  const minOk = 6;
  if (process.env.BRIEF_DEBUG === '1') {
    for (const f of v.figures.filter((x) => !x.verified).slice(0, 3)) {
      const d = (docs || []).find((x) => x.name_ar === f.doc);
      const pg = d?.pages?.[Number(f.page) + (set.pdfOffset ?? 0) - 1] || '';
      log(`  … مش متحقق: ${f.item} ${f.value} ص${f.page} · نص الصفحة ${pg.length} حرف · فيه الرقم؟ ${pg.includes(String(f.value))}`);
    }
  }
  const brief = buildBrief({ directive, set, v });
  const started = new Date();
  const dir = path.join(RUNS, runId);
  fs.mkdirSync(dir, { recursive: true });
  const ok = v.verifiedCount >= minOk;
  const status = ok ? 'complete' : 'failed';
  fs.writeFileSync(path.join(dir, 'brief.md'), brief.markdown, 'utf8');
  if (ok) fs.writeFileSync(path.join(dir, 'final.md'), brief.markdown, 'utf8');
  const run = {
    id: runId,
    job: job ? { id: job.id, name: job.name } : null,
    directive,
    mode: 'brief',
    status,
    fail_reason: ok ? null : `أقل من ${minOk} رقم متحقق (${v.verifiedCount}) — البريف مش بيتسلّم`,
    started_at: started.toISOString(),
    finished_at: new Date().toISOString(),
    duration_s: 0,
    provider: 'deterministic',
    provider_actual: 'deterministic',
    model: 'brief-from-reviewed-figures',
    model_actual: 'brief-from-reviewed-figures',
    company: { name: org?.company?.name_ar || 'مِداد', mark: org?.company?.mark || '' },
    documents: (docs || []).map((d) => ({ id: d.id, name_ar: d.name_ar, date: d.date, url: d.url, figures: d.figures.length, error: d.error || null })),
    figures: { file: set.file, verified: v.verifiedCount, stale: v.staleCount, rates_verified: v.rateVerified },
    steps: [],
    stats: { words: brief.markdown.split(/\s+/).length, shots: brief.shots.length, seconds: brief.sum, calls: 0, tokens_in: 0, tokens_out: 0 },
    final: ok ? { output: brief.markdown, note: `بريف مبني من ${v.verifiedCount} رقم متحقق` } : { output: '', note: 'التشغيلة فشلت قبل التسليم' },
  };
  fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify(run, null, 2), 'utf8');
  saveRun(run);
  log(`  ✓ بريف: ${v.verifiedCount}/${v.figures.length} رقم متحقق · ${brief.shots.length} لقطة · ${brief.sum} ثانية · ${status}`);
  return run;
}
