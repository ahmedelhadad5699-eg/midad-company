#!/usr/bin/env node
// بيبني بيانات اللوحة من المستودع نفسه: الوكلاء من ملفاتهم، والتشغيلات من runs/.
// مفيش بيانات مكتوبة بالإيد — كل رقم في اللوحة بيتحسب هنا.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.join(ROOT, 'dashboard', 'data');
const RUNS_OUT = path.join(OUT, 'runs');

const org = JSON.parse(fs.readFileSync(path.join(ROOT, 'company', 'org.json'), 'utf8'));
const teamById = new Map(org.teams.map((t) => [t.id, t]));

// ---------- الوكلاء: البرومبت الكامل من ملفاتهم ----------
const agents = org.agents.map((a) => {
  const raw = fs.readFileSync(path.join(ROOT, a.prompt_file), 'utf8');
  const i = raw.indexOf('## التوجيه');
  const prompt = (i >= 0 ? raw.slice(i + '## التوجيه'.length) : raw).trim();
  return { ...a, team_name: teamById.get(a.team).name_ar, hue: teamById.get(a.team).hue, prompt };
});

// ---------- التشغيلات ----------
const runsDir = path.join(ROOT, 'runs');
const runFiles = fs.existsSync(runsDir)
  ? fs.readdirSync(runsDir).filter((d) => fs.existsSync(path.join(runsDir, d, 'run.json')))
  : [];

const runs = runFiles
  .map((id) => JSON.parse(fs.readFileSync(path.join(runsDir, id, 'run.json'), 'utf8')))
  .sort((a, b) => new Date(b.finished_at) - new Date(a.finished_at));

fs.mkdirSync(RUNS_OUT, { recursive: true });
for (const r of runs) {
  fs.writeFileSync(path.join(RUNS_OUT, `${r.id}.json`), JSON.stringify(r, null, 2), 'utf8');
}

const index = runs.map((r) => ({
  id: r.id, directive: r.directive, headline: r.headline, objective: r.objective,
  audience: r.audience, date: r.finished_at, duration_s: r.duration_s,
  provider: r.provider, provider_actual: r.provider_actual, model: r.model,
  agents: r.steps.map((s) => ({ agent: s.agent, name: s.name, team: s.team, team_name: s.team_name, role: s.role, ms: s.ms })),
  stats: r.stats,
}));

// ---------- الأرقام المجمّعة ----------
const perAgent = new Map();
const perTeam = new Map();
let calls = 0, tokens = 0, words = 0, seconds = 0, sendBacks = 0, unsourced = 0, reviewed = 0, passed = 0;
const recentReviews = [];
for (const r of runs) {
  calls += r.stats.calls || 0;
  tokens += (r.stats.tokens_in || 0) + (r.stats.tokens_out || 0);
  words += r.stats.words || 0;
  seconds += r.duration_s || 0;
  sendBacks += r.stats.send_backs || 0;
  unsourced += r.stats.unsourced_notes || 0;
  for (const s of r.steps) for (const rv of s.reviews || []) {
    reviewed += 1;
    if (rv.verdict === 'pass') passed += 1;
    if (rv.verdict === 'send_back') recentReviews.push({ run: r.id, step: s.name, agent: s.agent, manager: rv.manager || '', problem: rv.problem || '', fix: rv.fix || '', attempt: rv.attempt || 1, at: r.finished_at });
  }
  for (const s of r.steps) {
    const a = perAgent.get(s.agent) || { agent: s.agent, name: s.name, role: s.role, team: s.team, team_name: s.team_name, runs: 0, ms: 0 };
    a.runs += 1; a.ms += s.ms || 0; perAgent.set(s.agent, a);
    const t = perTeam.get(s.team) || { team: s.team, team_name: s.team_name, runs: 0 };
    t.runs += 1; perTeam.set(s.team, t);
  }
}

// آخر مخرج لكل وكيل، من أحدث تشغيلة شارك فيها
const latestOutput = new Map();
for (const r of runs) for (const s of r.steps) if (!latestOutput.has(s.agent)) latestOutput.set(s.agent, { run: r.id, at: r.finished_at, output: s.output, task: s.task });

const stats = {
  generated_at: new Date().toISOString(),
  agents: agents.length,
  teams: org.teams.length,
  runs: runs.length,
  calls,
  tokens,
  words,
  seconds,
  send_backs: sendBacks,
  unsourced_notes: unsourced,
  reviews: reviewed,
  reviews_passed: passed,
  recent_reviews: recentReviews.slice(0, 12),
  all_send_backs: recentReviews.slice(0, 200),
  per_agent: [...perAgent.values()].sort((a, b) => b.runs - a.runs),
  per_team: org.teams.map((t) => perTeam.get(t.id) || { team: t.id, team_name: t.name_ar, runs: 0 }),
};

fs.writeFileSync(path.join(OUT, 'org.json'), JSON.stringify(org, null, 2), 'utf8');
fs.writeFileSync(path.join(OUT, 'agents.json'), JSON.stringify({ agents, latest: Object.fromEntries(latestOutput) }, null, 2), 'utf8');
fs.writeFileSync(path.join(OUT, 'runs', 'index.json'), JSON.stringify(index, null, 2), 'utf8');
// ---------- المهام الدورية والذاكرة ----------
const jobsFile = JSON.parse(fs.readFileSync(path.join(ROOT, 'company', 'jobs.json'), 'utf8'));
const jobs = (jobsFile.jobs || []).map((j) => {
  const last = runs.find((r) => r.job && r.job.id === j.id) || null;
  return { ...j, last: last ? { id: last.id, at: last.finished_at, objective: last.objective, duration_s: last.duration_s } : null, count: runs.filter((r) => r.job && r.job.id === j.id).length };
});
let memory = { entries: [], topics: [], tools: [] };
try { memory = JSON.parse(fs.readFileSync(path.join(ROOT, 'company', 'memory', 'ledger.json'), 'utf8')); } catch {}

fs.writeFileSync(path.join(OUT, 'jobs.json'), JSON.stringify(jobs, null, 2), 'utf8');
fs.writeFileSync(path.join(OUT, 'memory.json'), JSON.stringify(memory, null, 2), 'utf8');
fs.writeFileSync(path.join(OUT, 'stats.json'), JSON.stringify(stats, null, 2), 'utf8');

// سجل المصادر الرسمية بيتنشر مع اللوحة، عشان اللي بيقرا يشوف إيه اللي متأكد منه وإيه اللي لأ
try {
  const src = JSON.parse(fs.readFileSync(path.join(ROOT, 'company', 'sources.json'), 'utf8'));
  fs.writeFileSync(path.join(OUT, 'sources.json'), JSON.stringify(src, null, 2), 'utf8');
} catch {}

console.log(`بيانات اللوحة: ${agents.length} وكيل · ${runs.length} تشغيلة · ${calls} نداء · ${words} كلمة`);
