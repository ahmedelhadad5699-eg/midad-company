// ذاكرة الشركة: كل تشغيلة بتسيب أثر — قرار، بند مفتوح، أداة، درس.
// المحرك بيقراها قبل ما يوزّع الشغل، فالتشغيلة الجديدة بتبدأ من اللي قبلها مش من الصفر.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const FILE = path.join(ROOT, 'company', 'memory', 'ledger.json');

export function loadMemory() {
  try {
    const data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return { entries: Array.isArray(data.entries) ? data.entries : [], topics: data.topics || [], tools: data.tools || [] };
  } catch {
    return { entries: [], topics: [], tools: [] };
  }
}

function firstBullet(md, heading) {
  const block = String(md || '').split('\n');
  const at = block.findIndex((l) => l.trim().startsWith('##') && l.includes(heading));
  if (at < 0) return '';
  for (let i = at + 1; i < Math.min(at + 8, block.length); i++) {
    const t = block[i].trim();
    if (t.startsWith('-') || /^\d+[.)]/.test(t)) return t.replace(/^[-\d.)\s]+/, '').replace(/\*\*/g, '').trim();
    if (t.startsWith('##')) break;
  }
  return '';
}

export function memoryDigest(mem, limit = 6) {
  if (!mem.entries.length) return 'مفيش ذاكرة سابقة: دي أول تشغيلة للشركة.';
  const lines = mem.entries.slice(0, limit).map((e) => {
    const when = (e.at || '').slice(0, 10);
    const decisions = (e.decisions || []).slice(0, 2).map((d) => `«${d}»`).join(' + ');
    const open = (e.open || []).slice(0, 2).join(' · ');
    return `- ${when} · ${e.job ? `مهمة ${e.job}` : 'توجيه'} · ${e.objective}\n  القرار: ${decisions || '—'}\n  مفتوح: ${open || 'مفيش'}`;
  });
  const topics = mem.topics.length ? `\n\nالمواضيع اللي اتغطت قبل كده (ممنوع تتكرر بنفس الزاوية): ${mem.topics.slice(0, 14).join(' · ')}` : '';
  const tools = mem.tools.length ? `\n\nأدوات اتشافت قبل كده في بحث جيت هاب: ${mem.tools.slice(0, 10).join(' · ')}` : '';
  return `ذاكرة الشركة (آخر ${Math.min(limit, mem.entries.length)} تشغيلات):\n${lines.join('\n')}${topics}${tools}`;
}

export function saveRun(run) {
  const mem = loadMemory();
  const decisions = [firstBullet(run.final.output, 'القرار'), firstBullet(run.final.output, 'اللي هيتعمل')].filter(Boolean);
  const open = [firstBullet(run.final.output, 'اللي مستني'), firstBullet(run.final.output, 'الخطوة الجاية')].filter(Boolean);
  const entry = {
    at: run.finished_at,
    run: run.id,
    job: run.job || null,
    directive: run.directive,
    objective: run.objective,
    agents: run.steps.map((s) => s.name),
    teams: [...new Set(run.steps.map((s) => s.team_name))],
    decisions,
    open,
    tools: (run.tool_search?.repos || []).slice(0, 5).map((r) => r.full_name),
    headline: run.headline,
  };
  mem.entries.unshift(entry);
  mem.entries = mem.entries.slice(0, 60);

  const topic = String(run.objective || '').slice(0, 60);
  if (topic && !mem.topics.includes(topic)) mem.topics.unshift(topic);
  mem.topics = mem.topics.slice(0, 40);

  for (const t of entry.tools) if (!mem.tools.includes(t)) mem.tools.unshift(t);
  mem.tools = mem.tools.slice(0, 30);

  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify({ updated_at: new Date().toISOString(), ...mem }, null, 2), 'utf8');
  return entry;
}
