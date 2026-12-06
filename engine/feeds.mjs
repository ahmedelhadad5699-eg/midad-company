// رصد مجاني بالكامل: RSS عام من Google News، من غير مفتاح ولا حساب.
export async function fetchHeadlines(topic = 'الاقتصاد المصري', limit = 8) {
  const url = new URL('https://news.google.com/rss/search');
  url.searchParams.set('q', topic);
  url.searchParams.set('hl', 'ar');
  url.searchParams.set('gl', 'EG');
  url.searchParams.set('ceid', 'EG:ar');
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'midad-company/2.0' } });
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
