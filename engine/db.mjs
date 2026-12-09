// قاعدة بيانات الشركة على Supabase: الفرق والوكلاء، التشغيلات، الخطوات، القواعد، والأرقام.
// المحرك بيكتب فيها وهو شغال، وبيقرا القواعد والأرقام قبل ما يوزّع الشغل — فالتشغيلة الجديدة
// بتبدأ من اللي قبلها مش من الصفر.
//
// الوضعين:
//  • من غير SUPABASE_URL/SUPABASE_SERVICE_KEY: الشركة بتشتغل من غير قاعدة بيانات (زي الأول).
//  • SUPABASE_REQUIRED=1 (الافتراضي في GitHub Actions): غياب الإعداد أو وقوف المشروع فشل بصوت عالي.
//    المشروع المجاني بيتوقف لوحده بعد فترة سكون، وساعتها بنقول «قاعدة البيانات متوقفة» ونفشل،
//    مش بنكمّل بذاكرة فاضية كأن مفيش حاجة محفوظة.
//
// بيتكلم مع PostgREST بالـ fetch بس: مفيش أي مكتبة زيادة، فالتشغيل على Actions مجاني وسريع.

const BASE = String(process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = String(process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_KEY || '');
const TIMEOUT_MS = Number(process.env.SUPABASE_TIMEOUT_MS || 20000);

export const dbEnabled = () => Boolean(BASE && KEY);
export const dbRequired = () => process.env.SUPABASE_REQUIRED === '1';
export const dbTarget = () => (BASE ? BASE.replace(/^https?:\/\//, '') : '');

export class DbError extends Error {
  constructor(message) {
    super(message);
    this.name = 'DbError';
  }
}

async function req(path, { method = 'GET', body = null, prefer = null } = {}) {
  let res;
  try {
    res = await fetch(`${BASE}/rest/v1/${path}`, {
      method,
      headers: {
        apikey: KEY,
        Authorization: `Bearer ${KEY}`,
        'Content-Type': 'application/json',
        ...(prefer ? { Prefer: prefer } : {}),
      },
      body: body == null ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new DbError(
      `قاعدة البيانات مش راضية ترد على ${dbTarget()} (${err.name}) — المشروع المجاني بيتوقف بعد فترة سكون وبيحتاج يتفتح من لوحة Supabase`,
    );
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    const hint = res.status === 404 ? ' — الجدول مش موجود؟ نفّذ company/schema.sql' : '';
    throw new DbError(`قاعدة البيانات رجّعت ${res.status} على ${path}${hint}: ${text.slice(0, 200)}`);
  }
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const insert = (table, rows) =>
  rows.length ? req(table, { method: 'POST', body: rows, prefer: 'return=minimal' }) : null;

const upsert = (table, rows, onConflict) =>
  rows.length
    ? req(`${table}?on_conflict=${onConflict}`, {
        method: 'POST',
        body: rows,
        prefer: 'resolution=merge-duplicates,return=minimal',
      })
    : null;

const patch = (table, filter, body) => req(`${table}?${filter}`, { method: 'PATCH', body, prefer: 'return=minimal' });

const select = (query) => req(query);

// ── الكتابة ──────────────────────────────────────────────────────────────────

export async function syncRoster(org) {
  await upsert(
    'teams',
    org.teams.map((t, i) => ({
      id: t.id,
      name_ar: t.name_ar,
      mission: t.mission || null,
      manager_id: t.manager || null,
      sort_order: t.order ?? i,
      updated_at: new Date().toISOString(),
    })),
    'id',
  );
  await upsert(
    'agents',
    org.agents.map((a) => ({
      id: a.id,
      name: a.name,
      role: a.role || null,
      summary: a.summary || null,
      team_id: a.team || null,
      outputs: a.outputs || [],
      prompt_file: a.prompt_file || null,
      temperature: a.temperature ?? null,
      is_manager: !!a.manager,
      is_assembler: !!a.assembler,
      active: true,
      updated_at: new Date().toISOString(),
    })),
    'id',
  );
  return { teams: org.teams.length, agents: org.agents.length };
}

export async function startRun(run) {
  await upsert(
    'runs',
    [
      {
        id: run.id,
        directive: run.directive,
        objective: run.objective || null,
        audience: run.audience || null,
        status: 'running',
        provider_planned: run.provider_planned || null,
        started_at: run.started_at || new Date().toISOString(),
      },
    ],
    'id',
  );
}

export async function patchRun(id, body) {
  await patch('runs', `id=eq.${encodeURIComponent(id)}`, body);
}

export async function saveSteps(runId, steps) {
  const rows = steps.map((s) => ({
    run_id: runId,
    step_id: s.id,
    agent_id: s.agent,
    name: s.name,
    team_id: s.team,
    role: s.role || null,
    task: s.task || null,
    output: (s.output || '').slice(0, 24000) || null,
    words: s.output ? s.output.split(/\s+/).length : 0,
    ms: s.ms || 0,
    attempts: s.attempts || 1,
    failed: !!s.failed,
    error: s.error || null,
    unsourced: s.unsourced || 0,
    provider: s.provider || null,
    model: s.model || null,
  }));
  await upsert('steps', rows, 'run_id,step_id');
  return rows.length;
}

export async function saveRules(runId, rules) {
  const rows = rules.map((r) => ({
    run_id: runId,
    agent_id: r.agent,
    manager: r.manager || null,
    problem: r.problem,
    fix: r.fix || null,
    active: true,
  }));
  await insert('rules', rows);
  return rows.length;
}

export async function saveFigures(runId, docs) {
  const rows = [];
  for (const d of docs || []) {
    for (const f of d.figures || []) {
      rows.push({
        run_id: runId,
        metric: d.name_ar || d.id,
        figure: String(f.raw || f.value),
        doc_name: d.name_ar || d.id,
        doc_date: d.date || null,
        doc_url: d.url || null,
        locator: d.locator || 'صفحة',
        page: String(f.page ?? ''),
        quote: (f.quote || '').slice(0, 400) || null,
      });
    }
  }
  // نفس الرقم ممكن يتكرر في نفس الصفحة مرتين؛ الصف المكرر في نفس الأمر بيرجّع خطأ 21000
  // من Postgres (ON CONFLICT DO UPDATE cannot affect row a second time)، فبنتخلص من التكرار قبل الإرسال.
  const seen = new Set();
  const unique = rows.filter((r) => {
    const key = `${r.figure}|${r.metric}|${r.doc_date}|${r.page}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  await upsert('figures', unique, 'figure,metric,doc_date,page');
  return unique.length;
}

// ── القراءة قبل التوزيع ──────────────────────────────────────────────────────

export async function loadContext({ rules = 40, figures = 40, steps = 12 } = {}) {
  const [r, f, s] = await Promise.all([
    select(`rules?select=agent_id,manager,problem,fix,created_at&active=eq.true&order=created_at.desc&limit=${rules}`),
    select(`figures?select=figure,metric,doc_name,doc_date,page,locator,created_at&order=created_at.desc&limit=${figures}`),
    select(`steps?select=run_id,agent_id,name,task,output,created_at&failed=eq.false&order=id.desc&limit=${steps}`),
  ]);
  return { rules: r || [], figures: f || [], steps: s || [] };
}

const clip = (s, n) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

export function rulesBlock(ctx, agentId = null) {
  const list = (ctx.rules || []).filter((r) => !agentId || r.agent_id === agentId);
  if (!list.length) return '';
  const shown = list.slice(0, agentId ? 5 : 8);
  return `قواعد محفوظة في قاعدة الشركة من إرجاعات المديرين قبل كده (متكررهاش):
${shown.map((r) => `- ${r.agent_id}: ${clip(r.problem, 160)}${r.fix ? ` — المطلوب: ${clip(r.fix, 160)}` : ''}`).join('\n')}`;
}

export function figuresBlock(ctx) {
  const list = ctx.figures || [];
  if (!list.length) return '';
  const lines = list.slice(0, 20).map((f) => `- ${f.figure} — ${f.metric} — ${f.doc_date || 'تاريخ غير مسجّل'} — ${f.locator || 'صفحة'} ${f.page}`);
  return `أرقام معتمدة محفوظة من تشغيلات سابقة (استخدمها بمصدرها وصفحتها زي ما هي، وممنوع تعيد اشتقاقها أو تغيّر رقمها):
${lines.join('\n')}`;
}

export function priorStepsBlock(ctx) {
  const list = ctx.steps || [];
  if (!list.length) return '';
  return `آخر شغل محفوظ لكل دور (من التشغيلات اللي قبل كده):
${list.map((s) => `- ${s.name || s.agent_id} (${s.run_id}): ${clip(s.output, 240)}`).join('\n')}`;
}

export function contextSummary(ctx) {
  return { rules: (ctx.rules || []).length, figures: (ctx.figures || []).length, steps: (ctx.steps || []).length };
}
