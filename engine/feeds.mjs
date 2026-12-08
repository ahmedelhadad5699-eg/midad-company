// رصد مجاني بالكامل: RSS عام من Google News، من غير مفتاح ولا حساب.
export async function fetchHeadlines(topic = 'الاقتصاد المصري', limit = 8) {
  const url = new URL('https://news.google.com/rss/search');
  url.searchParams.set('q', topic);
  url.searchParams.set('hl', 'ar');
  url.searchParams.set('gl', 'EG');
  url.searchParams.set('ceid', 'EG:ar');
  try {
    // مهلة صريحة: من غيرها النداء بيفضل معلّق ويوقف التشغيلة كلها (حصل مرة وخدت التشغيلة لسقف الـ20 دقيقة).
    const res = await fetch(url, { headers: { 'User-Agent': 'midad-company/2.0' }, signal: AbortSignal.timeout(20000) });
    if (!res.ok) return { topic, items: [], note: `RSS رجّع ${res.status}` };
    const xml = await res.text();
    const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, limit).map((m) => {
      const block = m[1];
      const pick = (tag) => {
        const t = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(block);
        return t ? t[1].replace(/<!\[CDATA\[|\]\]>/g, '').replace(/<[^>]+>/g, '').trim() : '';
      };
      return { title: pick('title'), date: pick('pubDate'), source: pick('source') };
    }).filter((x) => x.title);
    return { topic, items, note: items.length ? undefined : 'مفيش عناوين' };
  } catch (err) {
    return { topic, items: [], note: `الرصد فشل: ${String(err.message).slice(0, 60)}` };
  }
}

export function feedBlock(f) {
  if (!f?.items?.length) return `رصد المصادر: ${f?.note || 'مفيش عناوين'}. قول كده صريح ومتخترعش أخبار.`;
  return `آخر عناوين من المصادر (${f.topic}) — دي بيانات حقيقية وقت التشغيل:\n${f.items.map((x, i) => `${i + 1}. ${x.title}${x.date ? ` — ${x.date}` : ''}`).join('\n')}\n\nاستخدم العناوين دي كخامة بحث. ممنوع تخترع خبر أو رقم مش موجود فيها.`;
}

// رصد مباشر من سجل المصادر الرسمية: بنقرا صفحات الجهات نفسها (مش أخبار عنها).
// كل حاجة بتيجي من الصفحة نفسها — لو الصفحة ما فتحتش، بنقول كده ومش بنخترع.
const TITLE_RE = /<title[^>]*>([\s\S]{3,180}?)<\/title>/gi;
const LINK_RE = /<a[^>]+href="([^"]+)"[^>]*>([\s\S]{4,160}?)<\/a>/gi;
const clean = (t) => t.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

export async function fetchOfficial(registry, limit = 8) {
  const sources = (registry?.sources || []).slice(0, 4);
  const out = [];
  await Promise.all(sources.map(async (s) => {
    try {
      const res = await fetch(s.url, {
        headers: { 'User-Agent': 'midad-company/2.0 (+github actions)' },
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) { out.push({ id: s.id, name: s.name_ar, url: s.url, error: `HTTP ${res.status}`, items: [] }); return; }
      const html = await res.text();
      const items = [];
      for (const m of html.matchAll(LINK_RE)) {
        const text = clean(m[2]);
        if (text.length < 18 || items.length >= limit) continue;
        if (items.some((x) => x.title === text)) continue;
        items.push({ title: text, href: m[1].startsWith('http') ? m[1] : new URL(m[1], s.url).toString() });
      }
      out.push({ id: s.id, name: s.name_ar, url: s.url, items });
    } catch (err) {
      out.push({ id: s.id, name: s.name_ar, url: s.url, error: String(err.message).slice(0, 60), items: [] });
    }
  }));
  const ok = out.filter((s) => s.items.length);
  return { sources: out, note: ok.length ? undefined : 'مفيش صفحة رسمية فتحت' };
}

export function officialBlock(o) {
  if (!o?.sources?.length) return 'سجل المصادر الرسمية مش متاح في التشغيلة دي. أي رقم من غير سطر «مصدر غير متاح» مرفوض.';
  const body = o.sources
    .map((s) => {
      if (s.error) return `- ${s.name_ar} (${s.url}): الصفحة ما فتحتش (${s.error}) — ممنوع الاستشهاد بيها في التشغيلة دي.`;
      if (!s.items.length) return `- ${s.name_ar} (${s.url}): الصفحة فتحت بس مفيش عناوين مقروءة (محتواها بيتحمّل بجافاسكريبت) — اذكر الجهة والرابط بس، وممنوع تخترع رقم منها.`;
      const items = s.items.slice(0, 5).map((i) => `   · ${i.title} — ${i.href}`).join('\n');
      return `- ${s.name_ar} (${s.url}) — عناوين من الصفحة نفسها دلوقتي:\n${items}`;
    })
    .join('\n');
  return `رصد رسمي مباشر من صفحات الجهات (بيانات حقيقية وقت التشغيلة):\n${body}\n\nالاستشهاد لازم يكون برابط من اللي فوق أو بسطر «مصدر غير متاح». ممنوع تخترع رابط أو رقم.`;
}
