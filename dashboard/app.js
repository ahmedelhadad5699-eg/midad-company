/* ================= شركة مِداد — تطبيق اللوحة ================= */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const view = $('#view');
const S = { org: null, agents: [], latest: {}, runs: [], stats: null, jobs: [], memory: { entries: [] }, cache: new Map() };

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const num = (n) => Number(n || 0).toLocaleString('en-US');
const secs = (n) => (n >= 60 ? `${Math.floor(n / 60)}:${String(Math.round(n % 60)).padStart(2, '0')}` : `${Math.round(n)}s`);
const hueOf = (teamId) => (S.org?.teams.find((t) => t.id === teamId)?.hue) || '#E9B44C';

function dateAr(iso) {
  return new Intl.DateTimeFormat('ar-EG-u-nu-latn', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}

async function getJSON(path) {
  if (S.cache.has(path)) return S.cache.get(path);
  const res = await fetch(path, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${res.status} ${path}`);
  const data = await res.json();
  S.cache.set(path, data);
  return data;
}

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 2400);
}

/* ---------- ماركداون صغير ---------- */
function md(src) {
  const inline = (s) => esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  const lines = String(src || '').replace(/\r/g, '').split('\n');
  const out = [];
  let list = null;
  const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t) { close(); continue; }
    if (/^\|/.test(t) && i + 1 < lines.length && /^\|[\s:|-]+\|?$/.test(lines[i + 1].trim())) {
      close();
      const cells = (row) => row.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const head = cells(t);
      i += 2;
      const body = [];
      while (i < lines.length && /^\|/.test(lines[i].trim())) { body.push(cells(lines[i])); i++; }
      out.push(`<table><thead><tr>${head.map((h) => `<th>${inline(h)}</th>`).join('')}</tr></thead><tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
      continue;
    }
    const h = t.match(/^(#{1,4})\s+(.*)$/);
    if (h) { close(); const lv = Math.min(h[1].length + 1, 4); out.push(`<h${lv}>${inline(h[2])}</h${lv}>`); continue; }
    if (/^(---|\*\*\*|___)$/.test(t)) { close(); out.push('<hr>'); continue; }
    if (/^>\s?/.test(t)) { close(); out.push(`<blockquote>${inline(t.replace(/^>\s?/, ''))}</blockquote>`); continue; }
    const ul = t.match(/^[-*•]\s+(.*)$/);
    const ol = t.match(/^\d+[.)]\s+(.*)$/);
    if (ul || ol) {
      const kind = ul ? 'ul' : 'ol';
      if (list !== kind) { close(); out.push(`<${kind}>`); list = kind; }
      out.push(`<li>${inline((ul || ol)[1])}</li>`);
      continue;
    }
    close();
    out.push(`<p>${inline(t)}</p>`);
  }
  close();
  return out.join('');
}

/* ---------- مكوّنات ---------- */
const agentChip = (a) => `
  <button class="agent" data-agent="${a.id}" style="--hue:${hueOf(a.team)}">
    <span class="avatar">${esc(a.name.slice(0, 1))}</span>
    <span class="agent-txt"><span class="agent-name">${esc(a.name)}</span><span class="agent-role">${esc(a.role)}</span></span>
    ${a.runs_used ? `<span class="agent-meta">${a.runs_used}×</span>` : ''}
  </button>`;

const statCard = (value, label, accent = false) => `<div class="stat${accent ? ' accent' : ''}"><b>${value}</b><span>${label}</span></div>`;

function runRow(r) {
  const d = new Date(r.date);
  return `<a class="run-row" href="#/run/${r.id}">
    <span class="run-date">${new Intl.DateTimeFormat('ar-EG-u-nu-latn', { day: '2-digit', month: 'short' }).format(d)}<br>${new Intl.DateTimeFormat('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' }).format(d)}</span>
    <span><span class="run-title">${esc(r.directive)}</span>
      <span class="run-chips">${r.agents.map((a) => `<span class="mini hue" style="--hue:${hueOf(a.team)}">${esc(a.name)} · ${esc(a.team_name)}</span>`).join('')}</span></span>
    <span class="run-nums"><span><b>${secs(r.duration_s)}</b> وقت</span><span><b>${num(r.stats.calls)}</b> نداء</span><span><b>${num(r.stats.words)}</b> كلمة</span></span>
  </a>`;
}

/* ---------- نظرة عامة ---------- */
function viewOverview() {
  const st = S.stats;
  const latest = S.runs[0];
  const avg = st.runs ? Math.round(st.seconds / st.runs) : 0;
  const toolsTeam = S.org.teams.find((t) => t.id === 'tools');

  view.innerHTML = `
  <div class="wrap">
    <section class="hero">
      <div>
        <p class="eyebrow">${num(st.agents)} وكيل · ${num(st.teams)} فرق · محرك واحد</p>
        <h1>شركة كاملة<br /><span class="grad">بتتوجّه بأمر واحد</span></h1>
        <p class="lede">توجيه واحد بيدخل المحرك. المحرك بيقرا الـ ${num(st.agents)} وكيل، بيختار مين يشتغل وبالترتيب إيه،
        بيمرّر مخرج كل وكيل لللي بعده، والقيادة بتسلّم نتيجة واحدة. مجاناً بالكامل، من غير سيرفر ولا كارت.</p>
        <div class="hero-actions">
          ${latest ? `<a class="btn primary" href="#/run/${latest.id}">شوف آخر تشغيلة</a>` : ''}
          <a class="btn" href="#/map">خريطة الشركة</a>
          <a class="btn ghost" href="#/how">إزاي بتشتغل</a>
        </div>
      </div>
      <div class="hero-side">
        <p class="k">آخر توجيه دخل الشركة</p>
        <p class="q">${esc(latest ? latest.directive : 'لسه مفيش تشغيلة')}</p>
        ${latest ? `<div class="row">
          <span>${latest.agents.length} وكلاء</span>
          <span>${new Set(latest.agents.map((a) => a.team)).size} فرق</span>
          <span>${secs(latest.duration_s)}</span>
          <span>${num(latest.stats.words)} كلمة</span>
        </div>` : ''}
      </div>
    </section>

    <div class="stats">
      ${statCard(num(st.agents), 'وكيل بشخصية ودور', true)}
      ${statCard(num(st.teams), 'فرق متخصّصة', true)}
      ${statCard(num((S.jobs || []).length), 'مهمة دورية مجدولة', true)}
      ${statCard(num(st.runs), 'تشغيلة محفوظة')}
      ${statCard(num(st.calls), 'نداء نموذج')}
      ${statCard(num(st.words), 'كلمة مكتوبة')}
    </div>

    <section class="section">
      <div class="section-head"><h2><span class="idx">النمو</span> حجم الشركة</h2><p>كل فريق بعدد وكلائه. الشركة كبرت من ١٨ وكيل في ٦ فرق لـ ${num(st.agents)} وكيل في ${num(st.teams)} فرق.</p></div>
      <div class="growth">
        ${S.org.teams.map((t) => {
          const n = S.agents.filter((a) => a.team === t.id).length;
          return `<div class="grow-row" style="--hue:${t.hue}">
            <span class="grow-name">${esc(t.name_ar)}</span>
            <span class="grow-bar"><i style="width:${(n / 6) * 100}%"></i></span>
            <span class="grow-n mono">${num(n)}</span>
          </div>`;
        }).join('')}
      </div>
    </section>

    <section class="section">
      <div class="section-head"><h2><span class="idx">01</span> مسار التوجيه</h2><p>ثلاث مراحل ثابتة في كل تشغيلة، من الأمر الواحد للتسليم الواحد.</p></div>
      <div class="pipeline">
        <div class="pipe"><div class="n">١</div><h3>توزيع</h3><p>المحرك بيقرا الـ ${num(st.agents)} وكيل والتوجيه، ويرجّع خطة: مين يشتغل، بترتيب إيه، ومين بيعتمد على مين.</p></div>
        <div class="pipe"><div class="n">٢</div><h3>تنفيذ</h3><p>كل وكيل بياخد التوجيه ومهمته ومخرجات اللي قبله، وبيسلّم مخرجه النهائي بس — من غير مقدمات.</p></div>
        <div class="pipe"><div class="n">٣</div><h3>تجميع</h3><p>القيادة بتقرا شغل الفريق كله وتسلّم نتيجة واحدة: القرار، اللي هيتعمل، الأرقام، والخطر.</p></div>
      </div>
    </section>

    <section class="section">
      <div class="section-head"><h2><span class="idx">بوابة</span> مدير الفريق</h2><p>كل مخرج بيعدي على مدير الفريق قبل ما يتسلّم. المدير بيقبل أو يرجّع بمشكلة مسمّاة، والإرجاع محدود وبيتعدّ.</p></div>
      <div class="gate-sum">
        ${gateCell(num(st.send_backs || 0), 'إرجاع من المدير')}
        ${gateCell(num(st.reviews || 0), 'مراجعة اتعملت')}
        ${gateCell(st.reviews ? Math.round(((st.reviews_passed || 0) / st.reviews) * 100) + '%' : '—', 'نسبة القبول')}
        ${gateCell(num(st.unsourced_notes || 0), 'بند «مصدر غير متاح»')}
      </div>
      ${(st.recent_reviews || []).length ? `<div class="reviews">
        ${st.recent_reviews.slice(0, 6).map((rv) => `<a class="review" href="#/run/${esc(rv.run)}">
          <span class="rv-m">${esc(rv.manager || 'مدير')}</span>
          <span class="rv-s">رجّع شغل ${esc(rv.step)} · محاولة ${num(rv.attempt)}</span>
          <span class="rv-p">${esc(rv.problem)}</span>
        </a>`).join('')}
      </div>` : ''}
    </section>

    ${toolsTeam ? `<section class="section">
      <div class="section-head"><h2><span class="idx">02</span> فريق الأدوات</h2><p>مسؤول عن البحث في جيت هاب، وتقييم المستودعات، وتوظيفها جوه الشركة — ببيانات حقيقية من GitHub API، مش تخمين.</p></div>
      <div class="team" style="--hue:${toolsTeam.hue}">
        <div class="team-head"><span class="team-name"><i></i>${esc(toolsTeam.name_ar)}</span><span class="team-count">${num(S.agents.filter((a) => a.team === 'tools').length)} وكلاء</span><span class="team-mission">${esc(toolsTeam.mission)}</span></div>
        <div class="agents">${S.agents.filter((a) => a.team === 'tools').map(agentChip).join('')}</div>
      </div>
    </section>` : ''}

    <section class="section">
      <div class="section-head"><h2><span class="idx">03</span> المهام الدورية</h2><a class="btn sm ghost" href="#/jobs">كل المهام</a></div>
      <div class="runs">${(S.jobs || []).map(jobCard).join('') || '<div class="empty">مفيش مهام معرّفة.</div>'}</div>
    </section>

    <section class="section">
      <div class="section-head"><h2><span class="idx">04</span> الفرق</h2><p>اضغط على أي وكيل تشوف دوره وتعليماته الكاملة.</p></div>
      <div class="agents" style="grid-template-columns:repeat(3,minmax(0,1fr))">
        ${S.org.teams.filter((t) => t.id !== 'tools').map((t) => {
          const list = S.agents.filter((a) => a.team === t.id);
          return `<div class="team" style="--hue:${t.hue}">
            <div class="team-head"><span class="team-name"><i></i>${esc(t.name_ar)}</span><span class="team-count">${num(list.length)} وكلاء</span></div>
            <p style="font-size:12px;color:var(--dim);line-height:1.7;margin-bottom:12px">${esc(t.mission)}</p>
            <div style="display:flex;flex-direction:column;gap:6px">${list.map(agentChip).join('')}</div>
          </div>`;
        }).join('')}
      </div>
    </section>

    <section class="section">
      <div class="section-head"><h2><span class="idx">05</span> آخر التشغيلات</h2><a class="btn sm ghost" href="#/runs">كل التشغيلات</a></div>
      <div class="runs">${S.runs.slice(0, 4).map(runRow).join('') || '<div class="empty">لسه مفيش تشغيلات محفوظة.</div>'}</div>
    </section>
  </div>`;
  wire();
}

/* ---------- الخريطة ---------- */
function viewMap() {
  view.innerHTML = `
  <div class="wrap">
    <section class="section" style="padding-top:34px">
      <div class="section-head"><h2><span class="idx">الخريطة</span> شركة مِداد</h2><p>محرك واحد، وسبع فرق حواليه. كل وكيل ماسك جزء محدد، ومخرجاته مكتوبة قبل ما يشتغل.</p></div>
      <div class="orgchart">
        <div class="engine">
          <span class="pulse"></span>
          <div><strong>المحرك</strong><p>بياخد توجيه واحد، يوزّع، يمرّر، ويجمّع</p></div>
          <span class="tag">directive → result</span>
        </div>
        ${S.org.teams.map((t) => {
          const list = S.agents.filter((a) => a.team === t.id);
          return `<section class="team" style="--hue:${t.hue}">
            <div class="team-head">
              <span class="team-name"><i></i>${esc(t.name_ar)}</span>
              <span class="team-count">${num(list.length)} وكلاء</span>
              <span class="team-mission">${esc(t.mission)}</span>
            </div>
            <div class="agents">${list.map(agentChip).join('')}</div>
          </section>`;
        }).join('')}
      </div>
    </section>
  </div>`;
  wire();
}

/* ---------- التشغيلات ---------- */
function gateCell(v, label) {
  return `<div class="gate-cell"><strong class="mono">${v}</strong><span>${esc(label)}</span></div>`;
}

async function viewGate() {
  const st = S.stats || {};
  const rows = st.all_send_backs || [];
  const byManager = new Map();
  for (const r of rows) byManager.set(r.manager || '—', (byManager.get(r.manager || '—') || 0) + 1);
  const top = [...byManager.entries()].sort((a, b) => b[1] - a[1]);
  view.innerHTML = `
  <div class="wrap">
    <section class="section" style="padding-top:30px">
      <p class="eyebrow">جودة · ${num(rows.length)} إرجاع مسجّل</p>
      <h1 style="font-size:clamp(24px,4vw,34px)">بوابة مديري الفرق</h1>
      <p style="color:var(--dim);max-width:70ch;margin-top:10px">كل مخرج بيمر على مدير فريقه قبل التسليم. المدير بيقبل أو يرجّع بمشكلة مسمّاة، وكل إرجاع هنا مسجّل من تشغيلة حقيقية.</p>
      <div class="gate-sum" style="margin-top:22px">
        ${gateCell(num(st.send_backs || 0), 'إرجاع')}
        ${gateCell(num(st.reviews || 0), 'مراجعة')}
        ${gateCell(st.reviews ? Math.round(((st.reviews_passed || 0) / st.reviews) * 100) + '%' : '—', 'نسبة القبول')}
        ${gateCell(num(top.length), 'مدير شارك')}
      </div>
    </section>
    ${top.length ? `<section class="section">
      <div class="section-head"><h2><span class="idx">01</span> أكتر مديرين بيرجّعوا</h2><p>عدد الإرجاعات لكل مدير عبر كل التشغيلات.</p></div>
      <div class="reviews">
        ${top.map(([m, n]) => `<div class="review mgr"><span class="rv-m">${esc(m)}</span><span class="rv-n mono">${num(n)}</span></div>`).join('')}
      </div>
    </section>` : ''}
    <section class="section">
      <div class="section-head"><h2><span class="idx">02</span> كل الإرجاعات</h2><p>بالمشكلة اللي قالها المدير، والأحدث فوق.</p></div>
      <div class="reviews">
        ${rows.map((rv) => `<a class="review" href="#/run/${esc(rv.run)}">
          <span class="rv-m">${esc(rv.manager || 'مدير')}</span>
          <span class="rv-s">${esc(rv.step)} · محاولة ${num(rv.attempt)} · ${esc(dateAr(rv.at))}</span>
          <span class="rv-p">${esc(rv.problem)}${rv.fix ? ` — المطلوب: ${esc(rv.fix)}` : ''}</span>
        </a>`).join('') || '<div class="empty">مفيش إرجاعات مسجّلة.</div>'}
      </div>
    </section>
  </div>`;
  wire();
}

async function viewSources() {
  view.innerHTML = `<div class="wrap"><section class="section" style="padding-top:34px"><div class="skeleton" style="width:40%"></div></section></div>`;
  let src;
  try { src = await getJSON('data/sources.json'); } catch { src = { sources: [], not_verified: [] }; }
  view.innerHTML = `
  <div class="wrap">
    <section class="section" style="padding-top:30px">
      <p class="eyebrow">سجل رسمي · اتأكد ${esc(src.updated || '—')}</p>
      <h1 style="font-size:clamp(24px,4vw,34px)">مصادر الشركة الرسمية</h1>
      <p style="color:var(--dim);max-width:70ch;margin-top:10px">فرق الرصد والبحث بتبدأ من هنا، مش من العناوين. أي رقم مش من السجل ده بيتكتب جنبه «مصدر غير متاح» — ومحدش بيخترعه.</p>
    </section>
    <section class="section">
      <div class="section-head"><h2><span class="idx">01</span> متأكد منها</h2><p>${num((src.sources || []).length)} جهة، كل رابط اتفتح فعلاً.</p></div>
      <div class="src-list">
        ${(src.sources || []).map((x) => `<article class="src">
          <div class="src-top"><strong>${esc(x.name_ar)}</strong><span class="badge ok">متأكد</span></div>
          <a class="src-url mono" href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.url)}</a>
          <p>${esc(x.publishes)}</p>
          <div class="src-meta"><span>${esc(x.cadence || '')}</span>${(x.use_for || []).map((u) => `<span class="mini">${esc(u)}</span>`).join('')}</div>
        </article>`).join('')}
      </div>
    </section>
    <section class="section">
      <div class="section-head"><h2><span class="idx">02</span> مش متأكد منها</h2><p>ممنوع الاستشهاد بيها لحد ما تفتح وتتأكد.</p></div>
      <div class="src-list">
        ${(src.not_verified || []).map((x) => `<article class="src bad">
          <div class="src-top"><strong>${esc(x.name_ar)}</strong><span class="badge bad">غير متاح</span></div>
          <span class="src-url mono">${esc(x.url)}</span>
          <p>${esc(x.why)}</p>
        </article>`).join('') || '<div class="empty">مفيش.</div>'}
      </div>
    </section>
  </div>`;
  wire();
}

