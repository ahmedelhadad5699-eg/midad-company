// استكشاف أدوات حقيقية على جيت هاب: بحث في الـ API العام، من غير أي مفتاح مدفوع.
// بيرجّع بيانات فعلية (نجوم، رخصة، آخر تحديث) عشان وكيل الأدوات يقيّم على أرقام مش ذاكرة.

export async function scoutTools(query, { limit = 8 } = {}) {
  const raw = String(query || '').trim();
  if (!raw) return { query: '', repos: [], note: 'مفيش كلمات بحث' };

  const terms = raw.replace(/["'()]/g, ' ').split(/\s+/).filter(Boolean);
  const attempts = [
    { q: `${raw} stars:>50 in:name,description,readme`, sort: 'stars', label: raw },
    { q: `${terms.slice(0, 3).join(' ')} in:name,description`, sort: 'stars', label: terms.slice(0, 3).join(' ') },
    { q: `${terms.slice(0, 2).join(' ')} in:name,description`, sort: 'updated', label: terms.slice(0, 2).join(' ') },
  ];
  const fresh = (r) => !r.archived && (!r.updated_at || Date.now() - new Date(r.updated_at).getTime() < 540 * 864e5);

  const seen = new Set();
  const repos = [];
  let usedQuery = raw;
  for (const a of attempts) {
    const batch = await search(a.q, a.sort, limit);
    if (!batch.length) continue;
    if (!repos.length) usedQuery = a.label;
    for (const r of batch) {
      if (seen.has(r.full_name) || !fresh(r)) continue;
      seen.add(r.full_name);
      repos.push(r);
    }
    if (repos.length >= 5) break;
  }

  repos.sort((a, b) => b.stars - a.stars);
  const out = repos.slice(0, limit);
  return { query: usedQuery, total: out.length, repos: out, note: out.length ? undefined : 'مفيش نتائج من GitHub API' };
}

async function search(q, sort, limit) {
  const url = new URL('https://api.github.com/search/repositories');
  url.searchParams.set('q', q);
  url.searchParams.set('sort', sort);
  url.searchParams.set('order', 'desc');
  url.searchParams.set('per_page', String(Math.min(limit, 10)));
  const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'midad-company' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  try {
    const res = await fetch(url, { headers });
    if (!res.ok) return [];
    const data = await res.json();
    return (data.items || []).map((r) => ({
      full_name: r.full_name,
      url: r.html_url,
      stars: r.stargazers_count,
      language: r.language,
      license: r.license?.spdx_id || 'مش واضحة',
      updated_at: (r.pushed_at || '').slice(0, 10),
      open_issues: r.open_issues_count,
      archived: r.archived,
      description: (r.description || '').slice(0, 160),
    }));
  } catch {
    return [];
  }
}

export function toolBlock(t) {
  if (!t || !t.repos?.length) return `نتائج البحث في جيت هاب: ${t?.note || 'مفيش نتائج'}. قول كده صريح ومتخترعش مستودعات.`;
  const rows = t.repos
    .map((r) => `- ${r.full_name} · ★${r.stars} · ${r.language || '—'} · رخصة ${r.license} · آخر تحديث ${r.updated_at} · مشاكل ${r.open_issues}${r.archived ? ' · مؤرشف' : ''}\n  ${r.description}\n  ${r.url}`)
    .join('\n');
  return `نتائج بحث حقيقية من GitHub API عن "${t.query}" (${t.total} نتيجة، دي أعلى ${t.repos.length}):\n${rows}\n\nاستخدم الأرقام دي بس. ممنوع تذكر مستودع مش في القايمة.`;
}
