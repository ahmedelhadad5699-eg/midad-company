#!/usr/bin/env node
// صور الموظفين: رسم متجه واحد الأسلوب لكل الوكلاء، بيتولّد من ملف الفريق نفسه.
// نفس الإطار ونفس الإضاءة ونفس الخلفية، والاختلاف في الملامح والشعر واللبس بلون الفريق.
// مفيش صور حقيقية ولا ملامح أشخاص، ومفيش كتابة على الصورة. الحجم صغير جدًا (SVG) فبيوصل سريع على الموبايل.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.join(ROOT, 'dashboard', 'assets', 'team');
const org = JSON.parse(fs.readFileSync(path.join(ROOT, 'company', 'org.json'), 'utf8'));
const teamById = new Map(org.teams.map((t) => [t.id, t]));

const WOMEN = new Set(['mona','nour','heba','gamila','salma','mariam','fatma','layla','doaa','lina','hend','rodina','hala','malak','aya','nada','rana','nesma','dina']);
const SKIN = ['#F3CBA8','#EAB98F','#DDA57C','#C9905F','#B47A4E','#8F5F3C'];
const HAIR = ['#17181C','#221F1E','#3A2A1E','#5A3A25','#7A7A82'];
const SHIRT = ['#F4EEE2','#E9E3D7','#DEE7F0','#EFE7DA'];
const HIJAB = ['#2F3A46','#3C3348','#2E3D3A','#4A3A32','#28313E'];
const LIP = ['#B4635C','#A85A55','#C07A6C'];

