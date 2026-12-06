// استكشاف أدوات حقيقية على جيت هاب: بحث في الـ API العام، من غير أي مفتاح مدفوع.
// بيرجّع بيانات فعلية (نجوم، رخصة، آخر تحديث) عشان وكيل الأدوات يقيّم على أرقام مش ذاكرة.

export async function scoutTools(query, { limit = 8 } = {}) {
  const q = String(query || '').trim();
  if (!q) return { query: '', repos: [], note: 'مفيش كلمات بحث' };

  const url = new URL('https://api.github.com/search/repositories');
  url.searchParams.set('q', `${q} stars:>200`);
  url.searchParams.set('sort', 'stars');
  url.searchParams.set('order', 'desc');
  url.searchParams.set('per_page', String(limit));

  const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'midad-company' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

  try {
    const res = await fetch(url, { headers });
    if (!res.ok) return { query: q, repos: [], note: `GitHub API رجّع ${res.status}` };
    const data = await res.json();
    const repos = (data.items || []).map((r) => ({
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
    return { query: q, total: data.total_count || 0, repos };
  } catch (err) {
    return { query: q, repos: [], note: `البحث فشل: ${String(err.message).slice(0, 80)}` };
  }
}

export function toolBlock(t) {
  if (!t || !t.repos?.length) return `نتائج البحث في جيت هاب: ${t?.note || 'مفيش نتائج'}. قول كده صريح ومتخترعش مستودعات.`;
  const rows = t.repos
    .map((r) => `- ${r.full_name} · ★${r.stars} · ${r.language || '—'} · رخصة ${r.license} · آخر تحديث ${r.updated_at} · مشاكل ${r.open_issues}${r.archived ? ' · مؤرشف' : ''}\n  ${r.description}\n  ${r.url}`)
    .join('\n');
  return `نتائج بحث حقيقية من GitHub API عن "${t.query}" (${t.total} نتيجة، دي أعلى ${t.repos.length}):\n${rows}\n\nاستخدم الأرقام دي بس. ممنوع تذكر مستودع مش في القايمة.`;
}
