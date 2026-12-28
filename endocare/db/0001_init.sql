-- What the online demo saves. One workspace per browser, found by the hash of its cookie.
-- Rows are never deleted by the app: its role has no DELETE, and removing something sets a time on it.
-- Ids come from the browser, so every key starts with the workspace and one browser can't claim another's id.

create role endocare_app nologin;

create table workspaces (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  settings_revision integer not null default 1 check (settings_revision > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index workspaces_created_at on workspaces (created_at);

create table departments (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id uuid not null,
  name text not null check (char_length(name) between 1 and 60),
  position smallint not null check (position >= 0),
  removed_at timestamptz,
  primary key (workspace_id, id)
);

create table channels (
  workspace_id uuid not null,
  id uuid not null,
  department_id uuid not null,
  name text not null check (char_length(name) between 1 and 60),
  device text check (char_length(device) between 1 and 500),
  position smallint not null check (position >= 0),
  removed_at timestamptz,
  primary key (workspace_id, id),
  foreign key (workspace_id, department_id) references departments (workspace_id, id) on delete cascade
);
create index channels_department on channels (workspace_id, department_id);

create table cases (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id uuid not null,
  revision integer not null default 1 check (revision > 0),
  hospital_number text not null check (hospital_number ~ '^[A-Za-z0-9]([A-Za-z0-9_-]{0,38}[A-Za-z0-9])?$'),
  patient_name text not null check (char_length(patient_name) between 1 and 120),
  patient_age smallint check (patient_age between 0 and 130),
  patient_sex text check (patient_sex in ('F', 'M', 'Other')),
  department_id uuid not null,
  -- As it was called when the case was made
  department_name text not null check (char_length(department_name) <= 60),
  procedure_name text not null check (char_length(procedure_name) <= 200),
  doctor text not null check (char_length(doctor) <= 120),
  idle_status text not null default 'unchecked' check (idle_status in ('unchecked', 'none', 'suggested', 'accepted', 'dismissed')),
  idle_in double precision check (idle_in between 0 and 604800),
  idle_out double precision check (idle_out between 0 and 604800),
  idle_reason text check (char_length(idle_reason) <= 200),
  created_at timestamptz not null,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, id),
  foreign key (workspace_id, department_id) references departments (workspace_id, id),
  constraint idle_range check (idle_status not in ('suggested', 'accepted') or (idle_in is not null and idle_out is not null and idle_out > idle_in))
);
create index cases_newest on cases (workspace_id, created_at desc);
create index cases_department on cases (workspace_id, department_id);

-- Details of a recording. The video itself is not in the database.
create table tracks (
  workspace_id uuid not null,
  id uuid not null,
  case_id uuid not null,
  channel_id uuid not null,
  channel_name text not null check (char_length(channel_name) <= 60),
  position smallint not null check (position >= 0),
  file text not null check (char_length(file) between 1 and 120),
  playback_file text check (char_length(playback_file) between 1 and 120),
  -- Which of the demo's own videos this is. Null for a video that stays in the person's browser.
  sample smallint check (sample between 0 and 3),
  start_offset double precision not null check (start_offset between 0 and 604800),
  duration double precision not null check (duration between 0 and 604800),
  width integer not null check (width between 0 and 16384),
  height integer not null check (height between 0 and 16384),
  fps double precision not null check (fps between 0 and 1000),
  codec text not null check (char_length(codec) <= 40),
  bytes bigint not null check (bytes >= 0),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  source text not null check (source in ('recorded', 'imported')),
  primary key (workspace_id, id),
  unique (workspace_id, case_id, id),
  foreign key (workspace_id, case_id) references cases (workspace_id, id) on delete cascade,
  foreign key (workspace_id, channel_id) references channels (workspace_id, id)
);
create index tracks_channel on tracks (workspace_id, channel_id);

create table cuts (
  workspace_id uuid not null,
  id uuid not null,
  case_id uuid not null,
  cut_in double precision not null check (cut_in between 0 and 604800),
  cut_out double precision not null check (cut_out between 0 and 604800),
  made_by text not null check (made_by in ('user', 'idle')),
  accepted_by text not null check (char_length(accepted_by) <= 120),
  created_at timestamptz not null,
  restored_at timestamptz,
  primary key (workspace_id, id),
  foreign key (workspace_id, case_id) references cases (workspace_id, id) on delete cascade,
  constraint cut_range check (cut_out > cut_in)
);
create index cuts_case on cuts (workspace_id, case_id);

create table stills (
  workspace_id uuid not null,
  id uuid not null,
  case_id uuid not null,
  track_id uuid not null,
  t double precision not null check (t between 0 and 604800),
  file text not null check (char_length(file) between 1 and 120),
  created_at timestamptz not null,
  removed_at timestamptz,
  primary key (workspace_id, id),
  -- The track must be in the same case, not only in the same workspace
  foreign key (workspace_id, case_id, track_id) references tracks (workspace_id, case_id, id) on delete cascade
);
create index stills_track on stills (workspace_id, case_id, track_id);

create table audit_events (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references workspaces (id) on delete cascade,
  case_id uuid,
  action text not null check (action ~ '^[a-z]+\.[a-z]+$' and char_length(action) <= 40),
  at timestamptz not null default now()
);
create index audit_events_newest on audit_events (workspace_id, id desc);

-- Errors the API turns into answers: EC401 no workspace, EC409 changed elsewhere, EC429 too many.

create function current_token_hash() returns text language sql stable
  as $$ select nullif(current_setting('app.token_hash', true), '') $$;

create function current_workspace() returns uuid language sql stable
  as $$ select id from workspaces where token_hash = current_token_hash() $$;

create function iso(value timestamptz) returns text language sql stable
  as $$ select to_char(value at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') $$;

-- Counting other people's workspaces needs the owner's rights. It gives away only a yes or no.
create function too_many_new_workspaces() returns boolean language sql stable security definer set search_path = public, pg_temp
  as $$ select count(*) >= 200 from workspaces where created_at > now() - interval '1 hour' $$;

alter table workspaces enable row level security;
alter table departments enable row level security;
alter table channels enable row level security;
alter table cases enable row level security;
alter table tracks enable row level security;
alter table cuts enable row level security;
alter table stills enable row level security;
alter table audit_events enable row level security;

create policy own on workspaces to endocare_app using (token_hash = current_token_hash()) with check (token_hash = current_token_hash());
create policy own on departments to endocare_app using (workspace_id = (select current_workspace())) with check (workspace_id = (select current_workspace()));
create policy own on channels to endocare_app using (workspace_id = (select current_workspace())) with check (workspace_id = (select current_workspace()));
create policy own on cases to endocare_app using (workspace_id = (select current_workspace())) with check (workspace_id = (select current_workspace()));
create policy own on tracks to endocare_app using (workspace_id = (select current_workspace())) with check (workspace_id = (select current_workspace()));
create policy own on cuts to endocare_app using (workspace_id = (select current_workspace())) with check (workspace_id = (select current_workspace()));
create policy own on stills to endocare_app using (workspace_id = (select current_workspace())) with check (workspace_id = (select current_workspace()));
create policy own on audit_events to endocare_app using (workspace_id = (select current_workspace())) with check (workspace_id = (select current_workspace()));

-- base is the revision the browser last saw, 0 for a new workspace. Answers with the new revision.
create function save_departments(base integer, input jsonb) returns integer language plpgsql set search_path = public, pg_temp as $$
declare
  ws uuid := current_workspace();
  saved integer;
begin
  if base = 0 then
    if ws is not null then raise exception 'exists' using errcode = 'EC409'; end if;
    if too_many_new_workspaces() then raise exception 'busy' using errcode = 'EC429'; end if;
    insert into workspaces (token_hash) values (current_token_hash()) returning id, settings_revision into ws, saved;
  else
    if ws is null then raise exception 'unknown' using errcode = 'EC401'; end if;
    update workspaces set settings_revision = settings_revision + 1, updated_at = now()
      where id = ws and settings_revision = base returning settings_revision into saved;
    if saved is null then raise exception 'stale' using errcode = 'EC409'; end if;
  end if;

  insert into departments (workspace_id, id, name, position)
    select ws, (d ->> 'id')::uuid, d ->> 'name', n - 1 from jsonb_array_elements(input) with ordinality as e (d, n)
    on conflict (workspace_id, id) do update set name = excluded.name, position = excluded.position, removed_at = null;
  insert into channels (workspace_id, id, department_id, name, device, position)
    select ws, (c ->> 'id')::uuid, (d ->> 'id')::uuid, c ->> 'name', c ->> 'device', n - 1
      from jsonb_array_elements(input) as d, jsonb_array_elements(d -> 'channels') with ordinality as e (c, n)
    on conflict (workspace_id, id) do update set department_id = excluded.department_id, name = excluded.name, device = excluded.device, position = excluded.position, removed_at = null;

  update departments set removed_at = now() where workspace_id = ws and removed_at is null
    and id not in (select (d ->> 'id')::uuid from jsonb_array_elements(input) as d);
  update channels set removed_at = now() where workspace_id = ws and removed_at is null
    and id not in (select (c ->> 'id')::uuid from jsonb_array_elements(input) as d, jsonb_array_elements(d -> 'channels') as c);

  if (select count(*) > 500 from departments where workspace_id = ws) or (select count(*) > 2000 from channels where workspace_id = ws) then
    raise exception 'full' using errcode = 'EC429';
  end if;
  insert into audit_events (workspace_id, action) values (ws, 'settings.departments');
  return saved;
end $$;

-- Saves a whole case in one go. Only what a person may change is updated on rows that already exist:
-- a recording's details, a cut's times and a picture's moment stay as they were first written.
create function save_case(base integer, input jsonb, samples jsonb, what text) returns integer language plpgsql set search_path = public, pg_temp as $$
declare
  ws uuid := current_workspace();
  this_case uuid := (input ->> 'id')::uuid;
  patient jsonb := input -> 'patient';
  idle jsonb := input -> 'idle';
  saved integer;
begin
  if ws is null then raise exception 'unknown' using errcode = 'EC401'; end if;

  if base = 0 then
    if (select count(*) >= 200 from cases where workspace_id = ws) then raise exception 'full' using errcode = 'EC429'; end if;
    insert into cases (workspace_id, id, hospital_number, patient_name, patient_age, patient_sex, department_id, department_name, procedure_name, doctor, idle_status, idle_in, idle_out, idle_reason, created_at)
      values (ws, this_case, patient ->> 'hospitalNumber', patient ->> 'name', (patient ->> 'age')::smallint, patient ->> 'sex',
        (input #>> '{department,id}')::uuid, input #>> '{department,name}', input ->> 'procedure', input ->> 'doctor',
        idle ->> 'status', (idle ->> 'in')::double precision, (idle ->> 'out')::double precision, idle ->> 'reason', (input ->> 'createdAt')::timestamptz)
      on conflict (workspace_id, id) do nothing returning revision into saved;
  else
    update cases set revision = revision + 1, updated_at = now(),
        hospital_number = patient ->> 'hospitalNumber', patient_name = patient ->> 'name', patient_age = (patient ->> 'age')::smallint, patient_sex = patient ->> 'sex',
        procedure_name = input ->> 'procedure', doctor = input ->> 'doctor',
        idle_status = idle ->> 'status', idle_in = (idle ->> 'in')::double precision, idle_out = (idle ->> 'out')::double precision, idle_reason = idle ->> 'reason'
      where workspace_id = ws and id = this_case and revision = base returning revision into saved;
  end if;
  if saved is null then raise exception 'stale' using errcode = 'EC409'; end if;

  insert into tracks (workspace_id, id, case_id, channel_id, channel_name, position, file, playback_file, sample, start_offset, duration, width, height, fps, codec, bytes, sha256, source)
    select ws, (t ->> 'id')::uuid, this_case, (t ->> 'channelId')::uuid, t ->> 'channelName', n - 1, t ->> 'file', t ->> 'playbackFile', (samples ->> (t ->> 'id'))::smallint,
        (t ->> 'offset')::double precision, (t ->> 'duration')::double precision, (t ->> 'width')::integer, (t ->> 'height')::integer, (t ->> 'fps')::double precision, t ->> 'codec', (t ->> 'bytes')::bigint, t ->> 'sha256', t ->> 'source'
      from jsonb_array_elements(input -> 'tracks') with ordinality as e (t, n)
    on conflict (workspace_id, id) do update set start_offset = excluded.start_offset
      where tracks.case_id = this_case and tracks.start_offset is distinct from excluded.start_offset;

  insert into cuts (workspace_id, id, case_id, cut_in, cut_out, made_by, accepted_by, created_at, restored_at)
    select ws, (c ->> 'id')::uuid, this_case, (c ->> 'in')::double precision, (c ->> 'out')::double precision, c ->> 'by', c ->> 'acceptedBy', (c ->> 'createdAt')::timestamptz, (c ->> 'restoredAt')::timestamptz
      from jsonb_array_elements(input -> 'cuts') as c
    on conflict (workspace_id, id) do update set restored_at = excluded.restored_at
      where cuts.case_id = this_case and cuts.restored_at is distinct from excluded.restored_at;

  insert into stills (workspace_id, id, case_id, track_id, t, file, created_at, removed_at)
    select ws, (s ->> 'id')::uuid, this_case, (s ->> 'trackId')::uuid, (s ->> 't')::double precision, s ->> 'file', (s ->> 'createdAt')::timestamptz, (s ->> 'removedAt')::timestamptz
      from jsonb_array_elements(input -> 'stills') as s
    on conflict (workspace_id, id) do update set removed_at = excluded.removed_at
      where stills.case_id = this_case and stills.removed_at is distinct from excluded.removed_at;

  insert into audit_events (workspace_id, case_id, action) values (ws, this_case, what);
  return saved;
end $$;

-- Everything one browser saved, in the app's own shape. Null when there is no such workspace.
create function load_workspace() returns jsonb language sql stable set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'revision', w.settings_revision,
    'departments', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'channels',
        (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'device', c.device) order by c.position), '[]')
          from channels c where c.workspace_id = w.id and c.department_id = d.id and c.removed_at is null)) order by d.position), '[]')
      from departments d where d.workspace_id = w.id and d.removed_at is null),
    'cases', (select coalesce(jsonb_agg(jsonb_build_object(
        'revision', c.revision,
        'samples', (select coalesce(jsonb_object_agg(t.id, t.sample), '{}') from tracks t where t.workspace_id = w.id and t.case_id = c.id and t.sample is not null),
        'case', jsonb_build_object(
          'version', 1, 'id', c.id, 'createdAt', iso(c.created_at), 'procedure', c.procedure_name, 'doctor', c.doctor,
          'patient', jsonb_build_object('hospitalNumber', c.hospital_number, 'name', c.patient_name, 'age', c.patient_age, 'sex', c.patient_sex),
          'department', jsonb_build_object('id', c.department_id, 'name', c.department_name),
          'idle', jsonb_build_object('status', c.idle_status, 'in', c.idle_in, 'out', c.idle_out, 'reason', c.idle_reason),
          'exports', '[]'::jsonb,
          'tracks', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'channelId', t.channel_id, 'channelName', t.channel_name, 'file', t.file, 'playbackFile', t.playback_file,
              'offset', t.start_offset, 'duration', t.duration, 'width', t.width, 'height', t.height, 'fps', t.fps, 'codec', t.codec, 'bytes', t.bytes, 'sha256', t.sha256, 'source', t.source) order by t.position), '[]')
            from tracks t where t.workspace_id = w.id and t.case_id = c.id),
          'cuts', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'in', x.cut_in, 'out', x.cut_out, 'by', x.made_by, 'acceptedBy', x.accepted_by, 'createdAt', iso(x.created_at), 'restoredAt', iso(x.restored_at)) order by x.created_at, x.id), '[]')
            from cuts x where x.workspace_id = w.id and x.case_id = c.id),
          'stills', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'trackId', s.track_id, 't', s.t, 'file', s.file, 'createdAt', iso(s.created_at), 'removedAt', iso(s.removed_at)) order by s.created_at, s.id), '[]')
            from stills s where s.workspace_id = w.id and s.case_id = c.id)
        ))), '[]') from cases c where c.workspace_id = w.id),
    'audit', (select coalesce(jsonb_agg(jsonb_build_object('at', iso(a.at), 'action', a.action, 'caseId', a.case_id) order by a.id), '[]')
      from (select * from audit_events where workspace_id = w.id order by id desc limit 500) a)
  ) from workspaces w where w.id = current_workspace()
$$;

revoke all on all tables in schema public from public;
revoke all on all functions in schema public from public;
grant usage on schema public to endocare_app;
grant select, insert, update on workspaces, departments, channels, cases, tracks, cuts, stills to endocare_app;
grant select, insert on audit_events to endocare_app;
grant execute on all functions in schema public to endocare_app;
