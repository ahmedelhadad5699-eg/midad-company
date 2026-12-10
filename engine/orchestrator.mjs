#!/usr/bin/env node
// محرك شركة مِداد: توجيه واحد → خطة توزيع → تنفيذ الوكلاء بالترتيب والاعتماديات → نتيجة مجمّعة واحدة.
import fs from 'node:fs';
import path from 'node:path';
import { callModel, providerInfo } from './providers.mjs';
import { scoutTools, toolBlock } from './toolscout.mjs';
import { loadMemory, memoryDigest, saveRun } from './memory.mjs';
import {
  dbEnabled,
  dbRequired,
  dbTarget,
  syncRoster,
  startRun,
  patchRun,
  saveSteps,
  saveRules,
  saveFigures,
  loadContext,
  rulesBlock,
  figuresBlock,
  priorStepsBlock,
  contextSummary,
} from './db.mjs';
import { fetchHeadlines, feedBlock, fetchOfficial, officialBlock } from './feeds.mjs';
import { readDocuments, documentsBlock } from './docs.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const RUNS = path.join(ROOT, 'runs');

const args = process.argv.slice(2);
const flag = (name, def = null) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : def;
};
const has = (name) => args.includes(`--${name}`);

let directive = flag('directive') || process.env.DIRECTIVE || '';
let maxSteps = Number(flag('max-steps', '5'));
const quiet = has('quiet');
const jobId = flag('job') || process.env.JOB || '';
let job = null;

if (jobId) {
  const jobsFile = JSON.parse(fs.readFileSync(path.join(ROOT, 'company', 'jobs.json'), 'utf8'));
  job = (jobsFile.jobs || []).find((j) => j.id === jobId);
  if (!job) {
    console.error(`مفيش مهمة بالمعرّف: ${jobId}`);
    process.exit(2);
  }
  directive = job.directive;
  maxSteps = Number(job.max_steps || maxSteps);
}

if (!directive.trim()) {
  console.error('محتاج توجيه: --directive "..." أو متغير DIRECTIVE');
  process.exit(2);
}

const org = JSON.parse(fs.readFileSync(path.join(ROOT, 'company', 'org.json'), 'utf8'));
// سجل المصادر الرسمية: فرق الرصد والبحث والتخطيط بتتحقق منه بدل ما تخمّن من العناوين.
const SOURCES = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'company', 'sources.json'), 'utf8'));
  } catch {
    return { sources: [], not_verified: [] };
  }
})();
const SOURCE_TEAMS = new Set(['research', 'monitor', 'content', 'finance', 'growth']);

// وضع البريف الواقعي: التوجيه اللي بيخص قناة محتوى لجمهور حقيقي (سكريبت/مرتب/أسعار/التموين)
// مالوش عالم خيالي ولا شخصيات مخترعة. القالب بتاع الاستوديو كان بيسرّب عالم منى لقناة واقعية.
const REAL_BRIEF = /سكريبت|قناة|شورت|ريلز|مرتب|راتب|أسعار|سعر|الموظف|الموظفين|التموين|كيلو|الغلاء|معيشة/.test(directive);

// قاعدة الأرقام: رقم نسبة أو فلوس في جملة من غير قوس مصدر = الجملة بتتشال.
// الشرح المصدر جنب رقم بيتقال بصوت عالي مش تحذير، فمفيش «مصدر غير متاح» في سكريبت.
const CITE_BRACKET = /\[[^\]]{4,}\]|صفحة\s*[٠-٩\d]+|page\s*\d+/i;
const NUM_MONEY_OR_PCT = /(\d+(?:[.,]\d+)?\s*[%٪])|(\d+(?:[.,]\d+)?\s*(?:جنيه|ج\.م|مليار|مليون|ألف))|([٠-٩]+(?:[.,][٠-٩]+)?\s*[%٪])|([٠-٩]+\s*(?:جنيه|مليار|مليون|ألف))/;

// الجملة اللي مافيهاش غير قوس مصدر من غير أي ادعاء قبله = يتيم. القوس اليتيم أخطر من الرقم
// بلا مصدر، لأن التسليم بيبان مستشهد بيه وهو فاضي. الاتنين بيتشالوا مع بعض.
const CITE_ONLY = /^[\s\p{P}\p{S}]*\[[^\]]{3,}\][\s\p{P}\p{S}]*$/u;
const SENT_LABEL = /^(التعليق الصوتي|النص على الشاشة|اللقطة|المشهد)\s*[:：]\s*/u;

// قوس مصدر على جملة مفيهاش رقم وشكلها اسم بند بس = قوس يتيم: بيوعد برقم ومفيش رقم.
function isOrphanCite(sent) {
  if (!CITE_BRACKET.test(sent)) return false;
  if (NUM_MONEY_OR_PCT.test(sent)) return false;
  if (CITE_ONLY.test(sent)) return true;
  const bare = sent.replace(SENT_LABEL, '').replace(CITE_BRACKET, '').replace(/[\s\p{P}\p{S}]+/gu, ' ').trim();
  const words = bare ? bare.split(' ').filter(Boolean) : [];
  return words.length <= 6;
}

function stripUncitedSentences(text) {
  const parts = String(text || '').split(/(?<=[.!؟\n])\s+/);
  const kept = [];
  const dropped = [];
  const orphans = [];
  for (const raw of parts) {
    const sent = raw.trim();
    if (!sent) continue;
    if (isOrphanCite(sent)) { orphans.push(sent.slice(0, 160)); continue; }
    const hasNum = NUM_MONEY_OR_PCT.test(sent);
    if (!hasNum || CITE_BRACKET.test(sent)) { kept.push(raw); continue; }
    dropped.push(sent.slice(0, 160));
  }
  const out = kept.join(' ').replace(/[ \t]+\n/g, '\n').trim();
  const keptSentences = kept.filter((k) => k.trim().length > 0).length;
  return { text: out, dropped, orphans, keptSentences };
}


function sourcesBlock(team) {
  if (!SOURCE_TEAMS.has(team) || !SOURCES.sources.length) return '';
  const list = SOURCES.sources
    .map((s) => `- ${s.name_ar} — ${s.url}\n  بينشر: ${s.publishes}\n  بيتستخدم في: ${s.use_for.join('، ')}`)
    .join('\n');
  const bad = (SOURCES.not_verified || []).map((s) => `- ${s.name_ar} (${s.url}): ${s.why}`).join('\n');
  return `سجل المصادر الرسمية اللي لازم تتحقق منه (اتفتح واتأكد يوم ${SOURCES.updated}):
${list}
${bad ? `\nمواقع مش متأكدة — ممنوع الاستشهاد بيها:\n${bad}\n` : ''}
القاعدة: أي رقم في مخرجك لازم يكون من السجل ده أو من عنوان حقيقي وصلك، ومعاه اسم الجهة والتاريخ. الرقم اللي مش لاقي له مصدر مكتوب بيتشال من المخرج والجملة بتتكتب من غيره — ممنوع تكتب «مصدر غير متاح» جوه سكريبت أو على الشاشة، وممنوع رقم تقريبي.`;
}
const agentById = new Map(org.agents.map((a) => [a.id, a]));
const teamById = new Map(org.teams.map((t) => [t.id, t]));

const memory = loadMemory();
const memoryBlock = memoryDigest(memory);

// قاعدة بيانات الشركة: القواعد والأرقام المحفوظة بتتقرا قبل التوزيع، فالخطة بتبني على اللي قبلها.
// لو القاعدة مطلوبة (SUPABASE_REQUIRED=1) ومش راضية ترد، التشغيلة بتفشل هنا قبل ما تتصرف
// ولا توكن — مش بتكمّل بذاكرة فاضية كأن مفيش حاجة محفوظة.
const db = {
  enabled: dbEnabled(),
  required: dbRequired(),
  target: dbTarget(),
  reads: { rules: 0, figures: 0, steps: 0 },
  writes: { teams: 0, agents: 0, runs: 0, steps: 0, rules: 0, figures: 0 },
  errors: [],
};
let dbCtx = { rules: [], figures: [], steps: [] };
if (db.required && !db.enabled) {
  console.error('✗ قاعدة البيانات مطلوبة (SUPABASE_REQUIRED=1) ومفيش SUPABASE_URL أو SUPABASE_SERVICE_KEY — التشغيلة مش هتشتغل من غير ذاكرة');
  process.exit(3);
}
if (db.enabled) {
  try {
    dbCtx = await loadContext();
    db.reads = contextSummary(dbCtx);
    log(`  ⇢ قاعدة البيانات ${db.target}: قريت ${db.reads.rules} قاعدة و${db.reads.figures} رقم و${db.reads.steps} مخرج محفوظ`);
  } catch (err) {
    console.error(`✗ ${err.message}`);
    process.exit(3);
  }
}
const dbRulesBlock = rulesBlock(dbCtx);
const dbFiguresBlock = figuresBlock(dbCtx);
const dbPriorBlock = priorStepsBlock(dbCtx);
const dbContextBlock = [dbRulesBlock, dbFiguresBlock, dbPriorBlock].filter(Boolean).join('\n\n');

// دروس كل وكيل: كل إرجاع من مديره بيتحول لسطر بيتقرا في المرات الجاية. الشركة بتتعلم من
// إرجاعاتها بدل ما تكرر نفس الغلطة، والسجل محفوظ في المستودع مع التشغيلات.
const LESSONS_PATH = path.join(ROOT, 'company', 'memory', 'lessons.json');
let LESSONS = {};
try { LESSONS = JSON.parse(fs.readFileSync(LESSONS_PATH, 'utf8')); } catch { LESSONS = {}; }

function lessonsBlock(agentId) {
  const list = (LESSONS[agentId] || []).slice(0, 3);
  if (!list.length) return '';
  return `دروس من إرجاعات مديرك قبل كده — متكررهاش:\n${list
    .map((l, i) => `${i + 1}. ${l.problem}${l.fix ? ` — المطلوب: ${l.fix}` : ''}`)
    .join('\n')}`;
}

function promptFor(agentId) {
  const agent = agentById.get(agentId);
  const raw = fs.readFileSync(path.join(ROOT, agent.prompt_file), 'utf8');
  const i = raw.indexOf('## التوجيه');
  return i >= 0 ? raw.slice(i + '## التوجيه'.length).trim() : raw;
}

function roster() {
  return org.teams
    .map((t) => {
      const list = org.agents
        .filter((a) => a.team === t.id && !a.assembler && !a.manager)
        .map((a) => `- ${a.id} | ${a.name} | ${a.role} | بيطلع: ${a.outputs.join(' + ')}`)
        .join('\n');
      return `فريق ${t.name_ar} (${t.id}):\n${list}`;
    })
    .join('\n\n');
}

const PLAN_SYSTEM = `إنت محرك توجيه ${org.company.name_ar}. بتاخد توجيه واحد من صاحب الشركة وتقرر مين اللي هيشتغل عليه، بترتيب إيه، ومين بيعتمد على مين.
بتفكر كمدير تنفيذي: أقل عدد من الوكلاء يوصل لنتيجة تستاهل، ومفيش وكيل بيشتغل لمجرد إنه موجود.
بترد بـ JSON صحيح بس، من غير أي كلام قبله أو بعده، ومن غير أسوار كود.`;