function viewRuns() {
  view.innerHTML = `
  <div class="wrap">
    <section class="section" style="padding-top:34px">
      <div class="section-head"><h2><span class="idx">${num(S.runs.length)}</span> التشغيلات</h2><p>كل تشغيلة محفوظة بالكامل: التوجيه، توزيع المحرك، مخرج كل وكيل، والتسليم النهائي.</p></div>
      <div class="runs">${S.runs.map(runRow).join('') || '<div class="empty">لسه مفيش تشغيلات محفوظة. أول توجيه بيتشغّل من صفحة Actions في المستودع.</div>'}</div>
    </section>
  </div>`;
}

/* ---------- تفاصيل تشغيلة ---------- */
async function viewRun(id) {
  view.innerHTML = `<div class="wrap"><section class="section" style="padding-top:34px"><div class="skeleton" style="width:40%;margin-bottom:12px"></div><div class="skeleton" style="width:70%"></div></section></div>`;
  let r;
  try { r = await getJSON(`data/runs/${id}.json`); }
  catch { view.innerHTML = `<div class="wrap"><div class="empty">مش لاقي التشغيلة دي.</div></div>`; return; }

  const nameOf = Object.fromEntries(r.steps.map((s) => [s.id, s.name]));
  view.innerHTML = `
  <div class="wrap">
    <section class="section" style="padding-top:26px">
      <a class="backlink" href="#/runs">→ كل التشغيلات</a>
      <div class="run-head">
        <p class="eyebrow">${esc(dateAr(r.finished_at))} · ${esc(r.provider_actual || r.provider)}</p>
        <h1>${esc(r.objective || r.headline || 'تشغيلة')}</h1>
        <div class="directive">${esc(r.directive)}</div>
        <div class="run-meta">
          <span class="k">الجمهور <b>${esc(r.audience || '—')}</b></span>
          <span class="k">الوكلاء <b>${num(r.steps.length)}</b></span>
          <span class="k">الفرق <b>${num(new Set(r.steps.map((s) => s.team)).size)}</b></span>
          <span class="k">الوقت <b>${secs(r.duration_s)}</b></span>
          <span class="k">النداءات <b>${num(r.stats.calls)}</b></span>
          <span class="k">التوكن <b>${num(r.stats.tokens_in + r.stats.tokens_out)}</b></span>
          <span class="k">إرجاع المدير <b>${num(r.stats.send_backs || 0)}</b></span>
          <span class="k">مصادر ناقصة <b>${num(r.stats.unsourced_notes || 0)}</b></span>
        </div>
      </div>
    </section>

    ${(r.steps.some((s) => (s.reviews || []).length)) ? `<section class="section">
      <div class="section-head"><h2><span class="idx">00</span> بوابة المدير</h2><p>${num(r.stats.send_backs || 0)} إرجاع قبل التسليم. كل مخرج عدّى على مدير فريقه.</p></div>
      <div class="gate-sum">
        ${gateCell(num(r.stats.send_backs || 0), 'إرجاع')}
        ${gateCell(num(r.steps.reduce((n, s) => n + (s.reviews || []).filter((v) => v.verdict === 'pass').length, 0)), 'قبول')}
        ${gateCell(num(new Set(r.steps.flatMap((s) => (s.reviews || []).map((v) => v.manager).filter(Boolean))).size), 'مدير شارك')}
        ${gateCell(num(r.stats.unsourced_notes || 0), 'مصدر غير متاح')}
      </div>
    </section>` : ''}

    <section class="section">
      <div class="section-head"><h2><span class="idx">01</span> مسار الشغل</h2><button class="btn sm" id="play">شغّل المسار</button></div>
      <div class="track" id="track">
        ${r.steps.map((s, i) => `${i ? '<span class="arrow">←</span>' : ''}
          <div class="node" data-step="${s.id}" style="--hue:${hueOf(s.team)}">
            <div class="nm">${esc(s.name)} <span class="mini hue" style="--hue:${hueOf(s.team)}">${esc(s.team_name)}</span></div>
            <div class="rl">${esc(s.role)}</div>
            <div class="ms">${(s.ms / 1000).toFixed(1)}s${s.depends_on?.length ? ' · بعد ' + s.depends_on.map((d) => nameOf[d] || d).join('، ') : ' · البداية'}</div>
          </div>`).join('')}
        <span class="arrow">←</span>
        <div class="node" style="--hue:${hueOf('lead')}"><div class="nm">التسليم</div><div class="rl">نتيجة واحدة مجمّعة</div><div class="ms">القيادة</div></div>
      </div>
    </section>

    <section class="section">
      <div class="section-head"><h2><span class="idx">02</span> مخرج كل وكيل</h2><p>اللي كل وكيل سلّمه فعلاً، بالترتيب اللي اشتغل بيه.</p></div>
      <div id="steps">
        ${r.steps.map((s, i) => `
        <article class="step" data-step="${s.id}" style="--hue:${hueOf(s.team)}">
          <div class="step-head">
            <span class="step-n">${i + 1}</span>
            <span class="step-t"><span class="ttl">${esc(s.name)} <span class="mini hue" style="--hue:${hueOf(s.team)}">${esc(s.team_name)}</span> <span style="font-size:11.5px;color:var(--dim-2);font-weight:400">${esc(s.role)}</span></span>
              <span class="task">${esc(s.task)}</span></span>
            <span class="step-ms">${(s.ms / 1000).toFixed(1)}s${s.attempts > 1 ? ` <span class="gate-badge" title="المدير رجّع الشغل">↺ ${s.attempts - 1}</span>` : ''}</span>
          </div>
          <div class="step-body">
            ${s.why ? `<p class="why">${esc(s.why)}</p>` : ''}
            ${(s.reviews || []).length ? `<div class="gate">
              <p class="tagline">بوابة المدير</p>
              ${s.reviews.map((rv) => `<div class="gate-row ${rv.verdict === 'pass' ? 'ok' : 'back'}">
                <span class="gate-v">${rv.verdict === 'pass' ? 'قبل' : 'رجّع'}</span>
                <span class="gate-t">${rv.manager ? esc(rv.manager) : 'بدون مراجعة'} · محاولة ${num(rv.attempt)}${rv.skipped ? ` · ${esc(rv.skipped)}` : ''}${rv.problem ? ` — ${esc(rv.problem)}` : ''}${rv.fix ? ` · المطلوب: ${esc(rv.fix)}` : ''}</span>
              </div>`).join('')}
            </div>` : ''}
            ${s.output_note ? `<p class="why" style="color:var(--amber-2)">${esc(s.output_note)}</p>` : ''}
            ${s.official ? `<p class="tagline" style="margin-top:14px">رصد رسمي وقت التشغيلة</p><div class="out-list">${s.official.map((o) => `<span>${esc(o.name)} · ${o.error ? 'ما فتحتش' : num(o.count) + ' عنوان'}</span>`).join('')}</div>` : ''}
            ${s.tool_data ? `<p class="tagline" style="margin-top:14px">بيانات حقيقية من GitHub</p><div class="out-list">${s.tool_data.repos.slice(0, 6).map((x) => `<span>${esc(x.full_name)} · ★${num(x.stars)}</span>`).join('')}</div>` : ''}
            <div class="md">${md(s.output)}</div>
          </div>
        </article>`).join('')}
      </div>
    </section>

    <section class="section">
      <div class="section-head"><h2><span class="idx">03</span> التسليم</h2><p>النتيجة الواحدة اللي وصلت لصاحب الشركة.</p></div>
      <article class="deliver">
        <div class="deliver-head">
          <span class="avatar" style="--hue:${hueOf('lead')}">${esc((r.final.name || 'س').slice(0, 1))}</span>
          <div class="who"><strong>${esc(r.final.name)}</strong><em>${esc(r.final.role)}</em></div>
          <span class="badge">النتيجة المجمّعة</span>
        </div>
        <div class="md">${md(r.final.output)}</div>
      </article>
    </section>
  </div>`;
  wire();

  $$('.step').forEach((el) => el.querySelector('.step-head').addEventListener('click', () => el.classList.toggle('open')));
  $$('.node[data-step]').forEach((n) => n.addEventListener('click', () => {
    const step = $(`.step[data-step="${n.dataset.step}"]`);
    if (step) { step.classList.add('open'); step.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
  }));
  $('#play')?.addEventListener('click', () => playRun());
}

function playRun() {
  const nodes = $$('.node[data-step]');
  nodes.forEach((n) => n.classList.remove('lit'));
  const per = Math.max(380, Math.min(1200, 6000 / Math.max(nodes.length, 1)));
  nodes.forEach((n, i) => setTimeout(() => n.classList.add('lit'), 260 + i * per));
}

/* ---------- المهام الدورية ---------- */
function jobCard(j) {
  return `<div class="team" style="--hue:#E9B44C">
    <div class="team-head">
      <span class="team-name"><i></i>${esc(j.name)}</span>
      <span class="team-count mono">${esc(j.cadence)}</span>
      <span class="team-mission mono" style="font-size:11px;color:var(--dim-2);direction:ltr">${esc(j.cron)}</span>
    </div>
    <p style="font-size:13px;color:var(--txt-2);line-height:1.8;margin-bottom:12px">${esc(j.directive)}</p>
    <div class="run-chips">
      ${j.last ? `<a class="mini hue" style="--hue:#3DDC97" href="#/run/${j.last.id}">آخر تشغيل · ${esc(dateAr(j.last.at))}</a>` : '<span class="mini">لسه ما اشتغلتش</span>'}
      <span class="mini">${num(j.count)} تشغيل</span>
      <span class="mini mono">${esc(j.id)}</span>
    </div>
  </div>`;
}

function viewJobs() {
  view.innerHTML = `
  <div class="wrap">
    <section class="section" style="padding-top:34px">
      <div class="section-head"><h2><span class="idx">${num(S.jobs.length)}</span> المهام الدورية</h2><p>الشركة بتشتغل لوحدها على مواعيد: كل مهمة ليها أمر ثابت، بتتنفّذ في GitHub Actions، وبتسيب أثرها في التشغيلات والذاكرة.</p></div>
      <div class="runs">${S.jobs.map(jobCard).join('') || '<div class="empty">مفيش مهام معرّفة.</div>'}</div>
      <div class="section-head" style="margin-top:34px"><h2><span class="idx">جدولة</span> إزاي بتتنفّذ</h2><p>جدولة GitHub Actions مجانية للمستودعات العامة. المهمة اليومية الساعة ٨ الصبح بتوقيت القاهرة، والبحث الساعة ٤ العصر، ورصد الأدوات كل اتنين.</p></div>
    </section>
  </div>`;
}

/* ---------- الذاكرة ---------- */
function viewMemory() {
  const mem = S.memory || { entries: [] };
  view.innerHTML = `
  <div class="wrap">
    <section class="section" style="padding-top:34px">
      <div class="section-head"><h2><span class="idx">${num(mem.entries.length)}</span> ذاكرة الشركة</h2><p>كل تشغيلة بتسيب قرار وبند مفتوح. التشغيلة الجديدة بتقرا اللي قبلها قبل ما توزّع الشغل، فالشركة بتبني مش بتبدأ من الصفر.</p></div>
      ${mem.entries.length ? `<div class="runs">${mem.entries.map((e) => `
        <div class="run-row" style="grid-template-columns:110px 1fr auto;cursor:default">
          <span class="run-date">${esc(dateAr(e.at))}${e.job ? `<br><span class="mini" style="margin-top:6px;display:inline-block">${esc(e.job.name || e.job)}</span>` : ''}</span>
          <span>
            <span class="run-title">${esc(e.objective || e.directive)}</span>
            ${(e.decisions || []).length ? `<span style="display:block;font-size:12.5px;color:var(--txt-2);margin-top:6px">القرار: ${esc((e.decisions || []).join(' · '))}</span>` : ''}
            ${(e.open || []).length ? `<span style="display:block;font-size:12px;color:var(--dim);margin-top:4px">مفتوح: ${esc((e.open || []).join(' · '))}</span>` : ''}
            <span class="run-chips" style="margin-top:8px">${(e.teams || []).map((t) => `<span class="mini">${esc(t)}</span>`).join('')}</span>
          </span>
          <a class="mini" href="#/run/${e.run}">التشغيلة ←</a>
        </div>`).join('')}</div>`
      : '<div class="empty">الذاكرة فاضية: أول تشغيلة بتكتب أول سطر فيها.</div>'}
      ${mem.topics?.length ? `<div class="section-head" style="margin-top:34px"><h2><span class="idx">${num(mem.topics.length)}</span> مواضيع اتغطت</h2><p>المواضيع دي متسجلة عشان محدش يعيد نفس الزاوية.</p></div><div class="out-list">${mem.topics.slice(0, 24).map((t) => `<span>${esc(t)}</span>`).join('')}</div>` : ''}
    </section>
  </div>`;
}

/* ---------- كيف بتشتغل ---------- */
function viewHow() {
  view.innerHTML = `
  <div class="wrap">
    <section class="section" style="padding-top:34px">
      <div class="section-head"><h2><span class="idx">كيف</span> إزاي الشركة بتشتغل</h2><p>القواعد مش نصايح في برومبت — دي شروط مكتوبة في المحرك، والخطة بتترفض لو خالفتها.</p></div>
      <div class="pipeline" style="grid-template-columns:repeat(2,minmax(0,1fr))">
        <div class="pipe"><div class="n">١</div><h3>الخطة</h3><p>المحرك بيقرا الـ ${num(S.stats.agents)} وكيل بمعرّفاتهم وأدوارهم ومخرجاتهم، ويرجّع JSON: هدف، جمهور، وخطوات.</p></div>
        <div class="pipe"><div class="n">٢</div><h3>القواعد</h3><p>من ٤ لـ ٧ خطوات · ٣ فرق مختلفة على الأقل · ممنوع نفس الوكيل مرتين · ممنوع خطوة من غير سبب · الاعتماديات بتترتب قبل التنفيذ.</p></div>
        <div class="pipe"><div class="n">٣</div><h3>التمرير</h3><p>كل وكيل بياخد التوجيه، هدف المهمة، مخرجات الخطوات اللي بيعتمد عليها بالنص، ولمحة عن باقي الشغل.</p></div>
        <div class="pipe"><div class="n">٤</div><h3>أدوات حقيقية</h3><p>لما التوجيه يحتاج أداة أو مستودع، فريق الأدوات بياخد نتائج بحث فعلية من GitHub API (نجوم، رخصة، آخر تحديث) قبل ما يقيّم.</p></div>
      </div>
    </section>

    <section class="section">
      <div class="section-head"><h2><span class="idx">تكلفة</span> المسارات المجانية</h2><p>مفيش كارت ولا اشتراك في أي مسار.</p></div>
      <div class="md">
        <table>
          <thead><tr><th>المسار</th><th>محتاج إيه</th><th>التكلفة</th></tr></thead>
          <tbody>
            <tr><td><strong>GitHub Actions</strong></td><td>مفيش أي مفتاح — التوكن بيتولّد لوحده</td><td>مجاني للمستودعات العامة</td></tr>
            <tr><td><strong>Pollinations</strong> (احتياطي تلقائي)</td><td>مفيش مفتاح ولا تسجيل</td><td>مجاني، برد واحد كل ٤٥ ثانية</td></tr>
            <tr><td><strong>Google AI Studio</strong></td><td>مفتاح من طبقة مجانية</td><td>مجاني بحدود</td></tr>
            <tr><td><strong>GitHub API</strong> (بحث المستودعات)</td><td>مفيش مفتاح للبحث العام</td><td>مجاني بحد ٦٠ طلب/ساعة</td></tr>
          </tbody>
        </table>
        <h3>حدود بصراحة</h3>
        <ul>
          <li>المسار الاحتياطي بيشتغل بإيقاع ٤٥ ثانية بين كل نداء، فالتشغيلة بتاخد دقايق مش ثواني.</li>
          <li>التسليم نص، مش تنفيذ: الوكلاء بيسلّموا خطط وسكريبتات وقرارات، والتنفيذ بيتنفّذ بمراجعة.</li>
          <li>كل تشغيلة بتتخزن في المستودع نفسه، عشان اللوحة تشتغل من غير قاعدة بيانات.</li>
        </ul>
      </div>
    </section>
  </div>`;
}

/* ---------- لوحة الوكيل ---------- */
function openAgent(id) {
  const a = S.agents.find((x) => x.id === id);
  if (!a) return;
  const latest = S.latest[id];
  const used = S.stats.per_agent.find((p) => p.agent === id);
  const av = $('#drawer-avatar');
  av.textContent = a.name.slice(0, 1);
  av.style.setProperty('--hue', hueOf(a.team));
  $('#drawer-name').textContent = a.name;
  $('#drawer-role').textContent = `${a.role} · فريق ${a.team_name}`;
  $('#drawer-body').innerHTML = `
    <p style="font-size:13.5px;color:var(--txt-2);line-height:1.85;margin-bottom:16px">${esc(a.summary)}</p>
    <div class="dl">
      <div><b>${num(used?.runs || 0)}</b><span>مرة اشتغل</span></div>
      <div><b>${a.outputs.length}</b><span>مخرجات</span></div>
      <div><b>${a.temperature ?? '—'}</b><span>حرارة</span></div>
    </div>
    <p class="tagline">بيسلّم</p>
    <div class="out-list">${a.outputs.map((o) => `<span>${esc(o)}</span>`).join('')}</div>
    <p class="tagline">تعليماته الكاملة</p>
    <div class="prompt">${esc(a.prompt)}</div>
    ${latest ? `<p class="tagline">آخر مخرج له · ${esc(dateAr(latest.at))}</p>
      <div class="md" style="border:1px solid var(--line);border-radius:11px;padding:14px;background:rgba(0,0,0,.22)">${md(latest.output)}</div>` : ''}
  `;
  $('#drawer').setAttribute('aria-hidden', 'false');
  if (!location.hash.startsWith('#/agent/')) history.replaceState(null, '', `#/agent/${id}`);
}

function closeAgent() {
  const d = $('#drawer');
  if (d.getAttribute('aria-hidden') === 'true') return;
  d.setAttribute('aria-hidden', 'true');
  if (location.hash.startsWith('#/agent/')) history.replaceState(null, '', '#/map');
}

/* ---------- ربط ---------- */
function wire() {
  $$('[data-agent]').forEach((el) => el.addEventListener('click', (e) => { e.preventDefault(); openAgent(el.dataset.agent); }));
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAgent(); });
document.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) closeAgent(); });

