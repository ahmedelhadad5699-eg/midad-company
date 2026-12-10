// مزوّدات النماذج: كلها مسارات مجانية، من غير كارت.
// nvidia         → NVIDIA_API_KEY (NVIDIA NIM، متوافق مع OpenAI، طبقة مجانية)
// github-models  → GITHUB_TOKEN (شغال جوه GitHub Actions بصلاحية models: read)
// pollinations   → مفيش مفتاح خالص (مسار مجاني احتياطي)
// gemini         → GEMINI_API_KEY (Google AI Studio، طبقة مجانية)
// groq           → GROQ_API_KEY (Groq Cloud، طبقة مجانية، متوافق مع OpenAI، حصة مستقلة عن Google)
// openai-compat  → OPENAI_BASE_URL + OPENAI_API_KEY (أي مزوّد متوافق)
// echo           → تشغيل جاف للاختبار: بيرجّع نص ثابت ومش بيتظاهر إنه نموذج

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// مهلة لكل طلب: نداء معلّق ما يعلّقش التشغيلة كلها.
const HTTP_TIMEOUT_MS = Number(process.env.HTTP_TIMEOUT_MS || 70000);
const timeoutSignal = (ms) => AbortSignal.timeout(ms || HTTP_TIMEOUT_MS);
// سقف صارم لكل مزوّد: لو ما ردّش في الوقت ده، بنسيب عليه ونكمّل على اللي بعده
// بدل ما نستنى لحد ما وقت التشغيلة كله يروح في انتظار مزوّد واحد.
const CALL_CAP_MS = { gemini: 55000, groq: 60000, nvidia: 90000 };
const capFor = (p) => CALL_CAP_MS[p] || HTTP_TIMEOUT_MS;

export function providerInfo() {
  const forced = process.env.PROVIDER || '';
  if (forced) return { name: forced, ...details(forced) };
  // Gemini Flash الأول: بيرد في ثانيتين، وNVIDIA وراه احتياطي. القرار ده مبني على قياس:
  // ١٥٠ ثانية تعليق من NVIDIA بياكلوا ميزانية التشغيلة كلها.
  // Gemini مقتول دلوقتي: الطبقة المجانية مش متاحة لحساب Google اللي عندنا (كل المشاريع Restricted).
  // بيتفعّل بس لما مفتاح من حساب مؤهّل يتحط وGEMINI_ENABLED=1.
  if (process.env.GEMINI_API_KEY && process.env.GEMINI_ENABLED === '1') return { name: 'gemini', ...details('gemini') };
  if (process.env.GROQ_API_KEY) return { name: 'groq', ...details('groq') };
  if (process.env.NVIDIA_API_KEY) return { name: 'nvidia', ...details('nvidia') };
  if (process.env.GITHUB_TOKEN) return { name: 'github-models', ...details('github-models') };
  if (process.env.OPENAI_API_KEY && process.env.OPENAI_BASE_URL) return { name: 'openai-compat', ...details('openai-compat') };
  return { name: 'echo', ...details('echo') };
}

function details(name) {
  switch (name) {
    case 'github-models':
      return { model: process.env.MODEL || 'openai/gpt-4o-mini', note: 'GitHub Models — مجاني بصلاحية models: read من التوكن' };
    case 'nvidia':
      return { model: process.env.MODEL || NVIDIA_PREF[0], note: 'NVIDIA NIM — طبقة مجانية بمفتاح، متوافق مع OpenAI' };
    case 'gemini':
      return { model: process.env.GEMINI_MODEL || 'gemini-3-flash-preview', note: 'Google AI Studio — الطبقة المجانية (من غير فوترة)' };
    case 'groq':
      return { model: process.env.GROQ_MODEL || 'openai/gpt-oss-120b', note: 'Groq Cloud — طبقة مجانية بمفتاح، متوافق مع OpenAI' };
    case 'pollinations':
      return { model: process.env.MODEL || 'openai', note: 'Pollinations — مجاني من غير مفتاح' };
    case 'openai-compat':
      return { model: process.env.MODEL || 'gpt-4o-mini', note: 'أي مزوّد متوافق مع OpenAI' };
    default:
      return { model: 'echo', note: 'تشغيل جاف: بيتأكد إن المحرك بيمشي، من غير أي نموذج' };
  }
}

// سلسلة الاحتياطي: المزوّد الأساسي، وبعده github-models (لو فيه توكن)، وبعده pollinations.
// التشغيلة ما بتموتش لو المزوّد الأساسي اترفض أو خلص حصته.
// مزوّد بيتقطع أو بيرجع استدلال من غير مخرج بيتبهدل للتشغيلة كلها: الاحتياطي بيبقى الأول.
const degraded = new Set();