function planPrompt() {
  return `الفريق المتاح عندك (المعرّف | الاسم | الدور | المخرج):

${roster()}

قواعد التوزيع:
- من ٥ لـ ${maxSteps} خطوات. ممنوع نفس الوكيل مرتين. لازم ياسين (الأرقام من المستندات الرسمية) ومنى (العالم والشخصيات والإنتاجات) في كل خطة.
- لو التوجيه بيطلب عالم + شخصيات + إنتاجات + خطة، متحطهمش كلهم على منى في خطوة واحدة: منى تكتب العالم وجدول الشخصيات، واللي بعدها ياخد الإنتاجات أو الخطة.
- لازم فرقتين مختلفتين على الأقل.
- خطوة واحدة بس هي اللي بتحدد الفكرة أو العالم أو الزاوية (s1)، وكل الخطوات التانية بتبني على مخرجها. ممنوع أي خطوة تبتكر عالم أو فكرة بديلة من عندها.
- ممنوع خطوة وظيفتها تنسيق أو نقل شغل حد تاني أو «تجميع تكليفات»: كل خطوة بتسلّم مخرج نهائي ينشر أو ينفّذ.
- كل خطوة ليها مخرج بيفيد خطوة بعدها أو التسليم النهائي؛ لو مفيش فايدة، متحطهاش.
- حجم الخطوة: مخرج واحد يقدر الوكيل يكتبه كامل في رد واحد (أقصى ٤٠٠ كلمة). ممنوع خطوة عليها أكتر من مخرج كبير: عالم + شخصيات + خطة محتوى في خطوة واحدة = مقطوع ومرفوض. قسّمها. لو التوجيه عايز ٥ حاجات، متطلبش من وكيل واحد يكتبهم كلهم: خلّي الخطوة الأولى هيكل أو جدول مختصر للخمسة، واللي بعدها يوسّع واحد أو اتنين. الخطوة اللي مخرجها أطول من كده بتوصل مقطوعة والمدير بيرجّعها.
- ابدأ بخطوة بتحدد الاتجاه أو تجيب المعلومة، وبعدها التنفيذ، وبعدها المراجعة أو التوزيع.
- depends_on فيها معرّفات خطوات سابقة بس (s1, s2, ...). خليها فاضية لو الخطوة مش محتاجة حد.
- team في كل خطوة لازم يطابق فريق الوكيل.
- لو التوجيه محتاج أداة أو مستودع أو حل جاهز من جيت هاب، لازم تدخل وكيل من فريق أدوات (tools) في الخطة، وتحط في tool_query كلمات بحث إنجليزي قصيرة (٢-٤ كلمات) للمستودعات. لو مش محتاج، سيب tool_query فاضية.

${memoryBlock}
${dbContextBlock ? `\n${dbContextBlock}\n` : ''}
التوجيه من صاحب الشركة:
"""
${directive}
"""

قواعد الذاكرة: لو موضوع اتغطى قبل كده، الزاوية الجديدة لازم تختلف عنه. ولو فيه بند مفتوح من تشغيلة سابقة، ابدأ بيه لو يخدم التوجيه.
${REAL_BRIEF ? `
مهم: التوجيه ده بريف واقعي (قناة محتوى عن ناس حقيقيين وأسعار حقيقية). منى في الحالة دي مالهاش عالم خيالي ولا شخصيات مخترعة: مهمتها بريف واقعي — الجمهور، ٣ بنود حقيقية بتاكل المرتب بأرقام موثقة، ترتيب مشاهد. متطلبش منها شخصيات ولا «قانون عالم» ولا إنتاجات، ومتطلبش من حد يبني على عالم مخترع.` : ''}

رد بالشكل ده بالظبط:
{"objective":"هدف المهمة في سطر","audience":"الجمهور أو الجهة اللي التسليم ليها في سطر","tool_query":"كلمات بحث إنجليزي لمستودعات جيت هاب أو \"\"","steps":[{"id":"s1","agent":"<معرّف الوكيل>","task":"المهمة المطلوبة منه في سطرين بالكتير","why":"ليه الخطوة دي موجودة في سطر","depends_on":[]}]}`;
}

function parseJson(text) {
  const clean = String(text || '').replace(/```json/gi, '').replace(/```/g, '').trim();
  const start = clean.indexOf('{');
  const end = clean.lastIndexOf('}');
  const candidates = [];
  if (start >= 0 && end > start) {
    const slice = clean.slice(start, end + 1);
    candidates.push(slice, slice.replace(/,\s*([}\]])/g, '$1'));
  }
  candidates.push(clean);
  for (const c of candidates) {
    try {
      const v = JSON.parse(c);
      if (v && typeof v === 'object') return v;
    } catch {}
  }
  throw new Error('مفيش JSON صالح في رد الموزّع');
}

// موديلات الاستدلال بترد أحياناً شرح قبل الـ JSON أو بعده؛ محاولة إصلاح واحدة بس، مش حلقة.
async function planJsonOrRepair(res, provider, model) {
  try {
    return parseJson(res.text);
  } catch (err) {
    log(`  … رد الموزّع مش JSON (${String(res.text).replace(/\s+/g, ' ').slice(0, 140)}) — إصلاح واحد`);
    const fix = await callModel({
      system: 'حوّل الرد ده لـ JSON صحيح بس، بنفس المفاتيح والقيم، من غير أي كلام قبله أو بعده ومن غير أسوار كود.',
      user: String(res.text).slice(0, 4000),
      temperature: 0,
      maxTokens: 2000,
      provider,
      model,
    });
    servedBy.add(fix.provider || provider);
    modelsUsed.add(fix.model || model);
    return parseJson(fix.text);
  }
}

const agentByName = new Map(org.agents.map((a) => [a.name.trim(), a]));

function validatePlan(plan) {
  const steps = [];
  const seen = new Set();
  for (const raw of plan.steps || []) {
    const key = String(raw.agent || '').trim();
    const agent = agentById.get(key) || agentByName.get(key) || agentByName.get(key.replace(/\s+/g, ' '));
    // وكيل مخرجوش من الفريق الجديد (أو وكيل التجميع) مش بيتحوّل لخطوة.
    if (!agent || seen.has(agent.id) || !teamById.get(agent.team) || agent.assembler) continue;
    seen.add(agent.id);
    steps.push({
      id: `s${steps.length + 1}`,
      agent: agent.id,
      name: agent.name,
      team: agent.team,
      team_name: teamById.get(agent.team).name_ar,
      role: agent.role,
      task: String(raw.task || '').trim(),
      why: String(raw.why || '').trim(),
      depends_on: Array.isArray(raw.depends_on) ? raw.depends_on.filter((d) => typeof d === 'string') : [],
      output: '',
      usage: { in: 0, out: 0 },
      ms: 0,
    });
    if (steps.length >= maxSteps) break;
  }
  // أرضية الخطة: ٥ خطوات على الأقل، ولازم فيها الدور اللي بيكتب العالم والشخصيات والإنتاجات (منى)
  // والدور اللي بيقرا الأرقام من المستندات الرسمية (ياسين). خطة من غيرهم بتسلّم ناقص ومرفوضة.
  if (steps.length < 5) throw new Error('الخطة فيها أقل من ٥ خطوات — الشركة بتسلّم ناقص');
  const planned = new Set(steps.map((s) => s.agent));
  if (!planned.has('mona')) throw new Error('الخطة مفيهاش منى (العالم والشخصيات والإنتاجات) — الشركة بتسلّم ناقص');
  if (!planned.has('yassin')) throw new Error('الخطة مفيهاش ياسين (الأرقام من المستندات الرسمية) — مفيش اقتباسات');

  // عالم واحد لكل تشغيلة: أول خطوة هي المرجع، وكل خطوة تانية بتعتمد عليها.
  // قبل كده خطوتين محتوى كانوا بيشتغلوا مع بعض فطلعوا عالمين مختلفين من نفس الأمر.
  const anchor = steps[0];
  for (const s of steps) {
    if (s === anchor) continue;
    if (!s.depends_on.includes(anchor.id)) s.depends_on.push(anchor.id);
  }
  // تنظيم: الخطوات اللي بتعتمد على خطوة متأخرة بتترتب بعدها
  const ids = new Set(steps.map((s) => s.id));
  for (const s of steps) s.depends_on = s.depends_on.filter((d) => ids.has(d) && d !== s.id);
  const ordered = [];
  const placed = new Set();
  while (ordered.length < steps.length) {
    const before = ordered.length;
    for (const s of steps) {
      if (placed.has(s.id)) continue;
      if (s.depends_on.every((d) => placed.has(d))) {
        ordered.push(s);
        placed.add(s.id);
      }
    }
    if (ordered.length === before) {
      for (const s of steps) if (!placed.has(s.id)) { ordered.push(s); placed.add(s.id); }
    }
  }
  return ordered;
}

const clip = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);

