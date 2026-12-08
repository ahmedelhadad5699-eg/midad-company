-- قاعدة بيانات شركة مِداد (Supabase / Postgres، الطبقة المجانية).
-- الملف ده هو المصدر الوحيد للحقيقة: بيتنفّذ مرة على المشروع، وأي تغيير في الشكل بيتضاف هنا الأول.
-- كل الجداول عليها RLS من غير أي policy، فمفيش وصول بالـ anon key؛ المحرك بيكتب ويقرا
-- بمفتاح service_role اللي في أسرار المستودع بس.

-- ١) الفرق: الفريق ومديره، من company/org.json.
create table if not exists teams (
  id          text primary key,
  name_ar     text not null,
  mission     text,
  manager_id  text,
  sort_order  int  default 0,
  updated_at  timestamptz not null default now()
);

-- ٢) الوكلاء ودورهم ومخرجهم، فالروستر بيبقى في القاعدة مش في الكود بس.
create table if not exists agents (
  id          text primary key,
  name        text not null,
  role        text,
  summary     text,
  team_id     text references teams(id) on delete set null,
  outputs     text[] default '{}',
  prompt_file text,
  temperature numeric,
  is_manager  boolean not null default false,
  is_assembler boolean not null default false,
  active      boolean not null default true,
  updated_at  timestamptz not null default now()
);
create index if not exists agents_team_idx on agents (team_id);

-- ٣) التشغيلات: التوجيه، الحالة، المزوّد اللي خدم فعلاً، والتوقيت.
create table if not exists runs (
  id               text primary key,
  directive        text not null,
  objective        text,
  audience         text,
  status           text not null default 'running',  -- running | complete | failed | db_degraded
  fail_reason      text,
  provider_planned text,
  provider_actual  text,
  model_actual     text,
  started_at       timestamptz,
  finished_at      timestamptz,
  duration_s       int,
  words            int,
  stats            jsonb,
  created_at       timestamptz not null default now()
);
create index if not exists runs_created_idx on runs (created_at desc);

-- ٤) الخطوات ومخرجاتها، فالتشغيلة اللي بعدها تقرا اللي الدور عمله قبل كده.
create table if not exists steps (
  id         bigserial primary key,
  run_id     text not null references runs(id) on delete cascade,
  step_id    text not null,
  agent_id   text,
  name       text,
  team_id    text,
  role       text,
  task       text,
  output     text,
  words      int,
  ms         int,
  attempts   int,
  failed     boolean not null default false,
  error      text,
  unsourced  int not null default 0,
  provider   text,
  model      text,
  created_at timestamptz not null default now(),
  unique (run_id, step_id)
);
create index if not exists steps_run_idx on steps (run_id);
create index if not exists steps_agent_idx on steps (agent_id, created_at desc);

-- ٥) القواعد: كل إرجاع من مدير بيتحوّل لقاعدة بقراها الوكيل قبل ما يشتغل في المرة الجاية.
create table if not exists rules (
  id         bigserial primary key,
  run_id     text,
  agent_id   text not null,
  manager    text,
  problem    text not null,
  fix        text,
  active     boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists rules_agent_idx on rules (agent_id, created_at desc) where active;

-- ٦) الأرقام: كل رقم مقتبس ومصدره وتاريخه وصفحته، فمش بيتعاد اشتقاقه، والرقم من غير صفحة بيبان ناقص.
create table if not exists figures (
  id         bigserial primary key,
  run_id     text,
  metric     text not null,
  figure     text not null,
  doc_name   text,
  doc_date   text,
  doc_url    text,
  locator    text,          -- «صفحة» أو «فقرة»
  page       text,
  quote      text,
  created_at timestamptz not null default now(),
  unique (figure, metric, doc_date, page)
);
create index if not exists figures_created_idx on figures (created_at desc);

-- RLS من غير policies = مفيش وصول بالـ anon؛ service_role بيتخطاها.
alter table teams   enable row level security;
alter table agents  enable row level security;
alter table runs    enable row level security;
alter table steps   enable row level security;
alter table rules   enable row level security;
alter table figures enable row level security;