function chainFor(primary) {
  const order = [];
  if (degraded.has(primary) && primary !== 'gemini' && process.env.GEMINI_API_KEY && process.env.GEMINI_ENABLED === '1') {
    order.push('gemini');
    console.error(`  … ${primary} اتبهدل في التشغيلة دي — بنكمّل على gemini`);
  }
  order.push(primary);
  // Gemini Flash (الطبقة المجانية من Google AI Studio) ورا المزوّد الأساسي مباشرة:
  // NVIDIA بيرجع فاضي أو بيقطع النداء على فترات، والتشغيلة ما تقعش عشان كده.
  for (const p of ['groq', 'gemini', 'nvidia', 'github-models', 'pollinations']) {
    if (p === primary) continue;
    if (p === 'groq' && !process.env.GROQ_API_KEY) continue;
    if (p === 'gemini' && (!process.env.GEMINI_API_KEY || process.env.GEMINI_ENABLED !== '1')) continue;
    if (p === 'nvidia' && !process.env.NVIDIA_API_KEY) continue;
    if (p === 'github-models' && !process.env.GITHUB_TOKEN) continue;
    // مع مزوّد بمفتاح، github-models بيرجّع 400 فاضي — مفيش فايدة منه وبيلخبط السجل.
    if (p === 'github-models' && primary !== 'github-models') continue;
    // pollinations محدود بـ رد واحد كل ٤٥ ثانية، فممنوع يدخل تشغيلة فيها مزوّد بمفتاح:
    // كان بيخلي خطوة واحدة تاخد ٦ دقايق. بيتفعّل بس لو مفيش أي مزوّد بمفتاح.
    if (p === 'pollinations' && primary !== 'pollinations' && process.env.POLLINATIONS_FALLBACK !== '1') continue;
    order.push(p);
  }
  return process.env.NO_FALLBACK === '1' ? [primary] : order;
}

export async function callModel(opts) {
  const primary = opts.provider || providerInfo().name;
  const order = chainFor(primary);
  let lastErr;
  for (const p of order) {
    try {
      const res = await attempt(p, p === primary ? opts : { ...opts, model: details(p).model, fallback: true });
      if (p !== primary) console.error(`  … اشتغل على ${p} بعد ما ${primary} فشل`);
      return { ...res, provider: p, planned: primary };
    } catch (err) {
      lastErr = err;
      console.error(`  … ${p} مش شغّال (${String(err.message).slice(0, 90)})`);
    }
  }
  throw lastErr;
}

async function attempt(p, opts) {
  const model = opts.model && !opts.fallback ? opts.model : details(p).model;
  const body = { ...opts, model: p === 'pollinations' ? (process.env.FALLBACK_MODEL || 'openai') : model };
  if (p === 'echo') return { ...(await echo(body)), provider: p };

  let lastErr;
  // NVIDIA: محاولة واحدة لكل موديل — إعادة نفس الموديل البطيء بتاكل مهلتين وبتضيّع الخطوة.
  // Gemini: 429 معناه الحصة اليومية خلصت، فإعادة المحاولة بعد ٤ ثواني بتضيّع وقت وبتفشل زيه.
  const tries = p === 'nvidia' || p === 'gemini' ? 1 : 2;
  for (let n = 1; n <= tries; n++) {
    try {
      const res = p === 'groq' ? await groq(body) : p === 'nvidia' ? await nvidia(body) : p === 'gemini' ? await gemini(body) : p === 'openai-compat' ? await compat(body) : p === 'pollinations' ? await pollinations(body) : await githubModels(body);
      return { ...res, provider: p };
    } catch (err) {
      lastErr = err;
      if (p === 'gemini' && err.status === 429) {
        degraded.add('gemini');
        console.error('  … gemini: الحصة اليومية خلصت (429) — بنكمّل على المسار التاني من غير انتظار');
        break;
      }
      const timedOut = /abort|timeout/i.test(String(err.message || ''));
      const retriable = !timedOut && (err.status === 429 || (err.status >= 500 && err.status < 600) || err.status === undefined);
      if (!retriable || n === tries) break;
      const wait = err.retryAfter ? err.retryAfter * 1000 : n === 1 ? 4000 : 12000;
      console.error(`  … محاولة ${n} فشلت (${err.status || 'شبكة'}): ${String(err.message).slice(0, 90)}. هستنى ${Math.round(wait / 1000)} ثانية`);
      await sleep(wait);
    }
  }
  throw lastErr;
}