function stepPrompt(step, steps) {
  const deps = step.depends_on.map((d) => steps.find((s) => s.id === d)).filter(Boolean);
  const done = steps.filter((s) => s.output && !step.depends_on.includes(s.id));
  const depsBlock = deps.length
    ? deps.map((d) => `### ${d.name} — ${d.role}\n${clip(d.output, 1400)}`).join('\n\n')
    : 'مفيش — إنت أول واحد بيشتغل على المهمة دي.';
  // شكل المخرج: منى بتكتب العالم والشخصيات والإنتاجات، فمخرجها لازم يبقى منظّم مش سرد.
  // من غير الشكل ده المخرج بيتلخّص في ٣ سطور ومفيش شخصيات ولا إنتاجات قابلة للتنفيذ.
  const cap = step.agent === 'mona' ? 700 : step.agent === 'karim' && REAL_BRIEF ? 650 : 350;
  const shape = step.agent === 'mona'
    ? (REAL_BRIEF
      ? `

شكل المخرج (إلزامي — بريف واقعي مش عالم خيالي):
- الجمهور في سطرين: مين هو، وبيشتري إيه، وبيشتكي من إيه.
- ٣ بنود حقيقية بتاكل المرتب، كل بند في سطر: اسم البند + الرقم بتاعه من بلوك المستندات بس مع [الجهة — البيان والتاريخ — الصفحة]، ولو مفيش رقم موثّق للبند اكتب اسمه من غير رقم.
- ترتيب المشاهد: ٤ مشاهد بالثانية، كل مشهد في سطر.
ممنوع شخصيات مخترعة، وممنوع عالم خيالي، وممنوع «قانون العالم». القناة دي عن ناس حقيقية وأسعار حقيقية، واللي بيتقال فيها لازم يكون حقيقي.`
      : `

شكل المخرج (إلزامي):
- العالم في فقرة واحدة مركزة، وبعده قانون العالم في سطر.
- الشخصيات في جدول Markdown، كل صف بالشكل ده بالظبط: | **الاسم** | الدافع | الصراع | الشكل | — ٥ صفوف على الأقل.
- الإنتاجات بترقيم صريح: «إنتاج ١»، «إنتاج ٢»، «إنتاج ٣»، وكل واحد معاه الأداة المجانية اللي بيتنفذ بيها على الموبايل.`)
    : step.agent === 'karim' && REAL_BRIEF
      ? `

شكل المخرج (إلزامي — سكريبت كامل بيتصور من غير أي بحث زيادة):
- هوك في سطرين، أول ثانيتين.
- ٨ مشاهد بالظبط، من الثانية ٠ لحد ٦٠، بالشكل ده: «المشهد N [الثانية X–Y] — اللقطة بالموبايل — النص على الشاشة — التعليق الصوتي».
- التعليق الصوتي جُمل كاملة بتتقال بصوت عالي، مش وصف لقطة ومش «لقطة قريبة لإيد». الوصف بيتكتب في خانة اللقطة بس.
- كل رقم في التعليق أو على الشاشة معاه قوس مصدره: [الجهة — البيان والتاريخ — الصفحة/الفقرة].
- الرقم والقوس في نفس الجملة: ممنوع جملة فيها رقم من غير قوس، وممنوع قوس لوحده من غير رقم قبله. الشكل الإلزامي لجملة الرقم: «كيلو الفول ٥٨٫٢٩ جنيه [الجهاز المركزي للتعبئة العامة والإحصاء — نشرة ٧١ عدد ١٠ — ٢٠٢٦-١١-١٥ — صفحة ٦]».
- ٣ مشاهد على الأقل فيهم سعر أو نسبة موثقة بالشكل ده من بلوك المستندات.
- قفلة في آخر مشهد: جملة واحدة يقول فيها المشاهد يعمل إيه دلوقتي.
ممنوع تقف في نص المشاهد: السكريبت لازم يوصل للثانية ٦٠.`
      : step.agent === 'yassin'
      ? `

شكل المخرج (إلزامي): ٤ أرقام على الأقل، كل رقم في سطر مستقل بالشكل ده بالظبط: «الرقم — اسم البيان — تاريخ البيان — صفحة N». الرقم اللي مش لاقي له صفحة في البلوك يتشال، وأقل من أربعة أرقام مرفوض.`
      : '';
  const digest = done.length
    ? done.map((d) => `- ${d.name} (${d.role}): ${clip(d.output.split('\n').filter(Boolean)[0] || '', 160)}`).join('\n')
    : 'مفيش شغل تاني اتسلّم لسه.';
  return `التوجيه من صاحب الشركة:
"""
${directive}
"""

هدف المهمة: ${state.plan.objective}
الجمهور: ${state.plan.audience}

${memoryBlock}
${dbContextBlock ? `\n${dbContextBlock}\n` : ''}
${sourcesBlock(step.team)}
${lessonsBlock(step.agent)}

مهمتك إنت بالتحديد: ${step.task}
سبب وجود الخطوة: ${step.why}

${step.tool_data ? toolBlock(step.tool_data) + '\n\n' : ''}${step.feed_data ? feedBlock(step.feed_data) + '\n\n' : ''}${step.official_data ? officialBlock(step.official_data) + '\n\n' : ''}${step.doc_block ? step.doc_block + '\n\n' : ''}اللي وصلك من زمايلك:
${depsBlock}

لمحة عن باقي الشغل اللي اتعمل:
${digest}

سلّم مخرجك النهائي بس، بالشكل اللي في تعليماتك، بالعربي المصري. مفيش مقدمات ومفيش اعتذار ومفيش كلام عن نفسك.
قاعدة الأرقام: الرقم ما يدخلش مخرجك غير لو هو من بلوك المستندات الرسمية اللي وصلك، ومكتوب بعده [الجهة — اسم البيان والتاريخ — الصفحة/الفقرة]. الرقم اللي مالوش مصدر بيتشال والجملة بتتكتب من غيره — ممنوع تكتب «مصدر غير متاح» في مخرجك، وممنوع رقم تقريبي أو من معرفتك العامة.
كل نسبة مئوية تتكتب بالفترة اللي المصدر بيقولها بالظبط: «شهري عن الشهر اللي قبله» أو «سنوي عن نفس الشهر من السنة اللي فاتت». ممنوع تحويل نسبة من فترة لفترة، وممنوع «أعلى» أو «أكبر» من غير ما تقول أعلى في إيه وبين مين.
لو لقيت رقمين مختلفين لنفس الحاجة في شغل اللي قبلك، اختار واحد بس اللي مصدره أوضح واكتب مصدره، وسيب التاني خالص.
خلي المخرج مركز: أقصى ${cap} كلمة، ولو عايز تسرد ٥ حاجات اختصر كل واحدة في سطرين.${shape}`;
}

const FINAL_SYSTEM = `إنت سالم، مدير المنتج والتقنية في ${org.company.name_ar}. بتجمّع شغل الفريق كله وبتسلّم لصاحب الشركة نتيجة واحدة يقدر يتصرف بيها، مش ملخص لكلام.
بترد بالعربي المصري، جمل قصيرة، وكل رقم جاي من شغل الفريق ومصدره مكتوب جنبه. الرقم اللي مالوش مصدر مكتوب بيتشال والجملة بتتكتب من غيره — ممنوع تكتب «مصدر غير متاح» جوه سكريبت أو على الشاشة. كل نسبة بتتكتب بالفترة اللي المصدر بيقولها (شهري/سنوي)، وممنوع «أعلى» من غير تحديد أعلى في إيه. لو الفريق جاب رقمين مختلفين لنفس الحاجة، اختار واحد بس واكتب مصدره واقفل الموضوع.`;

