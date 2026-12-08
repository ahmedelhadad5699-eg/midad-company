// تطبيق company/schema.sql على مشروع Supabase (مرة واحدة، وبعد أي تعديل في الشكل).
// محتاج توكن إدارة شخصي من حساب Supabase ومعرّف المشروع — بيتنفّذوا من الجهاز بس،
// والتوكن مش بيتحفظ في المستودع ولا في الأسرار. الشكل نفسه idempotent (create if not exists).
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const REF = String(process.env.SUPABASE_PROJECT_REF || '').trim();
const TOKEN = String(process.env.SUPABASE_MGMT_TOKEN || '').trim();

if (!REF || !TOKEN) {
  console.error('محتاج SUPABASE_PROJECT_REF و SUPABASE_MGMT_TOKEN');
  process.exit(2);
}

const sql = fs.readFileSync(path.join(ROOT, 'company', 'schema.sql'), 'utf8');
const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ query: sql }),
  signal: AbortSignal.timeout(60000),
});
const text = await res.text();
if (!res.ok) {
  console.error(`✗ فشل تنفيذ الشكل (${res.status}): ${text.slice(0, 400)}`);
  process.exit(1);
}
console.log(`✓ الشكل اتنفّذ على ${REF}: ${text.slice(0, 200) || 'تمام'}`);