// موديلات NVIDIA: القائمة بتتظبط من كتالوج المزوّد نفسه وقت التشغيل، لأن NVIDIA بتشيل موديلات
// من غير إعلان (زي meta/llama-3.3-70b-instruct اللي اتقفل 2026-08-26 ورجّع 410).
// قياس فعلي (٨ ديسمبر): ultra بترد في ~٢٦ ثانية بمخرج كامل، وmistral/kimi/glm بيعلّقوا أكتر من
// ٤٠ ثانية، وlightning بترجع استدلال بس. فالموديلات البطيئة بتتحط آخر القائمة وبتتقفل أول ما تفشل.
const NVIDIA_PREF = (process.env.NVIDIA_MODELS ||
  'nvidia/nemotron-3-ultra-550b-a55b,mistralai/mistral-large-4-1t-a52b')
  .split(',')
  .map((m) => m.trim())
  .filter(Boolean);

const NOT_CHAT = /embed|clip|guard|safety|detector|retriever|translate|calibration|pii|cosmos|riva|omni-30b-a3b-reasoning/i;
let nvidiaCatalogue;
const deadModels = new Set();
const strikes = new Map();

async function nvidiaAvailable() {
  if (nvidiaCatalogue !== undefined) return nvidiaCatalogue;
  try {
    const res = await fetch('https://integrate.api.nvidia.com/v1/models', { headers: { Accept: 'application/json' }, signal: timeoutSignal() });
    if (!res.ok) throw new Error(`models ${res.status}`);
    const data = JSON.parse(await res.text());
    nvidiaCatalogue = new Set((data.data || []).map((m) => m.id).filter((id) => id && !NOT_CHAT.test(id)));
    console.error(`  … NVIDIA عنده ${nvidiaCatalogue.size} موديل دردشة متاح دلوقتي`);
  } catch (err) {
    nvidiaCatalogue = null;
    console.error(`  … مش قدرت أقرا كتالوج NVIDIA (${String(err.message).slice(0, 60)}) — هجرّب القائمة الافتراضية`);
  }
  return nvidiaCatalogue;
}

async function nvidia({ system, user, temperature, maxTokens, model, timeoutMs }) {
  const key = process.env.NVIDIA_API_KEY;
  if (!key) throw new Error('NVIDIA_API_KEY مش موجود');
  const avail = await nvidiaAvailable();
  const wanted = [...new Set([model, ...NVIDIA_PREF].filter(Boolean))];
  // لو الكتالوج اتقرا، بنجرّب بس الموديلات اللي موجودة فعلاً فيه.
  let list = avail && avail.size ? wanted.filter((m) => avail.has(m)) : wanted;
  if (!list.length) list = avail && avail.size ? [...avail].slice(0, 3) : wanted;

  // nemotron بيسرف توكنز استدلال قبل أي مخرج؛ إيقاف التفكير بيخلي الرد يوصل كامل في ~٢٣ ثانية
  // بدل ما ياخد الميزانية كلها في التفكير ويسيب المخرج مقطوع.
  const sysFor = (m) => (/nemotron/i.test(m) ? `${system}\ndetailed thinking off` : system);
  const call = async (m, budget, ms) => {
    const res = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
      signal: timeoutSignal(Math.min(ms || timeoutMs || capFor('nvidia'), capFor('nvidia'))),
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ model: m, temperature, max_tokens: budget, messages: [{ role: 'system', content: sysFor(m) }, { role: 'user', content: user }] }),
    });
    return { res, text: await res.text() };
  };

  let lastErr;
  // الموديل الأول هو الشغّال فعلاً، وبياخد محاولتين متتاليتين قبل ما نغيّر الموديل:
  // التبديل لباقي الكتالوج بيضيّع الخطوة، لأنهم إما بيعلّقوا أو بيرجّعوا استدلال من غير مخرج.
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    if (deadModels.has(m)) continue;
    const attempts = i === 0 ? 2 : 1;
    for (let n = 1; n <= attempts; n++) {
      // المحاولة التانية بميزانية أكبر ووقت أطول: الرد اللي رجع فاضي كان استدلال خد الميزانية
      // كلها قبل ما يبدأ يكتب، فالتقليل بيضمن فشل تاني.
      const budget = n === 1 ? maxTokens : maxTokens * 2;
      let out;
      try {
        out = await call(m, budget, timeoutMs * (n === 1 ? 1 : 1.5));
      } catch (err) {
        const k = (strikes.get(m) || 0) + 1;
        strikes.set(m, k);
        if (k >= 2) deadModels.add(m);
        lastErr = new Error(`${m}: ${String(err.message).slice(0, 50)}`);
        console.error(`  … ${m} معلّق/فشل (${String(err.message).slice(0, 40)}) — محاولة ${n}/${attempts}`);
        degraded.add('nvidia');
        continue;
      }
      const { res, text } = out;
      if (!res.ok) {
        const err = httpErr(res, text);
        lastErr = err;
        if (res.status === 401 || res.status === 403) throw err;
        if (res.status === 404 || res.status === 410) {
          deadModels.add(m);
          console.error(`  … موديل ${m} مش متاح على NVIDIA (${res.status})`);
          break;
        }
        if (res.status === 429) {
          strikes.set(m, (strikes.get(m) || 0) + 1);
          continue;
        }
        throw err;
      }
      const data = parseBody(text);
      const msg = data.choices?.[0]?.message || {};
      // موديلات الاستدلال بتحط جزء من الرد في reasoning_content؛ لو content فاضي فده مش مخرج.
      const content = (msg.content || '').trim();
      const reasoning = (msg.reasoning_content || '').trim();
      if (!content) {
        lastErr = new Error(reasoning ? 'رد استدلال من غير مخرج' : 'رد فاضي');
        console.error(`  … ${m} رجّع ${reasoning ? 'استدلال' : 'رد'} بدون مخرج — محاولة ${n}/${attempts}`);
        degraded.add('nvidia');
        continue;
      }
      return { text: content, model: m, usage: { in: data.usage?.prompt_tokens || 0, out: data.usage?.completion_tokens || 0 } };
    }
  }
  throw lastErr || new Error('NVIDIA: مفيش موديل متاح');
}