function finalPrompt(steps) {
  return `التوجيه من صاحب الشركة:
"""
${directive}
"""

هدف المهمة: ${state.plan.objective}

${memoryBlock}

شغل الفريق بالترتيب:

${steps.map((s) => `## ${s.name} — ${s.role} (فريق ${s.team_name})\n${s.failed ? `[مخرج ناقص: ${s.error}]` : clip(s.output, 2400)}${s.unsourced ? `\n[${s.unsourced} بند مصدره مش متاح — لازم يظهر في التسليم كتحذير]` : ''}`).join('\n\n')}

سلّم النتيجة النهائية في ماركداون بالعربي المصري، بالعناوين دي بالظبط وبالترتيب:
## القرار
(٣ لـ ٥ نقط: إيه اللي اتقرر فعلاً)
## اللي هيتعمل النهاردة
(قائمة مرقّمة، كل بند فيه المسؤول)
## الأرقام
(اللي عنده رقم من الفريق، أو «مفيش رقم مؤكد»)
## الخطر الأول
(سطرين بالكتير)
## الخطوة الجاية
(سطر واحد)

قواعد التسليم: أقصى ٧٠٠ كلمة، كل قسم يخلص بجملة كاملة، والرد ينتهي بآخر سطر من الهيكل. الرد المقطوع مرفوض وما بيتسلّمدش.`;
}

// لو الموزّع فشل مرتين: خطة ثابتة من أربع خطوات على فرق مختلفة، وبتتسجّل في التشغيلة
// إنها احتياطية — الشركة ما بتقفش، ومحدش بيدّعي إن الموديل وزّع.
function fallbackPlan() {
  const want = ['yassin', 'mona', 'karim', 'adham', 'fatma'];
  const picked = want.map((id) => agentById.get(id)).filter(Boolean);
  return {
    objective: directive.slice(0, 120),
    audience: 'صاحب الشركة',
    tool_query: '',
    steps: picked.map((a, i) => ({
      id: `s${i + 1}`,
      agent: a.id,
      task: {
        yassin: 'اقرأ بلوك المستندات الرسمية اللي وصلك وهات ٣ أرقام على الأقل تخدم التوجيه، وكل رقم معاه اسم البيان والتاريخ و«صفحة N» زي ما هو في البلوك بالظبط. الرقم اللي مش في البلوك ممنوع.',
        mona: REAL_BRIEF
          ? 'اكتب بريف واقعي للقناة: الجمهور في سطرين، ٣ بنود حقيقية بتاكل المرتب بأرقام من بلوك المستندات بس، وترتيب ٤ مشاهد. ممنوع شخصيات مخترعة أو عالم خيالي.'
          : 'اكتب عالم أصلي + قانون العالم + جدول ٥ شخصيات أصلية + ٣ إنتاجات مرقّمة «إنتاج ١/٢/٣» بالأدوات المجانية.',
        karim: REAL_BRIEF
          ? 'اكتب سكريبت واحد للقناة (٦٠-٩٠ ثانية) على بريف منى: ناس حقيقية وأرقام من بلوك المستندات بس مع مصدرها، والجملة اللي مالهاش رقم موثق تتكتب من غيره.'
          : 'اكتب ٣ سكريبتات قصيرة (دقيقة لكل واحد) على عالم منى وشخصياتها، بالعربي المصري.',
        adham: REAL_BRIEF
          ? 'خطة محتوى للقناة: ٤ محاور واقعية و١٢ فكرة بهوك من غير شخصيات مخترعة، وتقويم أسبوعين.'
          : 'خطة محتوى: ٤ محاور، ١٢ فكرة بهوك، وتقويم أسبوعين على عالم منى.',
        fatma: 'جدول ٧ أيام تنفيذ على الموبايل: كل يوم مهمة واحدة كبيرة بأداة مجانية معينة من شغل باسم.',
        bassem: 'اختار الأدوات المجانية من بحث ياسين: أداة رئيسية وبديل لكل مرحلة، مع اختبار تصدير بدون علامة مائية.',
      }[a.id] || 'سلّم مخرجك النهائي للتوجيه ده.',
      why: i === 0 ? 'بدون أرقام موثقة الباقي تخمين' : i === 1 ? 'العالم والشخصيات أساس كل حاجة بعدها' : i === 2 ? 'الإنتاجات هي اللي بتتنفذ' : 'مخرج مطلوب في التسليم',
      depends_on: i === 0 ? [] : [`s${i}`],
    })),
  };
}

const state = { plan: { objective: '', audience: '' } };
const startedAt = new Date();
const t0 = Date.now();
const prov = providerInfo();

function log(msg) {
  if (!quiet) console.log(msg);
}

log(`\n▛▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▜`);
log(`  ${org.company.name_ar} — ${org.company.tagline}`);
log(`  ${prov.name} · ${prov.model}`);
log(`▙▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▟`);
if (job) log(`  مهمة دورية: ${job.name} (${job.id})`);
log(`  التوجيه: ${clip(directive, 120)}\n`);

// وضع البريف: مفيش توزيع ومفيش موديل بيكتب نص. الأرقام بتتقرا من البيان الرسمي، بتتحقق
// واحدة واحدة (نفس القيمة ونفس الصفحة)، والبريف بيتحسب من ملف أرقام مراجَع بالعين.
// ده المسار اللي بيضمن تسليم كامل كل مرة، لأنه مش بيعتمد على موديل في الكتابة خالص.
if ((process.env.MODE || '').toLowerCase() === 'brief') {
  const { writeBriefRun } = await import('./brief.mjs');
  const bstamp = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date()).replace(' ', 'T').replace(':', '');
  // لاحقة عشوائية: تشغيلتين في نفس الدقيقة كانوا بيكتبوا في نفس المجلد ويطمروا بعض.
  const briefRunId = `${bstamp}-${Math.random().toString(36).slice(2, 6)}-brf`;
  log('① وضع البريف: قراءة البيان الرسمي، مفيش توزيع ومفيش كتابة بموديل');
  let bdocs = [];
  if ((SOURCES.documents || []).length) {
    log('  ⇢ مستندات رسمية: قراءة الأرقام من البيان نفسه');
    bdocs = await readDocuments(SOURCES.documents);
    const okD = bdocs.filter((d) => d.figures.length).length;
    log(`    ${okD}/${bdocs.length} مستند اتقرا · ${bdocs.reduce((a, d) => a + d.figures.length, 0)} رقم مقتبس`);
  } else {
    log('  … مفيش مستندات مربوطة بالمصادر — التحقق هيفشل');
  }
  const briefRun = writeBriefRun({ runId: briefRunId, RUNS, directive, docs: bdocs, job, org, log });
  log(`  النتيجة: runs/${briefRunId}/brief.md`);
  process.exit(briefRun.status === 'complete' ? 0 : 1);
}

log('① التوجيه بيتم توزيعه…');
const servedBy = new Set();
const modelsUsed = new Set();
// الموزّع بيقرا كتالوج الشركة كله (٥٢ وكيل) فنداءه أطول من نداء خطوة عادية: مهلته أوسع،
// وأي فشل فيه بينزل على خطة احتياطية بدل ما يوقّع التشغيلة.
const PLAN_TIMEOUT_MS = Number(process.env.PLAN_TIMEOUT_MS || 150000);
let planRaw = null;
try {
  planRaw = await callModel({
    system: PLAN_SYSTEM,
    user: planPrompt(),
    temperature: 0.3,
    maxTokens: 1400,
    timeoutMs: PLAN_TIMEOUT_MS,
    provider: prov.name,
    model: prov.model,
  });
} catch (err) {
  log(`  … الموزّع ما ردّش (${String(err.message).slice(0, 90)}) — خطة احتياطية ثابتة`);
}
if (planRaw) {
  servedBy.add(planRaw.provider || prov.name);
  modelsUsed.add(planRaw.model || prov.model);
}
let planJson = { objective: directive.slice(0, 120), audience: 'صاحب الشركة' };
let planFallback = false;
let steps;
if (planRaw) {
  try {
    planJson = await planJsonOrRepair(planRaw, planRaw.provider || prov.name, planRaw.model || prov.model);
  } catch (err) {
    log(`  … رد الموزّع مش قابل للقراءة (${String(err.message).slice(0, 70)})`);
    planRaw = null;
  }
}
if (planRaw) {
  try {
    steps = validatePlan(planJson);
  } catch (err) {
    log(`  … التوزيع مرفوض (${err.message}) — محاولة تانية بمعرّفات صريحة`);
    let retry = null;
    try {
      retry = await callModel({
        system: PLAN_SYSTEM,
        user: `${planPrompt()}

مهم: استخدم معرّفات الوكلاء من القائمة حرفياً زي ما هي (mona مش منى)، والخطة لازم تكون ٥ خطوات على الأقل وفيها mona وyassin، وردك JSON صحيح بس.`,
        temperature: 0.2,
        maxTokens: 1400,
        timeoutMs: PLAN_TIMEOUT_MS,
        provider: planRaw.provider || prov.name,
        model: planRaw.model || prov.model,
      });
    } catch (err3) {
      log(`  … المحاولة التانية ما ردّتش (${String(err3.message).slice(0, 80)})`);
    }
    if (retry) {
      servedBy.add(retry.provider || prov.name);
      modelsUsed.add(retry.model || prov.model);
      try {
        planJson = await planJsonOrRepair(retry, retry.provider || prov.name, retry.model || prov.model);
        steps = validatePlan(planJson);
      } catch (err2) {
        log(`  … التوزيع فشل مرتين (${String(err2.message).slice(0, 70)})`);
        steps = null;
      }
    }
  }
}
if (!steps) {
  log('  … خطة احتياطية ثابتة');
  planJson = fallbackPlan();
  steps = validatePlan(planJson);
  planFallback = true;
}

// اختبار خطوة واحدة: ONLY_AGENT=karim بيخلي التشغيلة تشغّل وكيل واحد بس وتسجّل مخرجه
// زي ما هو من غير تجميع، عشان نختبر مسار طويل (سكريبت ٦٠ ثانية) من غير تشغيلة كاملة.
const onlyAgent = process.env.ONLY_AGENT || '';
const onlyStep = Boolean(onlyAgent && agentById.get(onlyAgent));
if (onlyStep) {
  const a = agentById.get(onlyAgent);
  steps = [{
    id: 's1',
    agent: a.id,
    name: a.name,
    team: a.team,
    team_name: teamById.get(a.team) ? teamById.get(a.team).name_ar : '',
    role: a.role,
    task: 'اكتب سكريبت تعليق صوتي ٦٠ ثانية لقناة على قد الراتب عن مرتب الموظف المصري: ٨ مشاهد من الثانية ٠ لحد ٦٠، وكل رقم جوه جملته ومعه قوس مصدره.',
    why: 'اختبار مسار السكريبت الطويل',
    depends_on: [],
    output: '',
    usage: { in: 0, out: 0 },
    ms: 0,
  }];
  log(`  ⚙ اختبار خطوة واحدة: ${a.name} بس`);
}
state.plan = { objective: String(planJson.objective || '').trim(), audience: String(planJson.audience || '').trim() };

// معرّف التشغيلة من وقت البداية: بيتسجل في القاعدة قبل أول نداء موديل، فالتشغيلة بتتعرف
// من أول لحظة حتى لو وقعت في النص.
const stamp = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hour12: false,
}).format(startedAt).replace(' ', 'T').replace(':', '');
const runId = `${stamp}-${Math.random().toString(36).slice(2, 6)}`;

if (db.enabled) {
  try {
    const rosterRows = await syncRoster(org);
    db.writes.teams = rosterRows.teams;
    db.writes.agents = rosterRows.agents;
    await startRun({
      id: runId,
      directive,
      objective: state.plan.objective,
      audience: state.plan.audience,
      provider_planned: prov.name,
      started_at: startedAt.toISOString(),
    });
    db.writes.runs = 1;
    log(`  ⇢ قاعدة البيانات ${db.target}: روستر ${rosterRows.agents} وكيل + التشغيلة ${runId}`);
  } catch (err) {
    db.errors.push(String(err.message));
    log(`  … قاعدة البيانات: ${String(err.message).slice(0, 120)}`);
  }
}

// فريق الأدوات بيشتغل على بيانات حقيقية: بننفّذ بحث GitHub هنا ونمرّره للوكيل
let toolSearch = null;
const needsTools = steps.some((s) => s.team === 'tools');
if (needsTools) {
  const q = String(planJson.tool_query || '').trim() || 'developer tools';
  log(`  ⇢ بحث حقيقي في جيت هاب: "${q}"`);
  toolSearch = await scoutTools(q, { limit: 8 });
  log(`    ${toolSearch.repos.length} مستودع مرشّح${toolSearch.note ? ' · ' + toolSearch.note : ''}`);
  for (const s of steps) if (s.team === 'tools') s.tool_data = toolSearch;
}

// الرصد الرسمي: صفحات الجهات نفسها، لكل تشغيلة فيها رصد أو بحث
let official = null;
if (steps.some((s) => s.team === 'monitor' || s.team === 'research')) {
  official = await fetchOfficial(SOURCES, 6);
  const okCount = official.sources.filter((x) => x.items.length).length;
  log(`  ⇢ رصد رسمي: ${okCount}/${official.sources.length} جهة فتحت`);
  // الرصد الرسمي بيوصل لكل خطوة بتكتب أرقام — مش لفريق الرصد بس. الفرق التانية بتاخده مختصر.
  const trimmed = { sources: official.sources.map((x) => ({ ...x, items: x.items.slice(0, 3) })) };
  for (const s of steps) {
    const full = s.team === 'monitor' || s.team === 'research';
    s.official_data = full ? official : trimmed;
  }
}

// المستندات الرسمية: بنقرا الأرقام من البيان نفسه (PDF) بالصفحة. لو المستند ما فتحش،
// الوكيل بيكتب «مصدر غير متاح» ومش بيستنتج رقم.
let docs = [];
if ((SOURCES.documents || []).length) {
  log('  ⇢ مستندات رسمية: قراءة الأرقام من البيان نفسه');
  docs = await readDocuments(SOURCES.documents);
  const okDocs = docs.filter((d) => d.figures.length).length;
  const totalFigs = docs.reduce((a, d) => a + d.figures.length, 0);
  log(`    ${okDocs}/${docs.length} مستند اتقرا · ${totalFigs} رقم مقتبس`);
  const block = documentsBlock(docs);
  for (const s of steps) s.doc_block = block;
  // الأرقام المقتبسة بتتحفظ بمصدرها وتاريخها وصفحتها، فالتشغيلة الجاية بتبدأ منها.
  if (db.enabled) {
    try {
      db.writes.figures = await saveFigures(runId, docs);
      log(`    ${db.writes.figures} رقم اتسجل في قاعدة البيانات`);
    } catch (err) {
      db.errors.push(String(err.message));
      log(`    … الأرقام ما اتسجلتش: ${String(err.message).slice(0, 100)}`);
    }
  }
}

// فريق الرصد بيشتغل على عناوين حقيقية وقت التشغيل
let feed = null;
if (steps.some((s) => s.team === 'monitor' || s.team === 'research')) {
  const topic = (job && job.feed_topic) || 'الاقتصاد المصري';
  log(`  ⇢ رصد المصادر: "${topic}"`);
  feed = await fetchHeadlines(topic, 8);
  log(`    ${feed.items.length} عنوان${feed.note ? ' · ' + feed.note : ''}`);
  for (const s of steps) if (s.team === 'monitor' || s.team === 'research') s.feed_data = feed;
}
log(`  الهدف: ${state.plan.objective}`);
log(`  التوزيع: ${steps.map((s) => `${s.name}(${s.team_name})`).join(' → ')}\n`);

let calls = planRaw ? 1 : 0;
let tokensIn = planRaw?.usage?.in || 0;
let tokensOut = planRaw?.usage?.out || 0;

// الخطوات اللي مش معتمدة على بعض بتشتغل في نفس الموجة — الوقت بيروح في النداءات مش في الانتظار.
const depthOf = new Map();
for (const s of steps) {
  const d = s.depends_on.length ? Math.max(...s.depends_on.map((x) => depthOf.get(x) ?? 0)) + 1 : 0;
  depthOf.set(s.id, d);
}
const waves = [...new Set(steps.map((s) => depthOf.get(s.id)))]
  .sort((a, b) => a - b)
  .map((d) => steps.filter((s) => depthOf.get(s.id) === d));

// خطوة واحدة ما تعلّقش التشغيلة: لو عدّت المدة، بنسيبها ونكمّل باللي معانا ونسجّل إنها عدّت الوقت.
function withTimeout(promise, ms, step) {
  let timer;
  const guard = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const e = new Error(`الخطوة عدّت ${Math.round(ms / 1000)} ثانية`);
      e.stepTimeout = true;
      reject(e);
    }, ms);
  });
  return Promise.race([promise, guard]).finally(() => clearTimeout(timer));
}

const STEP_TIMEOUT_MS = Number(process.env.STEP_TIMEOUT_MS || 200000);
// مدير الفريق هو اللي بيقبل الشغل أو يرجّعه. الحد الأقصى مرتين إرجاع، وبعدها الشغل بيتسلّم
// ومكتوب في السجل إنه عدّى بالحد الأقصى — مش بيضيع.
const MAX_SEND_BACKS = Number(process.env.MAX_SEND_BACKS || 1);
// سقف زمن للتشغيلة كلها. المراجعة ما بتتخطاش أبداً لأجل الوقت: المدير هو خط الدفاع الوحيد
// قبل صاحب الشركة. لو السقف خلص، التشغيلة بتوقف وتفشل بصوت عالي عند الخطوة اللي وقفت عندها —
// تشغيلة فاشلة بتتعاد، وشغل عدّى من غير مراجعة ما بيتصلحش.
const RUN_BUDGET_MS = Number(process.env.RUN_BUDGET_MS || 2400000);
const overBudget = () => Date.now() - t0 > RUN_BUDGET_MS;
let sendBacks = 0;
// كل إرجاع من مدير بيتحوّل لقاعدة في القاعدة، والوكيل بيقراها قبل ما يشتغل بعد كده.
const pendingRules = [];

const REVIEW_SYSTEM = (manager, teamName) => `إنت ${manager.name}، ${manager.role}، ومدير فريق ${teamName} في ${org.company.name_ar}.
بتقرا شغل اللي قبلك وبتقرر: يتسلّم ولا يترجع له. إنت مش بتعيد كتابة الشغل، إنت بترفضه أو بتقبله.
بترفض لو: فيه مكان فاضي أو كلام عام مش قابل للتنفيذ، أو رقم من غير مصدر مسمّى، أو المخرج مش بيرد على المهمة المطلوبة، أو عربي فصحى جاف بدل المصري، أو أقصر من إنه ينفع.
الرقم اللي جاي من مستند رسمي لازم يكون معاه اسم البيان والتاريخ والصفحة زي ما وصل في بلوك المستندات؛ رقم من غير الصفحة دي بترجّعه. وقاعدة «٤ أرقام على الأقل كل واحد في سطر مستقل بالشكل: الرقم — اسم البيان — التاريخ — صفحة N» بتتطبق على خطوات البحث والأرقام بس. لو نوع المخرج المطلوب في البريف سكريبت أو بريف محتوى، الرقم بيتكتب في مكانه جوه جملة السكريبت ومعاه قوس مصدره، وممنوع تطلب سطر منفصل لكل رقم أو تنسيق بحث في سكريبت.
رقم من غير مصدر أو سطر «مصدر غير متاح» جوه مخرج بيتحسب رقم مخترع: بترجّعه وتطلب من الوكيل يحذف الرقم ويكتب الجملة من غيره.
بترفض أي نسبة مئوية من غير الفترة بتاعتها زي ما المصدر بيقولها (شهري عن الشهر اللي قبله / سنوي عن نفس الشهر من السنة اللي فاتت)، وأي «أعلى» أو «أكبر» من غير تحديد أعلى في إيه.
بترفض لو فيه رقمين مختلفين لنفس الحاجة في المخرج من غير ما يكون واحد منهم مختار ومصدره مكتوب.
بترفض أي شخصية مخترعة أو عالم خيالي في بريف قناة واقعية (سكريبت/أسعار/مرتب): البريف ده ناس حقيقية وأسعار حقيقية.
بترفض كمان لو المخرج بيتكلم عن نفسه أو عن العملية بدل ما يسلم النتيجة نفسها.
لو المهمة سكريبت لقناة أسعار أو مرتب، سكريبت من غير رقم موثق واحد (سعر أو نسبة بمصدره) مرفوض: العموميات مش سكريبت.
بتقبل لو صاحب الشركة يقدر يتصرف بالمخرج زي ما هو.
ردك JSON بس، بالشكل ده بالظبط:
{"verdict":"pass","problem":"","fix":""}
أو
{"verdict":"send_back","problem":"المشكلة بالتحديد في سطر واحد","fix":"اللي ناقص بالظبط عشان يتقبل، في سطر"}`;

async function reviewStep(step) {
  const team = org.teams.find((t) => t.id === step.team);
  const manager = team && team.manager ? agentById.get(team.manager) : null;
  if (!manager) return { verdict: 'pass', problem: '', fix: '', manager: '', skipped: 'مفيش مدير للفريق' };
  if (manager.id === step.agent) return { verdict: 'pass', problem: '', fix: '', manager: manager.name, skipped: 'الوكيل نفسه هو المدير' };
  const scriptLike = /سكريبت|بريف|تعليق صوتي|مشاهد/.test(step.task || '');
  const brief = `المهمة المطلوبة من ${step.name} (${step.role}):
${step.task}

نوع المخرج المطلوب: ${scriptLike ? 'سكريبت/بريف محتوى — الأرقام جوه السطور ومعاها قوس المصدر، مش أسطر أرقام منفصلة' : 'أرقام/بحث — كل رقم في سطر مستقل مع اسم البيان والتاريخ والصفحة'}

سبب الخطوة: ${step.why}

المخرج اللي وصل:
<<<
${clip(step.output, 1800)}
>>>`;
  const res = await withTimeout(callModel({
    system: REVIEW_SYSTEM(manager, team.name_ar),
    user: brief,
    temperature: 0.2,
    maxTokens: 700,
    provider: prov.name,
    model: prov.model,
  }), STEP_TIMEOUT_MS, step);
  calls += 1;
  tokensIn += res.usage.in;
  tokensOut += res.usage.out;
  servedBy.add(res.provider || prov.name);
  let parsed = {};
  try {
    parsed = parseJson(res.text);
  } catch {
    // مدير رد بكلام مش JSON: بنعتبره قبول ونسجّل الرد، مش بنوقف الشغل بسببه.
    return { verdict: 'pass', problem: '', fix: '', manager: manager.name, raw: clip(res.text, 200) };
  }
  const verdict = String(parsed.verdict || '').toLowerCase() === 'send_back' ? 'send_back' : 'pass';
  return {
    verdict,
    problem: clip(String(parsed.problem || ''), 300),
    fix: clip(String(parsed.fix || ''), 300),
    manager: manager.name,
  };
}

// التكرار مش عيب في الصياغة، هو موديل واقع: تشغيلة رجّعت ٣١٧ كلمة كلها نفس الجملة.
// النص ده بيتسجّل فاشل بسبب مسمّى، مش بيتسلّم ولا بيتبعت لمراجعة تصلحه.
function degenerate(text) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  if (words.length < 80) return null;
  const grams = new Map();
  for (let i = 0; i + 4 <= words.length; i += 1) {
    const g = words.slice(i, i + 4).join(' ');
    grams.set(g, (grams.get(g) || 0) + 1);
  }
  let top = { g: '', n: 0 };
  for (const [g, n] of grams) if (n > top.n) top = { g, n };
  const unique = new Set(words).size / words.length;
  // الحدود متعيّرة على عيّنة حقيقية: سكريبت سليم (٥١٤ كلمة) طلع ٨ تكرارات و٤٩٪ كلمات مختلفة،
  // والرد المتكرر (٤١٩ كلمة) طلع ١٦ تكرار و٣٣٪. الشرطين مع بعض، مش واحد منهم.
  if ((top.n >= 12 && unique < 0.4) || unique < 0.25) {
    return `تكرار (${top.n} مرة لنفس الأربع كلمات${unique < 0.3 ? ` · ${Math.round(unique * 100)}% كلمات مختلفة` : ''})`;
  }
  return null;
}

// بوابة مخرج الخطوة: نفس قاعدة الحذف، بس على مخرج كل وكيل مش على التجميع بس.
// تشغيلة قبل كده سجّلت نجاح وسكريبت ٦٠ ثانية وقف عند الثانية ٥، والمدير قبِله — الفلتر لازم
// يبقى هنا كمان، مش في التجميع بس.
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const toLatin = (x) => String(x || '').replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d))).replace(/[\u2010-\u2015\u2212\uFE58\uFE63]/g, '-');

function stepAskSeconds(step) {
  // الأرقام في النص العربي هندية (٦٠ مش 60)، و\d مش بيقراها — لازم تتحول قبل القراءة،
  // وإلا المدة بتتقرا صفر والبوابة بتبقى نايمة على كل مهمة عربية.
  // مفيش \b هنا: حدود الكلمة في JS للاتيني بس، فـ«٦٠ ثانية» مش بتتلاقى مع \b.
  const ASK = /(\d+)\s*(?:ثانية|ثانيه|ث)(?![\u0621-\u064A])/;
  const own = ASK.exec(toLatin(step.task || ''));
  if (own) return Number(own[1]);
  // التوجيه بيتقرا كاحتياطي لخطوات المحتوى بس: خطوة جدول ٧ أيام مش سكريبت ٦٠ ثانية،
  // ومينفعش البوابة تطالبها بمؤشر زمني للثانية ٦٠.
  const scriptLike = /سكريبت|مشاهد|تعليق صوتي|shot/i.test(step.task || '') || ['karim', 'adham'].includes(step.agent);
  if (!scriptLike) return 0;
  const fromDirective = ASK.exec(toLatin(directive || ''));
  return fromDirective ? Number(fromDirective[1]) : 0;
}

function stepGate(step) {
  const t = String(step.output || '').trim();
  const degWhy = degenerate(step.output);
  if (degWhy) return { problem: `المخرج ${degWhy}`, fix: 'اكتب من الأول: كل جملة مختلفة عن اللي قبلها، وممنوع تعيد نفس التركيب.' };
  if (step.incomplete) return { problem: `المخرج ناقص: ${step.incomplete}`, fix: 'كمّل الجزء التاني لحد آخر الثانية المطلوبة.' };
  if (t.length < 200) return { problem: 'المخرج أقصر من إنه ينفع', fix: 'كمّل المخرج كامل.' };
  const last = t.slice(-1);
  if (!'.!؟:»)]*|٪%'.includes(last)) {
    return { problem: `المخرج مقطوع: آخر حرف «${last}»`, fix: 'كمّل من النقطة اللي وقفت عندها لآخر المخرج، ومتسيبش سطر ولا جدول في نصه.' };
  }
  const need = stepAskSeconds(step);
  if (need >= 30) {
    const flat = toLatin(t);
    const ends = [];
    for (const m of flat.matchAll(/(\d{1,3})\s*(?:–|—|-|لـ|to)\s*(\d{1,3})\s*ث/g)) ends.push(Number(m[2]));
    for (const m of flat.matchAll(/(\d{1,3})\s*ث(?!\S)/g)) ends.push(Number(m[1]));
    // أشكال تانية للمؤشر الزمني: «الثانية ٤٥»، «[٤٥–٦٠]»، «٤٥-٦٠ ثانية»
    for (const m of flat.matchAll(/الثانية\s*(\d{1,3})/g)) ends.push(Number(m[1]));
    for (const m of flat.matchAll(/\[\s*(\d{1,3})\s*(?:–|—|-)\s*(\d{1,3})\s*\]/g)) ends.push(Number(m[2]));
    for (const m of flat.matchAll(/(\d{1,3})\s*(?:–|—|-)\s*(\d{1,3})\s*ثانية/g)) ends.push(Number(m[2]));
    const maxEnd = ends.length ? Math.max(...ends) : 0;
    if (!ends.length) {
      return { problem: `المخرج مفيهوش مؤشرات زمنية للمشاهد (المطلوب ${need} ثانية)`, fix: 'اكتب كل مشهد بتوقيته بالثانية من ٠ لحد ' + need + '.' };
    }
    if (maxEnd < need * 0.85) {
      return { problem: `المخرج وقف عند الثانية ${maxEnd} من ${need}`, fix: `كمّل لحد الثانية ${need} بقفلة، ومتسيبش المشاهد ناقصة.` };
    }
  }
  const g = stripUncitedSentences(t);
  if (g.dropped.length) {
    return { problem: `${g.dropped.length} جملة فيها رقم من غير مصدر`, fix: `اكتب الجمل دي من غير أي رقم خالص: ${g.dropped.slice(0, 3).join(' | ')}` };
  }
  return null;
}

// الطلب الطويل (٤٥ ثانية أو أكتر) بيتقسم على نداءين: ٠–٣٠ و٣٠–٦٠، وبعدها بنلزقهم.
// الفري تاير بيقطع الرد الواحد عند حدود ٧ عناصر مهما رفعنا السقف، والرفع بس بيحرّك الحيطة.
async function callSplit(step, args, ask) {
  const half = Math.round(ask / 2);
  const a = await callModel({
    ...args,
    user: `${args.user}\n\nاكتب الجزء الأول بس: من الثانية ٠ لحد ${half}. متكتبش حاجة بعد الثانية ${half}، ومتكتبش قفلة.`,
    maxTokens: 1400,
    timeoutMs: 150000,
  });
  let b = null;
  try {
    b = await callModel({
      ...args,
      user: `${args.user}\n\nآخر اللي اتكتب في الجزء الأول:\n<<<\n${String(a.text).slice(-600)}\n>>>\n\nاكتب الجزء التاني بس: من الثانية ${half} لحد ${ask}، وبعده القفلة. كمّل من غير ما تعيد الجزء الأول، ومتكررش اللي فوق.`,
      maxTokens: 1400,
      timeoutMs: 150000,
    });
  } catch (err) {
    log(`   … النص التاني من ${step.name} فشل (${String(err.message).slice(0, 50)}) — بنكمّل بالأول`);
  }
  return {
    incomplete: !b,
    text: [a.text, b ? b.text : ''].filter(Boolean).join('\n\n').trim(),
    usage: { in: (a.usage?.in || 0) + (b?.usage?.in || 0), out: (a.usage?.out || 0) + (b?.usage?.out || 0) },
    provider: a.provider,
    model: a.model,
    calls: b ? 2 : 1,
  };
}

async function runStep(step) {
  const started = Date.now();
  log(`② ${step.name} — ${step.role} · فريق ${step.team_name}`);
  log(`   ${clip(step.task, 110)}`);
  step.reviews = [];
  let attempt = 0;
  let feedback = '';
  for (;;) {
    attempt += 1;
    const base = stepPrompt(step, steps);
    const callArgs = {
      system: promptFor(step.agent),
      user: feedback ? `${base}\n\nمديرك رجّع الشغل ده قبل كده، ودي المشكلة:\n${feedback}\nصلّحها في المخرج ده بالظبط.` : base,
      temperature: agentById.get(step.agent).temperature ?? 0.6,
      // موديل استدلال: ١٠٠٠ توكن بتتاكل في التفكير، وأكتر من ٩٠٠ بيعدّي مهلة النداء (سرعته ~٢٥ توكن/ث).
      // ٥ سكريبتات عربي مش بتدخل في ٩٠٠ توكن، فالمدير بيرجّعها مقطوعة. الميزانية بتكبر والسقف الزمني بيحمي.
      // المحاولة الأخيرة بعد إرجاع المدير بتاخد ضعف الميزانية: الإرجاع معناه إن المخرج اتقطع،
      // وتكرار نفس الميزانية بيرجّع نفس القطع.
      // الخطوة اللي مطلوب منها ٤٥ ثانية سكريبت أو أكتر محتاجة رد أطول: ١٨٠٠ توكن
      // بتقطع الجدول في النص، والقطع ده هو أكتر عيب متكرر في الشغل ده.
      maxTokens: stepAskSeconds(step) >= 45 ? 2600 : attempt > MAX_SEND_BACKS ? 2400 : 1800,
      // النافذة على قد الميزانية: ٢٢٠٠ توكن في ٧٠ ثانية = رد مقطوع أو فاضي.
      timeoutMs: stepAskSeconds(step) >= 45 ? 210000 : attempt > MAX_SEND_BACKS ? 180000 : 130000,
      provider: prov.name,
      model: prov.model,
    };
    const longAsk = stepAskSeconds(step);
    const res = longAsk >= 45 && !feedback
      ? await withTimeout(callSplit(step, callArgs, longAsk), STEP_TIMEOUT_MS * 2, step)
      : await withTimeout(callModel(callArgs), STEP_TIMEOUT_MS, step);
    step.output = res.text;
    if (res.incomplete) step.incomplete = 'النص التاني من التقسيم ماجاش';
    // البنود اللي الوكيل قال إن مصدرها مش متاح — بتتعدّ وبتوصل للتسليم كتحذير، مش بتتخفي.
    step.unsourced = (res.text.match(/مصدر غير متاح/g) || []).length;
    step.usage = res.usage;
    step.provider = res.provider || prov.name;
    step.model = res.model || prov.model;
    modelsUsed.add(step.model);
    servedBy.add(step.provider);
    calls += res.calls || 1;
    tokensIn += res.usage.in;
    tokensOut += res.usage.out;

    let review;
    try {
      review = await reviewStep(step);
    } catch (err) {
      // مراجعة فشلت (شبكة/مهلة): الشغل بيتسلّم، بس مكتوب إنه عدّى من غير مراجعة.
      review = { verdict: 'pass', problem: '', fix: '', manager: '', skipped: `المراجعة ما كملتش: ${String(err.message).slice(0, 60)}` };
    }
    if (review.verdict === 'pass') {
      const hit = stepGate(step);
      if (hit) {
        if (attempt <= MAX_SEND_BACKS) {
          review = { verdict: 'send_back', manager: 'بوابة المخرج', problem: hit.problem, fix: hit.fix, gate: true };
        } else if (/مقطوع|وقف عند الثانية|أقصر من/.test(hit.problem)) {
          // مخرج مقطوع بعد كل المحاولات = الخطوة فاشلة. تشغيلة بتسلّم نص سكريبت على إنه سكريبت
          // كامل هي التشغيلة اللي بتضيّع الشغل، فالفشل بيتسجّل مش بيتخفي.
          step.cut = hit.problem;
          step.failed = true;
          step.error = hit.problem;
          stepFailures += 1;
          log(`   ✗ ${step.name}: ${hit.problem} — الخطوة اتسجلت فاشلة`);
        } else {
          const stripped = stripUncitedSentences(step.output);
          if (stripped.dropped.length && stripped.text.length > 200) {
            step.output = stripped.text;
            step.gate = { dropped: stripped.dropped };
            review.gate_note = `اتشالت ${stripped.dropped.length} جملة فيها أرقام من غير مصدر`;
          }
        }
      }
    }
    review.attempt = attempt;
    step.reviews.push(review);
    if (review.verdict === 'pass') {
      if (review.skipped) log(`   · مراجعة ${step.name}: اتخطت (${review.skipped})`);
      else log(`   ✓ مراجعة ${review.manager}: قبِل مخرج ${step.name} (محاولة ${attempt})`);
      break;
    }
    sendBacks += 1;
    log(`   ↺ ${review.manager} رجّع شغل ${step.name}: ${review.problem}`);
    // الدرس بيتحفظ على الوكيل نفسه، وبيظهرله في التشغيلة الجاية.
    const arr = LESSONS[step.agent] || (LESSONS[step.agent] = []);
    arr.unshift({ at: new Date().toISOString().slice(0, 10), manager: review.manager, problem: review.problem, fix: review.fix });
    LESSONS[step.agent] = arr.slice(0, 20);
    pendingRules.push({ agent: step.agent, manager: review.manager, problem: review.problem, fix: review.fix });
    if (attempt > MAX_SEND_BACKS) {
      step.output_note = `عدّى بعد ${MAX_SEND_BACKS} إرجاع من ${review.manager} — المشكلة لسه: ${review.problem}`;
      log(`   ! ${step.name} وصل للحد الأقصى من الإرجاع — بيتسلّم مع ملاحظة المدير`);
      break;
    }
    feedback = `${review.problem}${review.fix ? ` — المطلوب: ${review.fix}` : ''}`;
  }
  step.attempts = attempt;
  step.ms = Date.now() - started;
  if (!step.output || step.output.trim().length < 200) {
    throw new Error('المخرج فاضي أو أقصر من إنه ينفع — الخطوة محتاجة إعادة');
  }
  log(`   ✓ ${step.name}: ${step.ms} ms · ${step.output.split(/\s+/).length} كلمة${attempt > 1 ? ` · ${attempt} محاولات` : ''}`);
}

// حفظ جزئي بعد كل موجة: مهلة الشغل لو قتلت التشغيلة، اللي اشتغل يفضل على القرص
// بدل ما ندفع الوقت ومالاقيش حاجة نشوفها.
function savePartial(label) {
  try {
    const dir = path.join(ROOT, 'runs', runId);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'steps.json'), JSON.stringify({
      run_id: runId,
      saved_at: new Date().toISOString(),
      label,
      directive,
      steps: steps.map((x) => ({ id: x.id, agent: x.agent, name: x.name, output: x.output || '', failed: !!x.failed, error: x.error || null, cut: x.cut || null, attempts: x.attempts || 0, ms: x.ms || 0, gate: x.gate || null })),
    }, null, 1));
    log(`   · حفظ جزئي: ${label} (${steps.filter((x) => x.output).length}/${steps.length} خطوة ليها مخرج)`);
  } catch (err) {
    log(`   … الحفظ الجزئي فشل: ${String(err.message).slice(0, 60)}`);
  }
}

let stepFailures = 0;
let budgetStopAt = null;
for (const wave of waves) {
  if (wave.length > 1) log(`  ⇉ ${wave.length} وكلاء بيشتغلوا مع بعض: ${wave.map((s) => s.name).join('، ')}`);
  await Promise.all(
    wave.map(async (s) => {
      if (overBudget()) {
        budgetStopAt = budgetStopAt || s.name;
        stepFailures += 1;
        s.failed = true;
        s.error = 'ميزانية التشغيلة خلصت قبل ما الخطوة تبدأ';
        log(`   ✗ ${s.name}: ميزانية التشغيلة خلصت — التشغيلة بتوقف`);
        return;
      }
      try {
        await runStep(s);
      } catch (err) {
        stepFailures += 1;
        s.failed = true;
        s.error = String(err.message || err).slice(0, 160);
        calls += 1;
        log(`   ✗ ${s.name}: ${s.error} — التشغيلة هتكمّل من غير مخرجه`);
      }
    }),
  );
  savePartial(`بعد موجة ${wave.map((s) => s.name).join('+')}`);
}

// الخطوات ومخرجاتها والقواعد اللي طلعت من الإرجاعات بتتحفظ قبل التجميع: التسليم نفسه
// لو وقع بعد كده، شغل الفريق يبقى محفوظ ومقروء في التشغيلة اللي بعدها.
if (db.enabled) {
  try {
    db.writes.steps = await saveSteps(runId, steps);
    db.writes.rules = await saveRules(runId, pendingRules);
    log(`  ⇢ قاعدة البيانات: ${db.writes.steps} خطوة و${db.writes.rules} قاعدة اتسجلوا`);
  } catch (err) {
    db.errors.push(String(err.message));
    log(`  … الخطوات ما اتسجلتش: ${String(err.message).slice(0, 120)}`);
  }
}

// تسليم بديل جاهز من مخرجات الخطوات لو التجميع نفسه فشل.
function fallbackFinal(list) {
  const head = `# ${state.plan.objective || directive.slice(0, 80)}\n`;
  const body = list
    .filter((s) => s.output)
    .map((s) => `## ${s.name} — ${s.role}\n${s.output}`)
    .join('\n\n');
  const missing = list.filter((s) => !s.output).map((s) => s.name);
  return `${head}\n${body}\n${missing.length ? `\n_خطوات ما كملتش: ${missing.join('، ')}_\n` : ''}\nالتسليم ده اتبني من مخرجات الفريق نفسها لأن التجميع ما كملش.`;
}

