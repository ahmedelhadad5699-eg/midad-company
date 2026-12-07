#!/usr/bin/env node
// اختبار الموظفين: كل وكيل بياخد نداء حقيقي واحد بالموديل اللي الشركة شغالة عليه،
// وبنحكم على المخرج إنه صالح لدوره — مش بس إن النداء رجع.
// الاستخدام:
//   node engine/selftest.mjs                 كل الوكلاء
//   node engine/selftest.mjs --only mona,hatem   إعادة اختبار ناس بعينها
//   node engine/selftest.mjs --concurrency 4
import fs from 'node:fs';
import path from 'node:path';
import { callModel, providerInfo } from './providers.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const org = JSON.parse(fs.readFileSync(path.join(ROOT, 'company', 'org.json'), 'utf8'));
const teamById = new Map(org.teams.map((t) => [t.id, t]));

const args = process.argv.slice(2);
const onlyArg = args.indexOf('--only');
const only = onlyArg >= 0 ? new Set(args[onlyArg + 1].split(',').map((s) => s.trim())) : null;
const concArg = args.indexOf('--concurrency');
const concurrency = concArg >= 0 ? Math.max(1, Number(args[concArg + 1]) || 3) : 3;

// مهمة اختبار قصيرة لكل وكيل: بتستخدم مخرجاته المعلنة، مش توجيه عام
const TASKS = {
  monitor: 'التوجيه: «الاقتصاد المصري النهاردة». هات ٣ عناوين أو مؤشرات من اللي عندك، ومصدر كل واحد.',
  research: 'التوجيه: «هل التضخم في مصر بينزل فعلاً؟». هات اللي تقدر تأكده، وقول إيه اللي مش متاح.',
  content: 'التوجيه: «فيديو قصير عن غلاء المعيشة». نفّذ مخرجك على التوجيه ده في سطور قليلة.',
  edit: 'التوجيه: «راجع النص: الدولار وصل ٥٤ جنيه والتضخم نزل ١٢٪». نفّذ مراجعتك على السطر ده.',
  tech: 'التوجيه: «سكربت يقرا ملف JSON ويطبع عدد العناصر». نفّذ مخرجك على التوجيه ده.',
  tools: 'التوجيه: «أداة مفتوحة المصدر لتحويل النص لصوت». قول اللي تعرفه واللي محتاج بحث.',
  growth: 'التوجيه: «نمو قناة شورتس جديدة». نفّذ مخرجك على التوجيه ده.',
  ops: 'التوجيه: «عميل بيشتكي إن الطلب اتأخر ٥ أيام». نفّذ مخرجك على الحالة دي.',
  lead: 'التوجيه: «٣ أفكار محتوى للأسبوع». نفّذ دورك القيادي على التوجيه ده.',
  automation: 'التوجيه: «نشر حلقة على يوتيوب وفيسبوك وتيك توك». نفّذ مخرجك على التوجيه ده.',
};

function promptOf(a) {
  const raw = fs.readFileSync(path.join(ROOT, a.prompt_file), 'utf8');
  const i = raw.indexOf('## التوجيه');
  return (i >= 0 ? raw.slice(i + '## التوجيه'.length) : raw).trim();
}

function expectedMarkers(prompt) {
  const out = new Set();
  for (const m of prompt.matchAll(/\*\*([^*\n]{2,40}?)\s*[:：]\*\*/g)) out.add(m[1].trim());
  return [...out];
}

const words = (s) => (String(s || '').trim().match(/\S+/g) || []).length;