async function githubModels({ system, user, temperature, maxTokens, model }) {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error('GITHUB_TOKEN مش موجود');
  const res = await fetch('https://models.github.ai/inference/chat/completions', { signal: timeoutSignal(),
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      model,
      temperature,
      max_tokens: maxTokens,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    }),
  });
  const text = await res.text();
  if (!res.ok) throw httpErr(res, text);
  const data = parseBody(text);
  return {
    text: (data.choices?.[0]?.message?.content || '').trim(),
    usage: { in: data.usage?.prompt_tokens || 0, out: data.usage?.completion_tokens || 0 },
  };
}

function parseBody(text) {
  try {
    return JSON.parse(text);
  } catch {
    const err = new Error(`رد غير متوقع من المزوّد: ${text.slice(0, 80).replace(/\s+/g, ' ')}`);
    err.status = 400; // مش خطأ مؤقت: مفيش فايدة من إعادة المحاولة
    throw err;
  }
}

let lastPollination = 0;
async function pollinations({ system, user, temperature, maxTokens, model }) {
  // الطبقة المجانية بتسمح برد واحد كل ٤٥ ثانية لكل IP — بنمشي على الإيقاع ده بدل ما نتصادم بالحد
  const gap = Number(process.env.POLLINATIONS_GAP_MS || 46000);
  const wait = lastPollination + gap - Date.now();
  if (wait > 0) {
    console.log(`  … إيقاع الطبقة المجانية: هستنى ${Math.round(wait / 1000)} ثانية قبل النداء الجاي`);
    await sleep(wait);
  }
  lastPollination = Date.now();
  const res = await fetch('https://text.pollinations.ai/openai', { signal: timeoutSignal(),
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: model || 'openai',
      temperature,
      max_tokens: maxTokens,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    }),
  });
  const text = await res.text();
  if (!res.ok) throw httpErr(res, text);
  const data = parseBody(text);
  return {
    text: (data.choices?.[0]?.message?.content || '').trim(),
    usage: { in: data.usage?.prompt_tokens || 0, out: data.usage?.completion_tokens || 0 },
  };
}

async function gemini({ system, user, temperature, maxTokens, model, timeoutMs }) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY مش موجود');
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { signal: timeoutSignal(Math.min(timeoutMs || capFor('gemini'), capFor('gemini'))),
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      // Gemini 3 بيصرف توكنز تفكير قبل المخرج؛ بنقفلها عشان الرد يوصل كامل في الميزانية.
      generationConfig: { temperature, maxOutputTokens: maxTokens, thinkingConfig: { thinkingBudget: 0 } },
    }),
  });
  const text = await res.text();
  if (!res.ok) throw httpErr(res, text);
  const data = JSON.parse(text);
  const parts = data.candidates?.[0]?.content?.parts || [];
  return {
    text: parts.map((x) => x.text || '').join('').trim(),
    usage: { in: data.usageMetadata?.promptTokenCount || 0, out: data.usageMetadata?.candidatesTokenCount || 0 },
  };
}