// ③ التجميع قسم قسم: كل قسم نداء قصير لوحده، فمفيش نداء واحد مطالب يطلّع ٧٠٠ كلمة ويقطع في نصها.
// لو قسم رجع مقطوع، بنعيد القسم نفسه على مزوّد تاني — مش التشغيلة كلها.
const FINAL_SECTIONS = [
  { key: 'القرار', ask: '٣ لـ ٥ نقط، كل نقطة سطر واحد: إيه اللي اتقرر فعلاً بناءً على شغل الفريق.' },
  { key: 'اللي هيتعمل النهاردة', ask: 'قائمة مرقّمة من ٣ لـ ٦ بنود، كل بند فيه المسؤول بالاسم.' },
  { key: 'الأرقام', ask: 'الأرقام اللي جت من الفريق بمصدرها وتاريخها وصفحتها زي ما وصلت، أو سطر واحد: «مفيش رقم مؤكد».' },
  { key: 'الخطر الأول', ask: 'سطرين بالكتير عن أكبر خطر على التنفيذ.' },
  { key: 'الخطوة الجاية', ask: 'سطر واحد بس.' },
];

const sectionContext = `التوجيه من صاحب الشركة:
"""
${directive}
"""

هدف المهمة: ${state.plan.objective}

${memoryBlock}

شغل الفريق:

${steps.map((s) => `## ${s.name} — ${s.role} (فريق ${s.team_name})\n${s.failed ? `[مخرج ناقص: ${s.error}]` : clip(s.output, 1800)}`).join('\n\n')}`;