function hash(s) { let h = 2166136261; for (const c of s) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
const N = (h, shift, n) => ((h >>> shift) % 1000) / 1000 * n;

function portrait(a) {
  const h = hash(a.id);
  const team = teamById.get(a.team) || { hue: '#E9B44C' };
  const hue = team.hue;
  const woman = WOMEN.has(a.id);
  const skin = SKIN[Math.floor(N(h, 3, SKIN.length)) % SKIN.length];
  const skinDark = '#00000022';
  const hairColor = HAIR[Math.floor(N(h, 7, HAIR.length)) % HAIR.length];
  const shirt = SHIRT[Math.floor(N(h, 11, SHIRT.length)) % SHIRT.length];
  const lip = LIP[Math.floor(N(h, 37, LIP.length)) % LIP.length];
  const hijab = woman && N(h, 13, 10) < 3.6;
  const hijabColor = HIJAB[Math.floor(N(h, 17, HIJAB.length)) % HIJAB.length];
  const glasses = N(h, 19, 10) < 3.2;
  const beard = !woman && !hijab && N(h, 23, 10) < 3.4;
  const headset = a.team === 'ops' && N(h, 29, 10) < 6;
  const senior = a.team === 'lead';
  const style = woman ? ['bob','long','bun','pony'][Math.floor(N(h, 31, 4)) % 4] : ['short','part','buzz','short2'][Math.floor(N(h, 41, 4)) % 4];

  const fw = 62 + Math.round(N(h, 43, 10));       // عرض الوش ٦٢–٧٢
  const fh = 76 + Math.round(N(h, 47, 10));       // طول الوش ٧٦–٨٦
  const cy = 178 + Math.round(N(h, 53, 6));       // مركز الوش
  const eyeY = cy + 8;
  const eyeDx = 22 + Math.round(N(h, 59, 6));
  const eyeR = 9 + Math.round(N(h, 61, 3));
  const browW = 6 + Math.round(N(h, 67, 3));
  const browTilt = Math.round(N(h, 71, 5)) - 2;
  const mouthW = 13 + Math.round(N(h, 73, 7));
  const smile = 5 + Math.round(N(h, 79, 5));
  const jaw = fh - 8;

  const L = 200 - fw, R = 200 + fw;

  const hairBack = woman && !hijab
    ? ({
        long: `<path d="M${L - 6} 200c-4-64 30-102 74-102s76 38 72 102c0 40-2 78-6 112-8 4-18 2-22-4 6-34 6-70 4-100-26 16-70 16-96 0-2 30-2 66 4 100-4 6-14 8-22 4-4-34-8-72-8-112z" fill="${hairColor}"/>`,
        bob: `<path d="M${L - 4} 192c0-60 32-94 72-94s72 34 72 94v52c0 12-8 20-18 20-6 0-10-2-14-6 8-24 8-52 6-74-24 12-66 12-90 0-2 22-2 50 6 74-4 4-8 6-14 6-10 0-20-8-20-20z" fill="${hairColor}"/>`,
        bun: '',
        pony: `<path d="M${R + 2} 176c18 6 30 22 30 44 0 26-10 44-24 54-6 2-12-4-10-10 10-14 16-28 16-44 0-16-8-28-20-36z" fill="${hairColor}"/>`,
      }[style] || '')
    : '';

  const hijabShape = hijab
    ? `<path d="M200 70c-56 0-92 40-92 98 0 44 12 74 30 92 16 16 38 26 62 26s46-10 62-26c18-18 30-48 30-92 0-58-36-98-92-98z" fill="${hijabColor}"/>
       <path d="M200 96c-34 0-58 28-58 66 0 22 6 38 14 50 10-22 24-32 44-32s34 10 44 32c8-12 14-28 14-50 0-38-24-66-58-66z" fill="${hijabColor}"/>`
    : '';

  const front = hijab ? '' : {
    short: `<path d="M${L - 2} ${cy - 10}c0-44 28-72 66-72s66 28 66 72c-6-18-12-28-20-34-18 12-56 14-78 4-16 6-28 16-34 30z" fill="${hairColor}"/>`,
    short2: `<path d="M${L - 2} ${cy - 8}c0-46 28-74 66-74s66 28 66 74c-8-20-14-30-22-36-20 14-58 16-84 4-12 6-22 16-26 32z" fill="${hairColor}"/><path d="M${L + 6} ${cy - 30}c10-24 32-40 58-42-20 12-34 26-42 44z" fill="${hairColor}"/>`,
    part: `<path d="M${L - 2} ${cy - 8}c2-46 30-74 66-74s66 28 66 74c-8-22-16-32-26-36-22 12-58 12-84 0-10 6-18 16-22 36z" fill="${hairColor}"/>`,
    buzz: `<path d="M${L + 4} ${cy - 14}c0-38 24-62 58-62s58 24 58 62c-8-20-22-30-58-30s-50 10-58 30z" fill="${hairColor}"/>`,
    long: `<path d="M${L - 2} ${cy - 12}c0-46 28-74 66-74s66 28 66 74c-8-20-16-30-26-36-20 12-58 14-82 2-12 6-20 16-24 34z" fill="${hairColor}"/>`,
    bob: `<path d="M${L - 2} ${cy - 12}c0-46 28-74 66-74s66 28 66 74c-6-20-12-30-22-36-18 12-58 14-80 2-14 6-24 16-30 34z" fill="${hairColor}"/>`,
    bun: `<path d="M${L} ${cy - 12}c0-44 28-72 66-72s66 28 66 72c-6-18-14-28-22-34-20 12-56 14-78 2-14 6-26 16-32 32z" fill="${hairColor}"/><circle cx="200" cy="${cy - 92}" r="24" fill="${hairColor}"/>`,
    pony: `<path d="M${L - 2} ${cy - 12}c0-44 28-72 66-72s66 28 66 72c-6-18-14-28-22-34-20 12-56 14-78 2-14 6-26 16-32 32z" fill="${hairColor}"/>`,
  }[style] || '';

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" width="400" height="400" role="img" aria-label="صورة ${a.name} — ${a.role}">
  <defs>
    <radialGradient id="bg-${a.id}" cx="50%" cy="34%" r="72%">
      <stop offset="0%" stop-color="${hue}" stop-opacity="0.28"/>
      <stop offset="58%" stop-color="${hue}" stop-opacity="0.09"/>
      <stop offset="100%" stop-color="#0B0E14" stop-opacity="0"/>
    </radialGradient>
    <clipPath id="clip-${a.id}"><circle cx="200" cy="200" r="200"/></clipPath>
  </defs>
  <g clip-path="url(#clip-${a.id})">
    <rect width="400" height="400" fill="#0E1118"/>
    <rect width="400" height="400" fill="url(#bg-${a.id})"/>
    <circle cx="200" cy="182" r="140" fill="${hue}" opacity="0.12"/>
    ${hairBack}
    <path d="M200 400c-100 0-156-48-156-108 0-42 28-66 66-78 26 20 56 30 90 30s64-10 90-30c38 12 66 36 66 78 0 60-56 108-156 108z" fill="${hue}" opacity="0.9"/>
    <path d="M200 400c-74 0-124-30-140-74 24-16 46-24 62-26 20 16 46 26 78 26s58-10 78-26c16 2 38 10 62 26-16 44-66 74-140 74z" fill="${shirt}" opacity="0.95"/>
    <path d="M200 400c-32 0-62-4-84-12l84-96 84 96c-22 8-52 12-84 12z" fill="${hue}" opacity="0.5"/>
    <path d="M200 292l-26 34 26 22 26-22z" fill="${skin}"/>
    <rect x="${200 - 24}" y="${cy + jaw - 26}" width="48" height="58" rx="20" fill="${skin}"/>
    ${hijab ? '' : `<ellipse cx="${L + 4}" cy="${cy + 8}" rx="9" ry="15" fill="${skin}"/><ellipse cx="${R - 4}" cy="${cy + 8}" rx="9" ry="15" fill="${skin}"/>`}
    ${hijabShape}
    <ellipse cx="200" cy="${cy}" rx="${fw}" ry="${fh}" fill="${skin}"/>
    <path d="M${L + 6} ${cy + 20}c2 34 18 58 44 68-26-2-46-22-52-52z" fill="${skinDark}" opacity="0.5"/>
    ${front}
    <path d="M${200 - eyeDx - 14} ${eyeY - 12 + browTilt}c9-6 20-6 28-1" stroke="#2A2422" stroke-width="${browW}" stroke-linecap="round" fill="none" opacity="0.9"/>
    <path d="M${200 + eyeDx - 14} ${eyeY - 13 - browTilt}c9-5 20-5 28 1" stroke="#2A2422" stroke-width="${browW}" stroke-linecap="round" fill="none" opacity="0.9"/>
    <path d="M${200 - eyeDx - eyeR} ${eyeY}q${eyeR} -${eyeR - 3} ${eyeR * 2} 0q-${eyeR} ${eyeR - 4} -${eyeR * 2} 0z" fill="#23262B"/>
    <path d="M${200 + eyeDx - eyeR} ${eyeY}q${eyeR} -${eyeR - 3} ${eyeR * 2} 0q-${eyeR} ${eyeR - 4} -${eyeR * 2} 0z" fill="#23262B"/>
    <circle cx="${200 - eyeDx - 3}" cy="${eyeY - 2}" r="2.6" fill="#FFFFFF" opacity="0.9"/>
    <circle cx="${200 + eyeDx - 3}" cy="${eyeY - 2}" r="2.6" fill="#FFFFFF" opacity="0.9"/>
    <path d="M${200 - 4} ${eyeY + 12}c-3 9-6 14 5 15" stroke="${skinDark}" stroke-width="5" stroke-linecap="round" fill="none"/>
    <path d="M${200 - mouthW} ${eyeY + 38}c${mouthW / 2} ${smile} ${mouthW * 1.5} ${smile} ${mouthW * 2} 0" stroke="${lip}" stroke-width="5.5" stroke-linecap="round" fill="none"/>
    ${beard ? `<path d="M${L - 2} ${cy + 4}c4 46 30 76 66 76s62-30 66-76c-8 32-30 48-66 48s-58-16-66-48z" fill="${hairColor}" opacity="0.95"/><path d="M${200 - mouthW - 4} ${eyeY + 34}c${mouthW} 10 ${mouthW * 2} 10 ${mouthW * 3} 0" stroke="${hairColor}" stroke-width="4" stroke-linecap="round" fill="none" opacity="0.7"/>` : ''}
    ${glasses ? `<g fill="none" stroke="#1B1E25" stroke-width="4.5" opacity="0.92"><rect x="${200 - eyeDx - 18}" y="${eyeY - 14}" width="36" height="28" rx="11"/><rect x="${200 + eyeDx - 18}" y="${eyeY - 14}" width="36" height="28" rx="11"/><path d="M${200 - eyeDx + 18} ${eyeY - 2}h${eyeDx * 2 - 36}"/></g>` : ''}
    ${headset ? `<g fill="none" stroke="#1B1E25" stroke-width="6.5" opacity="0.9"><path d="M${L + 6} ${cy + 6}c0-52 34-88 76-88s76 36 76 88"/><rect x="${L - 12}" y="${cy - 2}" width="17" height="32" rx="8" fill="#1B1E25" stroke="none"/><rect x="${R - 5}" y="${cy - 2}" width="17" height="32" rx="8" fill="#1B1E25" stroke="none"/><path d="M${R - 2} ${cy + 28}c-8 18-20 26-36 28" stroke-width="4.5"/><circle cx="${R - 40}" cy="${cy + 56}" r="5.5" fill="#1B1E25" stroke="none"/></g>` : ''}
    ${senior ? `<circle cx="200" cy="366" r="6" fill="#E9B44C"/>` : ''}
  </g>
  <circle cx="200" cy="200" r="198" fill="none" stroke="#FFFFFF" stroke-opacity="0.07" stroke-width="3"/>
</svg>
`;
}

fs.mkdirSync(OUT, { recursive: true });
let n = 0;
for (const a of org.agents) {
  fs.writeFileSync(path.join(OUT, `${a.id}.svg`), portrait(a), 'utf8');
  n += 1;
}
const byTeam = org.teams.map((t) => ({ ...t, agents: org.agents.filter((a) => a.team === t.id) }));
const sheet = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><style>
body{background:#080A10;color:#EDEAE3;font-family:"Noto Naskh Arabic","Segoe UI",Tahoma,sans-serif;margin:0;padding:32px}
h1{font-size:22px;margin:0 0 4px}p.sub{color:#8B94A3;margin:0 0 28px;font-size:14px}
.team{margin-bottom:26px}
.team h2{font-size:15px;margin:0 0 10px;color:#C9CFDA;display:flex;align-items:center;gap:8px}
.team h2 i{width:10px;height:10px;border-radius:3px;display:inline-block}
.grid{display:grid;grid-template-columns:repeat(7,1fr);gap:12px}
.card{background:#11141C;border:1px solid #1D2230;border-radius:12px;padding:8px;text-align:center}
.card img{width:100%;border-radius:10px;display:block}
.card b{display:block;font-size:13px;margin-top:6px}
.card span{display:block;font-size:11px;color:#8B94A3;margin-top:2px}
</style></head><body>
<h1>شركة مِداد — ${org.agents.length} موظف</h1>
<p class="sub">رسم متجه واحد الأسلوب · نفس الإطار والإضاءة والخلفية · اللون من الفريق · ${org.teams.length} فرق</p>
${byTeam.map((t) => `<section class="team"><h2><i style="background:${t.hue}"></i>${t.name_ar} · ${t.agents.length}</h2>
<div class="grid">${t.agents.map((a) => `<div class="card"><img src="team/${a.id}.svg" alt=""><b>${a.name}</b><span>${a.role}</span></div>`).join('')}</div></section>`).join('')}
</body></html>`;
fs.writeFileSync(path.join(ROOT, 'dashboard', 'assets', 'team-sheet.html'), sheet, 'utf8');
console.log(`اتولد ${n} صورة في dashboard/assets/team + شريحة المراجعة dashboard/assets/team-sheet.html`);
