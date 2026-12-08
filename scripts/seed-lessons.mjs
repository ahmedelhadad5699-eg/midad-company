// يبني company/memory/lessons.json من كل التشغيلات المحفوظة: كل إرجاع من مدير بيتحول لدرس
// على الوكيل اللي اترفض شغله، الأحدث الأول، وبحد أقصى ٢٠ درس لكل وكيل.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const RUNS = path.join(ROOT, 'runs');
const OUT = path.join(ROOT, 'company', 'memory', 'lessons.json');

const runs = fs.existsSync(RUNS)
  ? fs.readdirSync(RUNS).filter((d) => !d.startsWith('selftest') && fs.existsSync(path.join(RUNS, d, 'run.json')))
  : [];

const lessons = {};
let count = 0;
for (const id of runs.sort()) {
  const run = JSON.parse(fs.readFileSync(path.join(RUNS, id, 'run.json'), 'utf8'));
  for (const step of run.steps || []) {
    for (const rv of step.reviews || []) {
      if (rv.verdict !== 'send_back' || !rv.problem) continue;
      const arr = lessons[step.agent] || (lessons[step.agent] = []);
      if (arr.some((l) => l.problem === rv.problem)) continue;
      arr.push({ at: run.finished_at, run: id, manager: rv.manager || '', problem: rv.problem, fix: rv.fix || '' });
      count += 1;
    }
  }
}
for (const k of Object.keys(lessons)) lessons[k] = lessons[k].sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 20);

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(lessons, null, 2), 'utf8');
console.log(`دروس: ${count} إرجاع → ${Object.keys(lessons).length} وكيل`);