// القسم مقطوع لو النص أقصر من إنه يبقى قسم، أو آخر حرف مش علامة إتمام.
const sectionCut = (t) => {
  const s = String(t || '').trim();
  if (s.length < 40) return true;
  return !'.!?:؟»)]*"'.includes(s.slice(-1));
};

const geminiOn = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_ENABLED === '1');
const otherProvider = (served) => (served === 'nvidia' ? (geminiOn ? 'gemini' : 'pollinations') : 'nvidia');

async function assembleSection(sec, written) {
  const user = `${sectionContext}

الأقسام اللي اتكتبت قبله:
${written.length ? written.map((w) => `## ${w.key}\n${w.text}`).join('\n\n') : 'مفيش — إنت أول قسم.'}

اكتب قسم «${sec.key}» بس، بالعربي المصري: ${sec.ask}
ممنوع تكتب أي قسم تاني، وممنوع عنوان غير «${sec.key}»، وممنوع مقدمات. اقتبس الرقم بمصدره وصفحته زي ما وصل، ومتخترعش رقم. أي جملة فيها رقم مالوش مصدر مكتوب بين قوسين: اكتب الجملة من غيره. وكل رقم لازم يذكر البند باسمه زي ما البيان بيسميه — ممنوع «بند آخر» أو «بند تاني» أو «حاجة تانية». آخر سطر لازم يكون جملة كاملة.`;
  const res = await callModel({
    system: FINAL_SYSTEM,
    user,
    temperature: 0.4,
    maxTokens: 1200,
    timeoutMs: 120000,
    provider: prov.name,
    model: prov.model,
  });
  calls += 1;
  tokensIn += res.usage.in;
  tokensOut += res.usage.out;
  servedBy.add(res.provider || prov.name);
  modelsUsed.add(res.model || prov.model);
  let best = res;
  let retried = false;
  if (sectionCut(res.text)) {
    const alt = otherProvider(res.provider || prov.name);
    log(`   ↺ قسم «${sec.key}» مقطوع (آخر حرف «${String(res.text || '').trim().slice(-1)}») — إعادة على ${alt}`);
    try {
      const again = await callModel({
        system: FINAL_SYSTEM,
        user: `${user}\n\nالرد اللي قبله اتقطع في النص. اكتب أقصر وأكمل: أقصى ٣ سطور للقسم ده.`,
        temperature: 0.3,
        maxTokens: 700,
        timeoutMs: 120000,
        provider: alt,
      });
      calls += 1;
      tokensIn += again.usage.in;
      tokensOut += again.usage.out;
      servedBy.add(again.provider || alt);
      modelsUsed.add(again.model || '');
      retried = true;
      if (!sectionCut(again.text) || String(again.text).trim().length > String(res.text).trim().length) best = again;
    } catch (err) {
      log(`   … إعادة قسم «${sec.key}» فشلت (${String(err.message).slice(0, 60)}) — بناخد اللي معانا`);
    }
  }
  let body = String(best.text || '').trim().replace(/^##+\s*/, '').replace(/^\*\*[^*]{2,40}\*\*\s*/, '');
  // العنوان بيتطبع مرتين لو الموديل كتبه جوه نص القسم كمان — بنشيل التكرار.
  const lines = body.split('\n');
  if (lines.length > 1 && lines[0].replace(/^#+\s*/, '').replace(/\*\*/g, '').trim() === sec.key) {
    body = lines.slice(1).join('\n').trim();
  }
  return {
    key: sec.key,
    text: body,
    provider: best.provider || prov.name,
    retried,
  };
}

log(onlyStep ? '③ اختبار خطوة واحدة: مفيش تجميع — التسليم هو مخرج الخطوة' : '③ سالم بيجمّع النتيجة النهائية قسم قسم…');
if (budgetStopAt) {
  log(`✗ ميزانية التشغيلة خلصت عند «${budgetStopAt}» — مفيش تجميع، والتشغيلة بتفشل بصوت عالي`);
}
let finalRes = null;
const finalSections = [];
let secIn = 0;
let secOut = 0;
if (onlyStep) {
  const one = steps[0];
  finalRes = { text: String(one.output || '').trim(), usage: { in: 0, out: 0 }, provider: one.provider || prov.name, model: one.model || prov.model, sections: [] };
}
try {
  if (onlyStep) throw { skip: true };
  if (budgetStopAt) throw new Error('ميزانية التشغيلة خلصت');
  for (const sec of FINAL_SECTIONS) {
    const before = { in: tokensIn, out: tokensOut };
    const out = await assembleSection(sec, finalSections);
    secIn += tokensIn - before.in;
    secOut += tokensOut - before.out;
    finalSections.push(out);
    log(`   ✓ قسم «${sec.key}» — ${out.text.split(/\s+/).length} كلمة${out.retried ? ' · بعد إعادة على مزوّد تاني' : ''}`);
  }
  finalRes = {
    text: finalSections.map((s) => `## ${s.key}\n${s.text}`).join('\n\n'),
    usage: { in: secIn, out: secOut },
    provider: [...servedBy].join(' → '),
    model: [...modelsUsed].join(' → '),
    sections: finalSections.map((s) => ({ key: s.key, provider: s.provider, retried: s.retried, words: s.text.split(/\s+/).length })),
  };
} catch (err) {
  if (err && err.skip) {
    // وضع اختبار الخطوة الواحدة: التسليم هو مخرج الخطوة زي ما هو.
  } else {
    // مخرج نهائي بديل من مخرجات الخطوات نفسها: التشغيلة ما تسقطش لو التجميع فشل.
    finalRes = { text: fallbackFinal(steps), usage: { in: 0, out: 0 }, provider: 'fallback', model: 'none' };
    log(`  … التجميع فشل (${String(err.message).slice(0, 70)}) — التسليم اتبني من مخرجات الخطوات`);
  }
}

