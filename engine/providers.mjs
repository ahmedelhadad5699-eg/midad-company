// مزوّدات النماذج: كلها مسارات مجانية، من غير كارت.
// github-models  → GITHUB_TOKEN (شغال جوه GitHub Actions بصلاحية models: read)
// pollinations   → مفيش مفتاح خالص (مسار مجاني احتياطي)
// gemini         → GEMINI_API_KEY (Google AI Studio، طبقة مجانية)
// openai-compat  → OPENAI_BASE_URL + OPENAI_API_KEY (أي مزوّد متوافق)
// echo           → تشغيل جاف للاختبار: بيرجّع نص ثابت ومش بيتظاهر إنه نموذج

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function providerInfo() {
  const forced = process.env.PROVIDER || '';
  if (forced) return { name: forced, ...details(forced) };
  if (process.env.GEMINI_API_KEY) return { name: 'gemini', ...details('gemini') };
  if (process.env.GITHUB_TOKEN) return { name: 'github-models', ...details('github-models') };
  if (process.env.OPENAI_API_KEY && process.env.OPENAI_BASE_URL) return { name: 'openai-compat', ...details('openai-compat') };
  return { name: 'echo', ...details('echo') };
}

function details(name) {
  switch (name) {
    case 'github-models':
      return { model: process.env.MODEL || 'openai/gpt-4o-mini', note: 'GitHub Models — مجاني بصلاحية models: read من التوكن' };
    case 'gemini':
      return { model: process.env.MODEL || 'gemini-2.0-flash', note: 'Google AI Studio — طبقة مجانية بمفتاح' };
    case 'pollinations':
      return { model: process.env.MODEL || 'openai', note: 'Pollinations — مجاني من غير مفتاح' };
    case 'openai-compat':
      return { model: process.env.MODEL || 'gpt-4o-mini', note: 'أي مزوّد متوافق مع OpenAI' };
    default:
      return { model: 'echo', note: 'تشغيل جاف: بيتأكد إن المحرك بيمشي، من غير أي نموذج' };
  }
}

export async function callModel(opts) {
  const primary = opts.provider || providerInfo().name;
  try {
    return await attempt(primary, opts);
  } catch (err) {
    const canFallback = primary !== 'pollinations' && process.env.NO_FALLBACK !== '1';
    if (!canFallback) throw err;
    console.error(`  … ${primary} مش شغّال (${String(err.message).slice(0, 70)}). تحويل على المسار المجاني الاحتياطي`);
    const res = await attempt('pollinations', { ...opts, provider: 'pollinations', model: process.env.FALLBACK_MODEL || 'openai' });
    return { ...res, fallback: primary, provider: 'pollinations' };
  }
}

async function attempt(p, opts) {
  const model = opts.model && !opts.fallback ? opts.model : details(p).model;
  const body = { ...opts, model: p === 'pollinations' ? (process.env.FALLBACK_MODEL || 'openai') : model };
  if (p === 'echo') return { ...(await echo(body)), provider: p };

  let lastErr;
  const tries = p === 'pollinations' ? 4 : 3;
  for (let n = 1; n <= tries; n++) {
    try {
      const res = p === 'gemini' ? await gemini(body) : p === 'openai-compat' ? await compat(body) : p === 'pollinations' ? await pollinations(body) : await githubModels(body);
      return { ...res, provider: p };
    } catch (err) {
      lastErr = err;
      const retriable = err.status === 429 || (err.status >= 500 && err.status < 600) || err.status === undefined;
      if (!retriable || n === tries) break;
      const wait = err.retryAfter ? err.retryAfter * 1000 : n === 1 ? 4000 : 12000;
      console.error(`  … محاولة ${n} فشلت (${err.status || 'شبكة'}): ${String(err.message).slice(0, 90)}. هستنى ${Math.round(wait / 1000)} ثانية`);
      await sleep(wait);
    }
  }
  throw lastErr;
}

async function githubModels({ system, user, temperature, maxTokens, model }) {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error('GITHUB_TOKEN مش موجود');
  const res = await fetch('https://models.github.ai/inference/chat/completions', {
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
  const res = await fetch('https://text.pollinations.ai/openai', {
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

async function gemini({ system, user, temperature, maxTokens, model }) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY مش موجود');
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: { temperature, maxOutputTokens: maxTokens },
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

async function compat({ system, user, temperature, maxTokens, model }) {
  const res = await fetch(`${process.env.OPENAI_BASE_URL.replace(/\/$/, '')}/chat/completions`, {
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
