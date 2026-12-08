// تقرير سريع من قاعدة الشركة: عدد الصفوف في كل جدول، وآخر تشغيلة وخطواتها.
// بيتشغّل بمتغيرات SUPABASE_URL و SUPABASE_SERVICE_KEY (زي المحرك بالظبط)، ومش بيطبع أي مفتاح.
const BASE = String(process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = String(process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_KEY || '');
if (!BASE || !KEY) {
  console.error('محتاج SUPABASE_URL و SUPABASE_SERVICE_KEY');
  process.exit(2);
}

async function get(path) {
  const res = await fetch(`${BASE}/rest/v1/${path}`, {
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, Prefer: 'count=exact' },
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${path} → ${res.status}: ${text.slice(0, 200)}`);
  const range = res.headers.get('content-range') || '';
  const total = Number(range.split('/')[1] || 0);
  return { total, rows: text ? JSON.parse(text) : [] };
}

const tables = ['teams', 'agents', 'runs', 'steps', 'rules', 'figures'];
const counts = {};
for (const t of tables) {
  const { total } = await get(`${t}?select=id&limit=1`);
  counts[t] = total;
}
console.log('عدد الصفوف:', JSON.stringify(counts));

const runs = await get('runs?select=id,status,directive,provider_actual,duration_s,words,created_at&order=created_at.desc&limit=3');
console.log('\nآخر التشغيلات:');
for (const r of runs.rows) console.log(`- ${r.id} · ${r.status} · ${r.duration_s}s · ${r.words} كلمة · ${String(r.directive).slice(0, 60)}`);

if (runs.rows[0]) {
  const id = runs.rows[0].id;
  const steps = await get(`steps?select=step_id,agent_id,name,words,failed,output&run_id=eq.${encodeURIComponent(id)}&order=step_id`);
  console.log(`\nخطوات ${id}:`);
  for (const s of steps.rows) console.log(`- ${s.step_id} ${s.name} (${s.agent_id}) · ${s.words} كلمة${s.failed ? ' · فشلت' : ''} · ${String(s.output || '').slice(0, 70)}`);
}

const rules = await get('rules?select=agent_id,manager,problem,fix,created_at&order=created_at.desc&limit=5');
console.log('\nآخر القواعد:');
for (const r of rules.rows) console.log(`- ${r.agent_id} ← ${r.manager}: ${String(r.problem).slice(0, 80)}${r.fix ? ` — ${String(r.fix).slice(0, 60)}` : ''}`);

const figs = await get('figures?select=figure,metric,doc_date,page&order=created_at.desc&limit=6');
console.log('\nآخر الأرقام:');
for (const f of figs.rows) console.log(`- ${f.figure} — ${f.metric} — ${f.doc_date} — صفحة ${f.page}`);