// التجميع لو اتقطع (نص مش مكمّل أو أقصر بكتير من شغل الفريق)، بنسلّم نص التجميع
// ومعاه مخرجات الفريق كاملة كملحق — الشغل ما يضيعش.
const stepsChars = steps.reduce((a, s) => a + (s.output || '').length, 0);
const synth = String(finalRes.text || '').trim();
const lastChar = synth.slice(-1);
const endsClean = '.!?:؟»)]*"'.includes(lastChar) || synth.endsWith('**');
const looksCut = !onlyStep && (synth.length < 1200 || !endsClean || synth.length < stepsChars * 0.6);
if (looksCut && stepsChars > synth.length) {
  const appendix = steps
    .filter((s) => s.output)
    .map((s) => `\n\n---\n\n## ${s.name} — ${s.role}\n${s.output}`)
    .join('');
  finalRes.text = `${synth}\n\n# ملفات الفريق كاملة${appendix}`;
  finalRes.note = 'التجميع اتقطع — مخرجات الفريق اتضافت كاملة';
  log(`  · التجميع اتقطع (${synth.length} حرف مقابل ${stepsChars} من الفريق) — المخرجات اتضافت كاملة`);
}

// بوابة الحذف: جملة فيها نسبة أو فلوس من غير قوس مصدر بتتشال من التسليم، وبعدها نداء إصلاح
// واحد بيعيد كتابة الجمل دي من غير رقم. لو الإصلاح رجّع رقم من غير مصدر تاني، بناخد النص المحذوف
// زي ما هو — الحذف أضمن من إعادة الكتابة، والرقم اللي اتقال بصوت عالي مش بيتصلح بتحذير.
let gateRefused = false;
const gate = stripUncitedSentences(finalRes.text);
const placeholder = /(بند|حاجة|سلعة)\s+(آخر|تاني|أخرى|تانية)/.exec(finalRes.text);
let gateNote = null;
if (gate.dropped.length || placeholder) {
  log(`  ✂ بوابة الحذف: ${gate.dropped.length} جملة فيها أرقام من غير مصدر — بتتشال`);
  let repaired = null;
  try {
    const res = await callModel({
      system: FINAL_SYSTEM,
      user: `ده تسليم نهائي فيه جمل فيها أرقام من غير مصدر مكتوب، أو تسمية بند غلط. المطلوب: نفس التسليم بالحرف، بس الجمل اللي تحت تتكتب من غير أي رقم خالص (نسبة أو فلوس أو عدد)، ومتضيفش رقم جديد ومتضيفش قسم جديد.

الجمل اللي فيها أرقام من غير مصدر:
${gate.dropped.map((d, i) => `${i + 1}. ${d}`).join('\n') || 'مفيش'}
${placeholder ? `وسطر بيقول «${placeholder[0]}»: لازم يتكتب فيه اسم البند زي ما البيان الرسمي بيسميه بالظبط.` : ''}

التسليم:
<<<
${finalRes.text}
>>>

سلّم التسليم كامل بنفس العناوين.`,
      temperature: 0.2,
      maxTokens: 1500,
      timeoutMs: 120000,
      provider: prov.name,
      model: prov.model,
    });
    calls += 1;
    tokensIn += res.usage.in;
    tokensOut += res.usage.out;
    servedBy.add(res.provider || prov.name);
    modelsUsed.add(res.model || prov.model);
    const recheck = stripUncitedSentences(res.text);
    const phAfter = /(بند|حاجة|سلعة)\s+(آخر|تاني|أخرى|تانية)/.test(String(res.text || ''));
    if (res.text && res.text.trim().length > 600 && recheck.dropped.length < gate.dropped.length && !(placeholder && phAfter)) {
      repaired = res.text.trim();
      gateNote = `اتصلح التسليم: ${gate.dropped.length} جملة أرقام بلا مصدر (فضل ${recheck.dropped.length})${placeholder ? ' + تسمية بند' : ''}`;
      if (recheck.dropped.length) {
        repaired = recheck.text;
      }
    }
  } catch (err) {
    log(`  … إصلاح بوابة الحذف فشل (${String(err.message).slice(0, 60)})`);
  }
  if (repaired) {
    finalRes.text = repaired;
  } else {
    finalRes.text = gate.text;
    gateNote = `اتشالت ${gate.dropped.length} جملة فيها أرقام من غير مصدر`;
  }
  // لو الحذف فرّغ التسليم (جمل قليلة فاضلة وأكتر من ٣ اتشالوا، ومفيش إصلاح)، التسليم بيترفض
  // بدل ما يتسلّم شكل مستشهد بيه وهو فاضي.
  if (!repaired && gate.dropped.length >= 3 && gate.keptSentences < 4) {
    gateRefused = true;
    gateNote = `التسليم اتفرغ بعد الحذف: ${gate.dropped.length} جملة أرقام بلا مصدر و${gate.orphans.length} قوس يتيم — التشغيلة مرفوضة`;
  }
  finalRes.gate = { dropped: gate.dropped, orphans: gate.orphans, refused: gateRefused, note: gateNote };
  log(`  ✂ ${gateNote}`);
}