// Groq: نفس شكل OpenAI، موديلات مفتوحة وسريعة، وحصته اليومية مستقلة عن Google.
// ده المسار اللي بيستقبل 429 من Gemini بدل ما النداء يضيع على احتياطي بيرجّع استدلال فاضي.
async function groq({ system, user, temperature, maxTokens, model, timeoutMs }) {
  const key = process.env.GROQ_API_KEY;
  if (!key) throw new Error('GROQ_API_KEY مش موجود');
  // كتالوج Groq بيتغيّر: llama-3.3 اتشال في ٢٠٢٦، فالقائمة بتتجرّب بالترتيب لحد ما واحد يرد.
  // كل موديل مجاني عند Groq له سقف ٨٠٠٠ توكن في الدقيقة لوحده، فالتدوير بينهم بيدي
  // حوالي ٢٢ ألف توكن في الدقيقة بدل ما النداء كله يقع على موديل واحد خلص.
  const list = [...new Set([model, process.env.GROQ_MODEL, 'openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b', 'allam-2-7b'].filter(Boolean))];
  let lastErr;
  for (const m of list) {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      signal: timeoutSignal(Math.min(timeoutMs || capFor('groq'), capFor('groq'))),
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        model: m,
        temperature,
        max_tokens: maxTokens,
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      }),
    });
    const text = await res.text();
    if (!res.ok) {
      lastErr = httpErr(res, text);
      // 429 = الموديل ده خلص سقفه الدقيقة دي؛ 404/400 = مش موجود. الاتنين بنجرب اللي بعدهم.
      if (res.status === 404 || res.status === 400 || res.status === 429) continue;
      throw lastErr;
    }
    const data = JSON.parse(text);
    const content = (data.choices?.[0]?.message?.content || '').trim();
    if (!content) { lastErr = new Error(`Groq (${m}) رجّع رد فاضي`); continue; }
    return { text: content, model: m, usage: { in: data.usage?.prompt_tokens || 0, out: data.usage?.completion_tokens || 0 } };
  }
  throw lastErr || new Error('Groq: مفيش موديل رد');
}

async function compat({ system, user, temperature, maxTokens, model }) {
  const res = await fetch(`${process.env.OPENAI_BASE_URL.replace(/\/$/, '')}/chat/completions`, { signal: timeoutSignal(),
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model, temperature, max_tokens: maxTokens,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    }),
  });
  const text = await res.text();
  if (!res.ok) throw httpErr(res, text);
  const data = JSON.parse(text);
  return {
    text: (data.choices?.[0]?.message?.content || '').trim(),
    usage: { in: data.usage?.prompt_tokens || 0, out: data.usage?.completion_tokens || 0 },
  };
}

function httpErr(res, text) {
  const err = new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
  err.status = res.status;
  const ra = res.headers.get('retry-after');
  if (ra) err.retryAfter = Number(ra);
  // حد الطبقة المجانية بيرجّع 402 مع "Retry after 39s" — بنعامله كتقييد معدّل مش كخطأ نهائي
  if (res.status === 402) {
    err.status = 429;
    const hint = /retry after (\d+)\s*s/i.exec(text);
    if (hint) err.retryAfter = Number(hint[1]) + 3;
  }
  return err;
}

// تشغيل جاف: بيثبت إن التوجيه والتمرير والتجميع شغالين، وبيرجّع نص واضح إنه مش نموذج.
function echo({ user, system }) {
  const ids = [...user.matchAll(/^- ([a-z]+) \| ([^|]+) \| ([^|]+) \|/gm)].map((m) => ({ id: m[1], name: m[2].trim(), role: m[3].trim() }));
  if (/"steps"/.test(user) && ids.length > 5) {
    const pick = [ids[0], ids[6] || ids[1], ids[9] || ids[2], ids[15] || ids[3], ids[16] || ids[4]];
    const steps = pick.map((a, i) => ({
      id: `s${i + 1}`,
      agent: a.id,
      task: `[تشغيل جاف] مهمة ${a.role}`,
      why: 'اختبار مسار التوزيع',
      depends_on: i === 0 ? [] : [`s${i}`],
    }));
    return Promise.resolve({ text: JSON.stringify({ objective: 'اختبار المحرك', audience: 'الفريق', steps }), usage: { in: 0, out: 0 } });
  }
  const head = user.split('\n').filter(Boolean).slice(0, 2).join(' / ');
  return Promise.resolve({
    text: `[تشغيل جاف] ${(system.split('\n')[0] || '').slice(0, 50)}\n\n**المهمة:** ${head.slice(0, 160)}\n\n- الخطوة وصلت كاملة\n- الاعتماديات اتمررت\n- المخرج رجع للتجميع`,
    usage: { in: 0, out: 0 },
  });
}