function setNav(name) {
  $$('#nav a').forEach((a) => a.classList.toggle('on', a.dataset.nav === name));
  $$('#tabbar a').forEach((a) => a.classList.toggle('on', a.dataset.tab === name));
}

async function route() {
  const h = location.hash.replace(/^#\/?/, '');
  const [seg, arg] = h.split('/');
  window.scrollTo({ top: 0 });
  if (!h || seg === '') { setNav('overview'); viewOverview(); return; }
  if (seg === 'map' || seg === 'agent') { setNav('map'); viewMap(); if (seg === 'agent') openAgent(arg); return; }
  if (seg === 'runs') { setNav('runs'); viewRuns(); return; }
  if (seg === 'jobs') { setNav('jobs'); viewJobs(); return; }
  if (seg === 'memory') { setNav('memory'); viewMemory(); return; }
  if (seg === 'sources') { setNav('sources'); viewSources(); return; }
  if (seg === 'gate') { setNav('gate'); viewGate(); return; }
  if (seg === 'run') { setNav('runs'); await viewRun(arg); return; }
  if (seg === 'how') { setNav('how'); viewHow(); return; }
  setNav('overview'); viewOverview();
}

(async function boot() {
  try {
    const [org, agentsData, runs, stats, jobs, memory] = await Promise.all([
      getJSON('data/org.json'), getJSON('data/agents.json'), getJSON('data/runs/index.json'), getJSON('data/stats.json'),
      getJSON('data/jobs.json').catch(() => []), getJSON('data/memory.json').catch(() => ({ entries: [] })),
    ]);
    S.org = org;
    S.latest = agentsData.latest || {};
    S.agents = agentsData.agents.map((a) => ({ ...a, runs_used: stats.per_agent.find((p) => p.agent === a.id)?.runs || 0 }));
    S.runs = runs;
    S.stats = stats;
    S.jobs = jobs || [];
    S.memory = memory || { entries: [] };
    $('#meta-runs').textContent = num(stats.runs);
    window.addEventListener('hashchange', route);
    await route();
  } catch (err) {
    console.error(err);
    view.innerHTML = `<div class="wrap"><div class="empty">مش قادر أقرأ بيانات الشركة. (${esc(err.message)})</div></div>`;
  }
})();