const finishedAt = new Date();

const headline = (finalRes.text.split('\n').find((l) => l.trim() && !l.startsWith('#')) || directive).replace(/\*\*/g, '').trim();

const run = {
  id: runId,
  job: job ? { id: job.id, name: job.name } : null,
  directive,
  objective: state.plan.objective,
  audience: state.plan.audience,
  started_at: startedAt.toISOString(),
  finished_at: finishedAt.toISOString(),
  duration_s: Math.round((Date.now() - t0) / 1000),
  provider: [...servedBy].join(' → '),
  provider_planned: prov.name,
  provider_actual: [...servedBy].join(' → '),
  model: prov.model,
  model_actual: [...modelsUsed].join(' → '),
  plan_fallback: planFallback,
  company: { name: org.company.name_ar, mark: org.company.mark },
  feed: feed ? { topic: feed.topic, items: feed.items } : null,
  tool_search: toolSearch ? { query: toolSearch.query, total: toolSearch.total, repos: toolSearch.repos } : null,
  documents: docs.length ? docs.map((d) => ({ id: d.id, name_ar: d.name_ar, date: d.date, url: d.url, figures: d.figures.length, error: d.error || null })) : null,
  steps: steps.map((s) => ({
    id: s.id, agent: s.agent, name: s.name, team: s.team, team_name: s.team_name, role: s.role,
    task: s.task, why: s.why, depends_on: s.depends_on, output: s.output, usage: s.usage, ms: s.ms,
    failed: !!s.failed, error: s.error || null,
    attempts: s.attempts || 1, reviews: s.reviews || [], output_note: s.output_note || null,
    unsourced: s.unsourced || 0,
    gate: s.gate || null,
    tool_data: s.tool_data ? { query: s.tool_data.query, repos: s.tool_data.repos } : null,
    feed_data: s.feed_data ? { topic: s.feed_data.topic, items: s.feed_data.items } : null,
    official: s.official_data ? s.official_data.sources.map((x) => ({ id: x.id, name: x.name_ar, url: x.url, count: x.items.length, error: x.error || null })) : null,
  })),
  final: { author: 'salem', name: 'سالم', role: 'مدير المنتج والتقنية', output: finalRes.text, note: finalRes.note || null, sections: finalRes.sections || null, gate: finalRes.gate || null },
  stats: {
    waves: waves.length,
    step_failures: stepFailures,
    budget_exceeded_at: budgetStopAt,
    send_backs: sendBacks,
    unsourced_notes: steps.reduce((n, s) => n + (s.unsourced || 0), 0),
    send_back_steps: steps.filter((s) => (s.reviews || []).some((r) => r.verdict === 'send_back')).length,
    max_parallel: Math.max(...waves.map((w) => w.length)),
    calls,
    tokens_in: tokensIn,
    tokens_out: tokensOut,
    agents: steps.length,
    teams: [...new Set(steps.map((s) => s.team))].length,
    words: steps.reduce((n, s) => n + s.output.split(/\s+/).length, 0) + finalRes.text.split(/\s+/).length,
  },
  headline,
};

// أرضية التشغيلة: لو المخرج فاضي أو قصير بشكل مش قابل للاستخدام، التشغيلة بتتسجّل فاشلة
// وما بتتسلّمدش — تسليم ٣٤ كلمة أسوأ من مفيش تسليم.
const producedSteps = steps.filter((s) => (s.output || '').trim().length >= 200);
// التسليم المقطوع ما بيتسلّمدش: لو آخر حرف مش علامة إتمام، التشغيلة فاشلة.
const finalTail = String(run.final.output || '').trim();
const truncatedFinal = finalTail.length > 0 && !'».!:؟)'.includes(finalTail.slice(-1));
// خطوة مقطوعة واحدة كفاية تفشّل التشغيلة.
const cutStep = steps.find((s) => s.cut);
const floorFailed = gateRefused || (onlyStep ? false : (
  producedSteps.length < 2 ||
  Boolean(cutStep) ||
  run.stats.words < 300 ||
  truncatedFinal ||
  (run.stats.step_failures || 0) >= Math.ceil(steps.length / 2)));
if (floorFailed) {
  run.status = 'failed';
  run.fail_reason = gateRefused
    ? `بوابة الحذف فرّغت التسليم (${gate.dropped.length} جملة بلا مصدر، ${gate.orphans.length} قوس يتيم) — مفيش تسليم`
    : truncatedFinal
    ? `التسليم مقطوع (آخر حرف: «${finalTail.slice(-1)}») — مش بيتسلّمد`
    : `مخرج أقل من الأرضية: ${producedSteps.length}/${steps.length} خطوة ليها مخرج، ${run.stats.words} كلمة، ${run.stats.step_failures} خطوة فاشلة`;
  run.final = { ...run.final, output: '', note: 'التشغيلة فشلت قبل التسليم — مفيش final.md' };
}

// الحالة النهائية والتوقيت والمزوّد اللي خدم فعلاً بيرجعوا للقاعدة. لو الكتابة وقعت في النص،
// التشغيلة بتتسجل db_degraded — شغل الفريق بيتسلّم، بس النقص مكتوب مش مخفي.
if (db.enabled) {
  if (!run.status) run.status = 'complete';
  if (db.errors.length && run.status !== 'failed') run.status = 'db_degraded';
  run.db = db;
  try {
    await patchRun(runId, {
      status: run.status,
      fail_reason: run.fail_reason || null,
      provider_actual: run.provider_actual,
      model_actual: run.model_actual,
      finished_at: run.finished_at,
      duration_s: run.duration_s,
      words: run.stats.words,
      stats: run.stats,
    });
  } catch (err) {
    db.errors.push(String(err.message));
    run.db = db;
    log(`  … حالة التشغيلة ما اتسجلتش في القاعدة: ${String(err.message).slice(0, 120)}`);
  }
}

saveRun(run);

const dir = path.join(RUNS, runId);
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify(run, null, 2), 'utf8');
if (run.status === 'failed') {
  log(`✗ ${run.fail_reason}`);
  log('  مفيش تسليم: التشغيلة اتسجلت فاشلة في السجل، ومفيش final.md');
  process.exitCode = 1;
} else {
  fs.writeFileSync(path.join(dir, 'final.md'), `# ${state.plan.objective}\n\n**التوجيه:** ${directive}\n\n${finalRes.text}\n`, 'utf8');
}

const indexPath = path.join(RUNS, 'index.json');
let index = [];
if (fs.existsSync(indexPath)) {
  try { index = JSON.parse(fs.readFileSync(indexPath, 'utf8')); } catch { index = []; }
}
index = [
  {
    id: run.id, directive, headline, objective: state.plan.objective,
    date: run.finished_at, duration_s: run.duration_s, provider: run.provider, model: run.model,
    agents: run.steps.map((s) => ({ agent: s.agent, name: s.name, team: s.team, team_name: s.team_name, role: s.role, ms: s.ms })),
    stats: run.stats,
  },
  ...index.filter((r) => r.id !== run.id),
].slice(0, 40);
fs.writeFileSync(indexPath, JSON.stringify(index, null, 2), 'utf8');

// دروس الوكلاء بتتحفظ مع المستودع، فالوكيل بيدخل التشغيلة الجاية وهو فاكر إيه اللي اترفض قبل كده.
try {
  fs.mkdirSync(path.dirname(LESSONS_PATH), { recursive: true });
  fs.writeFileSync(LESSONS_PATH, JSON.stringify(LESSONS, null, 2), 'utf8');
} catch (err) {
  log(`  … دروس الوكلاء ما اتحفظتش (${String(err.message).slice(0, 60)})`);
}

log('▛▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▜');
log(`  خلصت في ${run.duration_s} ثانية · ${run.stats.calls} نداء · ${run.stats.agents} وكيل · ${run.stats.teams} فرق`);
log(`  ${run.stats.tokens_in + run.stats.tokens_out} توكن · ${run.stats.words} كلمة`);
log(`  النتيجة: runs/${runId}/final.md`);
log('▙▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▟');
console.log(`\n${finalRes.text}\n`);

// السقف اتخطى: التشغيلة بتفشل بصوت عالي، والسجل محفوظ عشان يتقرأ ويتعاد.
if (budgetStopAt) {
  console.error(`✗ ميزانية التشغيلة خلصت عند «${budgetStopAt}» — السجل محفوظ في runs/${runId}/`);
  process.exitCode = 1;
}