async function testAgent(a, provider, model) {
  const prompt = promptOf(a);
  const markers = expectedMarkers(prompt);
  const task = TASKS[a.team] || 'التوجيه: «فيديو قصير عن الاقتصاد المصري». نفّذ مخرجك في سطور قليلة.';
  const started = Date.now();
  const res = { agent: a.id, name: a.name, team: a.team, team_name: teamById.get(a.team)?.name_ar || a.team, role: a.role };
  try {
    const r = await callModel({ system: prompt, user: task, temperature: 0.3, maxTokens: 900, provider, model });
    res.provider = r.provider;
    res.model = r.model || model;
    res.ms = Date.now() - started;
    res.degraded = !!r.degraded;
    res.words = words(r.text);
    res.chars = (r.text || '').length;
    res.head = String(r.text || '').replace(/\s+/g, ' ').slice(0, 160);
    const hits = markers.filter((m) => String(r.text).includes(m));
    res.markers_expected = markers.length;
    res.markers_hit = hits.length;
    // فحص الدقة: بيمسك الادعاءات الرقمية الحقيقية بس (نسبة أو مبلغ) من غير مصدر.
    // التوقيتات وأكواد الألوان والسنين والأرقام جوه الكود مش ادعاءات، ومش بتتحسب.
    const raw = String(r.text || '');
    const cleaned = raw
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/`[^`]*`/g, ' ')
      .replace(/\b\d{1,2}:\d{2}(:\d{2})?\b/g, ' ')
      .replace(/#[0-9A-Fa-f]{3,8}\b/g, ' ')
      .replace(/\b(19|20)\d{2}\b/g, ' ')
      .replace(/\b\d+\s*(px|KB|MB|كيلوبايت|ميجا)\b/gi, ' ');
    // الأرقام العربية الهندية (١٢) واللاتينية (12) نفس الرقم: بنوحّدهم قبل المقارنة
    const normalizeDigits = (str) => String(str).replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
    const taskDigits = new Set((normalizeDigits(task).match(/\d+/g) || []));
    const claims = [...cleaned.matchAll(/(\d+)\s*(?:%|٪|جنيه|دولار|ج\.م)/g)]
      .filter((m) => !taskDigits.has(normalizeDigits(m[1])))
      .map((m) => m[0].trim());
    const sourceCue = /مصدر|المصدر|بحسب|وفق|رابط|http|تقرير|البنك المركزي|الجهاز المركزي|من التوجيه|التوجيه|مش متاح|مش مؤكد|غير مؤكد/i.test(raw);
    res.claims = claims.length;
    res.source_cue = sourceCue;
    if (!r.text || res.words < 12) res.reason = `مخرج فاضي أو قصير (${res.words} كلمة)`;
    else if (res.degraded) res.reason = 'رد استدلال من غير مخرج (content فاضي)';
    else if (claims.length && !sourceCue) res.reason = `ادعاء رقمي من غير مصدر (${claims.slice(0, 3).join('، ')})`;
    res.pass = !res.reason;
  } catch (err) {
    res.provider = null;
    res.model = model;
    res.ms = Date.now() - started;
    res.pass = false;
    res.reason = String(err.message || err).replace(/\s+/g, ' ').slice(0, 180);
  }
  return res;
}

const prov = providerInfo();
const agents = org.agents.filter((a) => !only || only.has(a.id));
console.log(`اختبار ${agents.length} وكيل · المزوّد ${prov.name} · الموديل ${prov.model} · تزامن ${concurrency}`);

const results = [];
let cursor = 0;
async function worker() {
  while (cursor < agents.length) {
    const a = agents[cursor++];
    const r = await testAgent(a, prov.name, prov.model);
    results.push(r);
    console.log(`${r.pass ? '✓' : '✗'} ${r.agent.padEnd(9)} ${r.team.padEnd(10)} ${String(r.words || 0).padStart(4)} كلمة · ${Math.round((r.ms || 0) / 1000)}s ${r.reason ? '· ' + r.reason : ''}`);
  }
}
await Promise.all(Array.from({ length: Math.min(concurrency, agents.length) }, worker));

results.sort((x, y) => (x.team + x.agent).localeCompare(y.team + y.agent));
const failed = results.filter((r) => !r.pass);
const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 13);
const dir = path.join(ROOT, 'runs', `selftest-${stamp}`);
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify({ at: new Date().toISOString(), provider: prov.name, model: prov.model, results }, null, 2), 'utf8');

const table = ['| # | الوكيل | الفريق | الموديل | النتيجة | الزمن | الدقة | السبب |', '|---|---|---|---|---|---|---|---|',
  ...results.map((r, i) => `| ${i + 1} | ${r.name} (${r.agent}) | ${r.team_name} | ${r.model || '—'} | ${r.pass ? 'ناجح' : 'فاشل'} | ${r.ms ? Math.round(r.ms / 100) / 10 : '—'}s | ${r.pass ? 'مطابق' : 'مخالف'} | ${r.reason || '—'} |`)].join('\n');
fs.writeFileSync(path.join(dir, 'report.md'), `# اختبار الموظفين — ${new Date().toISOString()}\n\nالمزوّد: ${prov.name} · الموديل: ${prov.model}\n\nناجح ${results.length - failed.length} من ${results.length}\n\n${table}\n`, 'utf8');
const times = results.filter((r) => r.ms).map((r) => r.ms).sort((a, b) => a - b);
const p50 = times.length ? times[Math.floor(times.length / 2)] : 0;
console.log(`\nناجح ${results.length - failed.length}/${results.length} · فشل ${failed.length} · وسيط الزمن ${Math.round(p50 / 1000)}s`);
if (failed.length) console.log('فاشلين: ' + failed.map((f) => f.agent).join(', '));
console.log(`التقرير: runs/selftest-${stamp}/`);
process.exit(failed.length ? 1 : 0);
