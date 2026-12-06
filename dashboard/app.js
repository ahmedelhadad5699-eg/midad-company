/* لوحة شركة مِداد — بيانات ثابتة من المستودع، من غير سيرفر. */
const $ = (s, r = document) => r.querySelector(s);
const ar = (n) => String(n).replace(/[0-9]/g, (d) => '٠١٢٣٤٥٦٧٨٩'[+d]);
const state = { org: null, runs: [], run: null, playing: false, lit: 0 };

async function json(url) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('show'), 2600);
}

/* ---------- markdown صغير: عناوين، قوائم، جداول، تأكيد ---------- */
function md(src) {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const inline = (s) =>
    esc(s)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|\s)\*([^*]+)\*/g, '$1<em>$2</em>');
  const lines = src.replace(/\r/g, '').split('\n');
  let out = [], list = null, i = 0;
  const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };
  while (i < lines.length) {
    const line = lines[i];
    const t = line.trim();
    if (!t) { closeList(); i++; continue; }
    if (/^\|/.test(t) && i + 1 < lines.length && /^\|[\s:|-]+\|?$/.test(lines[i + 1].trim())) {
      closeList();
      const cells = (row) => row.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const head = cells(t);
      i += 2;
      let body = [];
      while (i < lines.length && /^\|/.test(lines[i].trim())) { body.push(cells(lines[i])); i++; }
      out.push(`<table><thead><tr>${head.map((h) => `<th>${inline(h)}</th>`).join('')}</tr></thead><tbody>${
        body.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
      continue;
    }
    const h = t.match(/^(#{1,4})\s+(.*)$/);
    if (h) { closeList(); out.push(`<h${Math.min(h[1].length + 1, 4)}>${inline(h[2])}</h${Math.min(h[1].length + 1, 4)}>`); i++; continue; }
    if (/^(---|\*\*\*|___)$/.test(t)) { closeList(); out.push('<hr>'); i++; continue; }
    if (/^>\s?/.test(t)) { closeList(); out.push(`<blockquote>${inline(t.replace(/^>\s?/, ''))}</blockquote>`); i++; continue; }
    const ul = t.match(/^[-*•]\s+(.*)$/);
    const ol = t.match(/^\d+[.)]\s+(.*)$/);
    if (ul || ol) {
      const kind = ul ? 'ul' : 'ol';
      if (list !== kind) { closeList(); out.push(`<${kind}>`); list = kind; }
      out.push(`<li>${inline((ul || ol)[1])}</li>`);
      i++; continue;
    }
    closeList();
    out.push(`<p>${inline(t)}</p>`);
    i++;
  }
  closeList();
  return out.join('');
}

/* ---------- الخريطة ---------- */
function renderTeams() {
  const { teams, agents } = state.org;
  const box = $('#teams');
  box.innerHTML = teams.map((t) => {
    const list = agents.filter((a) => a.team === t.id);
    return `<section class="team" style="--hue:${t.hue}">
      <div class="team-head">
        <span class="team-name"><span class="team-dot"></span>${t.name_ar}</span>
        <span class="team-count">${ar(list.length)} وكلاء</span>
        <span class="team-mission">${t.mission}</span>
      </div>
      <div class="agents">
        ${list.map((a) => `<div class="agent" data-agent="${a.id}" style="--hue:${t.hue}" title="${a.summary}">
          <span class="avatar">${a.name.slice(0, 1)}</span>
          <span class="agent-txt"><span class="agent-name">${a.name}</span><span class="agent-role">${a.role}</span></span>
        </div>`).join('')}
      </div>
    </section>`;
  }).join('');
  $('#s-agents').textContent = ar(agents.length);
  $('#s-teams').textContent = ar(teams.length);
}

function highlightAgent(agentId, on = true) {
  document.querySelectorAll(`.agent[data-agent="${agentId}"]`).forEach((el) => el.classList.toggle('active', on));
}

/* ---------- المسار ---------- */
function renderFlow(run) {
  const box = $('#flow-steps');
  const total = run.steps.reduce((n, s) => n + s.ms, 0) || 1;
  $('#flow-fill').innerHTML = run.steps
    .map((s) => `<div class="flow-seg" data-seg="${s.id}" style="width:${(s.ms / total) * 100}%;background:${
      state.org.teams.find((t) => t.id === s.team).hue}"></div>`).join('');
  box.innerHTML = run.steps.map((s, i) => {
    const hue = state.org.teams.find((t) => t.id === s.team).hue;
    return `<article class="step" data-step="${s.id}" data-agent="${s.agent}" style="--hue:${hue}">
      <div class="step-head">
        <span class="step-num">${ar(i + 1)}</span>
        <span class="step-main">
          <span class="step-title">${s.name}<span class="chip">${s.team_name}</span>
            <span style="font-size:12px;color:var(--dim2);font-weight:400">${s.role}</span></span>
          <span class="step-task">${s.task}</span>
        </span>
        <span class="step-ms">${(s.ms / 1000).toFixed(1)}s</span>
      </div>
      <div class="step-body">
        ${s.why ? `<p class="step-why">${s.why}</p>` : ''}
        <div class="md">${md(s.output)}</div>
      </div>
    </article>`;
  }).join('');
  box.querySelectorAll('.step').forEach((el) => {
    el.querySelector('.step-head').addEventListener('click', () => el.classList.toggle('open'));
    el.addEventListener('mouseenter', () => highlightAgent(el.dataset.agent, true));
    el.addEventListener('mouseleave', () => highlightAgent(el.dataset.agent, false));
  });
  state.lit = 0;
  setLit(0);
}

function setLit(n) {
  state.lit = n;
  const run = state.run;
  const total = run.steps.reduce((s, x) => s + x.ms, 0) || 1;
  let acc = 0;
  run.steps.forEach((s, i) => {
    const on = i < n;
    const step = document.querySelector(`.step[data-step="${s.id}"]`);
    if (step) step.classList.toggle('lit', on);
    const seg = document.querySelector(`.flow-seg[data-seg="${s.id}"]`);
    if (seg) seg.classList.toggle('on', on);
    if (on) acc += s.ms;
  });
  const pct = n === 0 ? 0 : n >= run.steps.length ? 100 : (acc / total) * 100;
  document.querySelectorAll('.flow-seg').forEach((seg, i) => {
    seg.style.opacity = i < n ? 1 : 0.32;
  });
  $('#flow-clock').textContent = `${(acc / 1000).toFixed(1)}s`;
  document.querySelectorAll('.agent').forEach((el) => el.classList.remove('active'));
  run.steps.slice(0, n).forEach((s) => highlightAgent(s.agent, true));
}

function replay() {
  if (!state.run) return toast('مفيش تشغيلة لسه — شغّل الشركة من GitHub Actions');
  const run = state.run;
  if (state.playing) return;
  state.playing = true;
  setLit(0);
  const per = Math.max(420, Math.min(1400, 7000 / run.steps.length));
  let i = 0;
  const tick = () => {
    if (!state.playing) return;
    i += 1;
    setLit(i);
    if (i < run.steps.length) setTimeout(tick, per);
    else state.playing = false;
  };
  setTimeout(tick, 320);
}

/* ---------- التسليم ---------- */
function renderDeliver(run) {
  $('#deliver-body').innerHTML = md(run.final.output);
  $('#deliver-name').textContent = run.final.name;
  $('#deliver-role').textContent = run.final.role;
  $('#deliver-avatar').textContent = run.final.name.slice(0, 1);
  $('#deliver-avatar').style.setProperty('--hue', state.org.teams.find((t) => t.id === 'lead').hue);
}

/* ---------- التشغيلات ---------- */
function renderRuns() {
  const box = $('#runs-list');
  if (!state.runs.length) {
    box.innerHTML = '<p class="muted">مفيش تشغيلات محفوظة لسه. أول توجيه بيتشغّل من صفحة Actions في المستودع.</p>';
    return;
  }
  box.innerHTML = state.runs.map((r) => {
    const d = new Date(r.date);
    const when = `${ar(d.getDate())}/${ar(d.getMonth() + 1)} · ${ar(String(d.getHours()).padStart(2, '0'))}:${ar(String(d.getMinutes()).padStart(2, '0'))}`;
    return `<div class="run" data-run="${r.id}">
      <span class="run-date">${when}</span>
      <span class="run-txt">
        <span class="run-title">${r.headline || r.directive}</span>
        <span class="run-agents">${r.agents.map((a) => `${a.name} · ${a.team_name}`).join('  —  ')}</span>
      </span>
      <span class="run-meta">${r.duration_s}s · ${ar(r.stats.agents)} وكلاء</span>
    </div>`;
  }).join('');
  box.querySelectorAll('.run').forEach((el) => {
    el.addEventListener('click', () => selectRun(el.dataset.run));
  });
}

async function selectRun(id) {
  const run = await json(`data/runs/${id}/run.json`);
  state.run = run;
  document.querySelectorAll('.run').forEach((el) => el.classList.toggle('active', el.dataset.run === id));
  $('#hero-directive').textContent = run.directive;
  $('#hero-when').textContent = new Date(run.finished_at).toLocaleDateString('ar-EG', { day: 'numeric', month: 'long' });
  $('#hero-model').textContent = `${run.provider} · ${run.model}`;
  $('#hero-duration').textContent = `${run.duration_s}s`;
  $('#hero-agents').textContent = `${ar(run.steps.length)} وكلاء · ${ar(new Set(run.steps.map((s) => s.team)).size)} فرق`;
  renderFlow(run);
  renderDeliver(run);
  replay();
}

async function boot() {
  try {
    state.org = await json('data/org.json');
    renderTeams();
    try { state.runs = await json('data/runs/index.json'); } catch { state.runs = []; }
    $('#s-runs').textContent = ar(state.runs.length);
    renderRuns();
    if (state.runs.length) await selectRun(state.runs[0].id);
  } catch (err) {
    console.error(err);
    toast('مش قادر أقرأ بيانات الشركة');
  }
}

$('#play').addEventListener('click', replay);
$('#replay').addEventListener('click', replay);
document.querySelectorAll('.agent').forEach((el) => {});
document.addEventListener('click', (e) => {
  const a = e.target.closest('.agent');
  if (!a) return;
  const agent = state.org.agents.find((x) => x.id === a.dataset.agent);
  toast(`${agent.name} — ${agent.role}: ${agent.summary}`);
});
boot();
