-- From a demo with one workspace per browser to a beta where people register and share their organisation's cases.
-- Neon Auth keeps the passwords and checks who someone is, in its own schema. This decides what they may see.
-- The demo's rows belonged to nobody who could sign in, so they are cleared.

drop function load_workspace();
drop function save_case(integer, jsonb, jsonb, text);
drop function save_departments(integer, jsonb);
drop function too_many_new_workspaces();
delete from cases;
delete from workspaces;

drop policy own on workspaces;
drop index workspaces_created_at;
alter table workspaces drop column token_hash;
alter table workspaces add column name text not null check (char_length(name) between 1 and 80);
-- Which camera is which differs per computer, so each browser remembers that itself
alter table channels drop column device;
alter table tracks drop column sample;

create table staff (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  email text not null check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+$' and char_length(email) <= 254),
  name text not null check (char_length(name) between 1 and 120),
  role text not null check (role in ('admin', 'staff')),
  created_at timestamptz not null default now(),
  -- Null while they have been invited but haven't said yes
  joined_at timestamptz,
  removed_at timestamptz,
  primary key (workspace_id, id),
  unique (workspace_id, email)
);
-- One team per address, so a sign-in always leads to the same place. Any team may invite an address.
create unique index staff_joined on staff (email) where joined_at is not null and removed_at is null;
create index staff_invited on staff (email) where joined_at is null and removed_at is null;

-- What each department does, and which of its channels that needs. No channels chosen means all of them.
create table procedures (
  workspace_id uuid not null,
  id uuid not null,
  department_id uuid not null,
  name text not null check (char_length(name) between 1 and 200),
  position smallint not null check (position >= 0),
  removed_at timestamptz,
  primary key (workspace_id, id),
  foreign key (workspace_id, department_id) references departments (workspace_id, id) on delete cascade
);
create index procedures_department on procedures (workspace_id, department_id);

create table procedure_channels (
  workspace_id uuid not null,
  procedure_id uuid not null,
  channel_id uuid not null,
  primary key (workspace_id, procedure_id, channel_id),
  foreign key (workspace_id, procedure_id) references procedures (workspace_id, id) on delete cascade,
  foreign key (workspace_id, channel_id) references channels (workspace_id, id) on delete cascade
);
create index procedure_channels_channel on procedure_channels (workspace_id, channel_id);

-- Someone who has registered but has no team yet has a session without one
create table sessions (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  email text not null,
  person_name text not null check (char_length(person_name) between 1 and 120),
  workspace_id uuid,
  staff_id uuid,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  foreign key (workspace_id, staff_id) references staff (workspace_id, id) on delete cascade,
  constraint both_or_neither check ((workspace_id is null) = (staff_id is null))
);
create index sessions_staff on sessions (workspace_id, staff_id);
create index sessions_expiry on sessions (expires_at);

-- Addresses whose password was chosen by someone who could also read their mail. Without this, a stranger could register
-- an address first and keep a working password after its owner confirms it or signs in with Google.
create table proven_passwords (
  email text primary key check (email = lower(email)),
  at timestamptz not null default now()
);

-- Kept for 15 minutes, to slow down guessing and stop someone flooding a mailbox
create table sign_in_attempts (
  id bigint generated always as identity primary key,
  who text not null check (char_length(who) <= 300),
  at timestamptz not null default now()
);
create index sign_in_attempts_recent on sign_in_attempts (who, at);
create index sign_in_attempts_old on sign_in_attempts (at);

create table exports (
  workspace_id uuid not null,
  id uuid not null,
  case_id uuid not null,
  mode text not null check (mode in ('fast', 'exact')),
  files text[] not null check (cardinality(files) between 1 and 500),
  created_at timestamptz not null,
  primary key (workspace_id, id),
  foreign key (workspace_id, case_id) references cases (workspace_id, id) on delete cascade
);
create index exports_case on exports (workspace_id, case_id);

-- Every file someone was allowed to send. Trying the same one again counts once.
create table uploads (
  workspace_id uuid not null,
  id uuid not null,
  kind text not null check (kind in ('track', 'poster', 'still')),
  case_id uuid not null,
  bytes bigint not null check (bytes > 0),
  created_at timestamptz not null default now(),
  primary key (workspace_id, id, kind),
  foreign key (workspace_id, case_id) references cases (workspace_id, id) on delete cascade
);
create index uploads_case on uploads (workspace_id, case_id);

alter table audit_events add column staff_id uuid not null;
alter table audit_events add foreign key (workspace_id, staff_id) references staff (workspace_id, id);
create index audit_events_staff on audit_events (workspace_id, staff_id);

alter table staff enable row level security;
alter table procedures enable row level security;
alter table procedure_channels enable row level security;
alter table sessions enable row level security;
alter table sign_in_attempts enable row level security;
alter table proven_passwords enable row level security;
alter table exports enable row level security;
alter table uploads enable row level security;

-- Who is asking. These read tables the API's role can't, so they run as the owner.
create or replace function current_workspace() returns uuid language sql stable security definer set search_path = public, pg_temp
  as $$ select s.workspace_id from sessions s join staff p on p.workspace_id = s.workspace_id and p.id = s.staff_id
    where s.token_hash = current_token_hash() and s.expires_at > now() and p.removed_at is null $$;
create function current_staff() returns uuid language sql stable security definer set search_path = public, pg_temp
  as $$ select s.staff_id from sessions s join staff p on p.workspace_id = s.workspace_id and p.id = s.staff_id
    where s.token_hash = current_token_hash() and s.expires_at > now() and p.removed_at is null $$;

create policy own on workspaces to endocare_app using (id = (select current_workspace())) with check (id = (select current_workspace()));
create policy own on staff to endocare_app using (workspace_id = (select current_workspace()));
create policy own on procedures to endocare_app using (workspace_id = (select current_workspace())) with check (workspace_id = (select current_workspace()));
create policy own on procedure_channels to endocare_app using (workspace_id = (select current_workspace())) with check (workspace_id = (select current_workspace()));
create policy own on exports to endocare_app using (workspace_id = (select current_workspace())) with check (workspace_id = (select current_workspace()));
create policy own on uploads to endocare_app using (workspace_id = (select current_workspace())) with check (workspace_id = (select current_workspace()));
drop policy own on audit_events;
create policy read_own on audit_events for select to endocare_app using (workspace_id = (select current_workspace()));
-- Nobody can write an entry in a colleague's name
create policy write_own on audit_events for insert to endocare_app with check (workspace_id = (select current_workspace()) and staff_id = (select current_staff()));

/* Signing in. The API calls these around its own calls to Neon Auth. */

create function may_try(who_asks text, most integer) returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  -- One at a time per name, so that many at once can't slip through together
  perform pg_advisory_xact_lock(hashtextextended(who_asks, 0));
  delete from sign_in_attempts where at < now() - interval '15 minutes';
  if (select count(*) from sign_in_attempts where who = who_asks) >= most then return false; end if;
  insert into sign_in_attempts (who) values (who_asks);
  return true;
end $$;

-- Only for an address Neon Auth says is verified
create function open_session(address text, called text) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  person staff;
begin
  select * into person from staff where email = lower(address) and joined_at is not null and removed_at is null;
  delete from sessions where expires_at < now();
  insert into sessions (token_hash, email, person_name, workspace_id, staff_id, expires_at)
    values (current_token_hash(), lower(address), called, person.workspace_id, person.id, now() + interval '12 hours');
  if person.id is not null then
    insert into audit_events (workspace_id, staff_id, action) values (person.workspace_id, person.id, 'staff.signin');
  end if;
end $$;

-- Someone may be signed in on two devices and choose on both
create function one_team_only(me sessions) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('team:' || me.email, 0));
  if exists (select from staff where email = me.email and joined_at is not null and removed_at is null) then raise exception 'taken' using errcode = 'EC410'; end if;
end $$;

-- A new organisation, with whoever makes it as its admin
create function create_team(team_name text, department_name text) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  me sessions;
  ws uuid;
  person uuid;
begin
  select * into me from sessions where token_hash = current_token_hash() and expires_at > now() for update;
  if not found then raise exception 'signed out' using errcode = 'EC401'; end if;
  perform one_team_only(me);
  insert into workspaces (name) values (team_name) returning id into ws;
  insert into departments (workspace_id, id, name, position) values (ws, gen_random_uuid(), department_name, 0);
  insert into staff (workspace_id, email, name, role, joined_at) values (ws, me.email, me.person_name, 'admin', now()) returning id into person;
  update sessions set workspace_id = ws, staff_id = person where email = me.email and staff_id is null;
  insert into audit_events (workspace_id, staff_id, action) values (ws, person, 'staff.signin');
end $$;

-- Joining is their choice: otherwise any team could claim an address and be handed that person's cases
create function join_team(invited uuid) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  me sessions;
begin
  select * into me from sessions where token_hash = current_token_hash() and expires_at > now() for update;
  if not found then raise exception 'signed out' using errcode = 'EC401'; end if;
  perform one_team_only(me);
  update staff set joined_at = now() where workspace_id = invited and email = me.email and joined_at is null and removed_at is null returning id into me.staff_id;
  if me.staff_id is null then raise exception 'gone' using errcode = 'EC412'; end if;
  update sessions set workspace_id = invited, staff_id = me.staff_id where email = me.email and staff_id is null;
  insert into audit_events (workspace_id, staff_id, action) values (invited, me.staff_id, 'staff.signin');
end $$;

create function prove_password(address text) returns void language sql security definer set search_path = public, pg_temp
  as $$ insert into proven_passwords (email) values (lower(address)) on conflict (email) do update set at = now() $$;
create function password_proven(address text) returns boolean language sql stable security definer set search_path = public, pg_temp
  as $$ select exists (select from proven_passwords where email = lower(address)) $$;

create function load_newcomer() returns jsonb language sql stable security definer set search_path = public, pg_temp
  as $$ select jsonb_build_object('newcomer', s.person_name, 'invites',
      (select coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'name', w.name) order by p.created_at), '[]') from staff p join workspaces w on w.id = p.workspace_id
        where p.email = s.email and p.joined_at is null and p.removed_at is null))
    from sessions s where s.token_hash = current_token_hash() and s.expires_at > now() and s.staff_id is null $$;

create function close_session() returns void language sql security definer set search_path = public, pg_temp
  as $$ delete from sessions where token_hash = current_token_hash() $$;

create function close_sessions_of(address text) returns void language sql security definer set search_path = public, pg_temp
  as $$ delete from sessions where email = lower(address) $$;

/* The team */

create function need_admin() returns uuid language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if current_workspace() is null then raise exception 'signed out' using errcode = 'EC401'; end if;
  if (select role from staff where workspace_id = current_workspace() and id = current_staff()) <> 'admin' then raise exception 'not admin' using errcode = 'EC403'; end if;
  return current_workspace();
end $$;

create function add_staff(address text, person_name text, person_role text) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  ws uuid := need_admin();
  added uuid;
begin
  if (select count(*) from staff where workspace_id = ws and removed_at is null) >= 200 then raise exception 'full' using errcode = 'EC429'; end if;
  insert into staff (workspace_id, email, name, role) values (ws, lower(address), person_name, person_role)
    on conflict (workspace_id, email) do update set name = excluded.name, role = excluded.role, removed_at = null, joined_at = null
      where staff.removed_at is not null
    returning id into added;
  if added is null then raise exception 'taken' using errcode = 'EC410'; end if;
  insert into audit_events (workspace_id, staff_id, action) values (ws, current_staff(), 'staff.add');
end $$;

-- An admin can't remove themselves, so a team always keeps one
create function remove_staff(person uuid) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  ws uuid := need_admin();
begin
  -- Two admins removing each other wait here, and the second is no longer one
  perform from workspaces where id = ws for update;
  perform need_admin();
  if person = current_staff() then raise exception 'yourself' using errcode = 'EC411'; end if;
  update staff set removed_at = now() where workspace_id = ws and id = person and removed_at is null;
  delete from sessions where workspace_id = ws and staff_id = person;
  insert into audit_events (workspace_id, staff_id, action) values (ws, current_staff(), 'staff.remove');
end $$;

/* Reading. All of these run as the API's role, so row level security applies. */

create function load_me() returns jsonb language sql stable set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'team', jsonb_build_object('id', w.id, 'name', w.name), 'revision', w.settings_revision,
    'staff', (select jsonb_build_object('id', p.id, 'name', p.name, 'email', p.email, 'role', p.role, 'invited', false) from staff p where p.workspace_id = w.id and p.id = current_staff()),
    'departments', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'channels',
        (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.position), '[]')
          from channels c where c.workspace_id = w.id and c.department_id = d.id and c.removed_at is null),
        'procedures', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'channelIds',
            (select coalesce(jsonb_agg(x.channel_id), '[]') from procedure_channels x join channels c on c.workspace_id = x.workspace_id and c.id = x.channel_id and c.removed_at is null
              where x.workspace_id = w.id and x.procedure_id = p.id)) order by p.position), '[]')
          from procedures p where p.workspace_id = w.id and p.department_id = d.id and p.removed_at is null)) order by d.position), '[]')
      from departments d where d.workspace_id = w.id and d.removed_at is null)
  ) from workspaces w where w.id = current_workspace()
$$;

create function load_staff() returns jsonb language sql stable set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'email', email, 'role', role, 'invited', joined_at is null) order by lower(name), id), '[]')
    from staff where workspace_id = current_workspace() and removed_at is null
$$;

create function load_case(wanted uuid) returns jsonb language sql stable set search_path = public, pg_temp as $$
  select jsonb_build_object('revision', c.revision, 'case', jsonb_build_object(
    'version', 1, 'id', c.id, 'createdAt', iso(c.created_at), 'procedure', c.procedure_name, 'doctor', c.doctor,
    'patient', jsonb_build_object('hospitalNumber', c.hospital_number, 'name', c.patient_name, 'age', c.patient_age, 'sex', c.patient_sex),
    'department', jsonb_build_object('id', c.department_id, 'name', c.department_name),
    'idle', jsonb_build_object('status', c.idle_status, 'in', c.idle_in, 'out', c.idle_out, 'reason', c.idle_reason),
    'tracks', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'channelId', t.channel_id, 'channelName', t.channel_name, 'file', t.file, 'playbackFile', t.playback_file,
        'offset', t.start_offset, 'duration', t.duration, 'width', t.width, 'height', t.height, 'fps', t.fps, 'codec', t.codec, 'bytes', t.bytes, 'sha256', t.sha256, 'source', t.source) order by t.position, t.id), '[]')
      from tracks t where t.workspace_id = c.workspace_id and t.case_id = c.id),
    'cuts', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'in', x.cut_in, 'out', x.cut_out, 'by', x.made_by, 'acceptedBy', x.accepted_by, 'createdAt', iso(x.created_at), 'restoredAt', iso(x.restored_at)) order by x.created_at, x.id), '[]')
      from cuts x where x.workspace_id = c.workspace_id and x.case_id = c.id),
    'stills', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'trackId', s.track_id, 't', s.t, 'file', s.file, 'createdAt', iso(s.created_at), 'removedAt', iso(s.removed_at)) order by s.created_at, s.id), '[]')
      from stills s where s.workspace_id = c.workspace_id and s.case_id = c.id),
    'exports', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'mode', e.mode, 'createdAt', iso(e.created_at), 'files', e.files) order by e.created_at, e.id), '[]')
      from exports e where e.workspace_id = c.workspace_id and e.case_id = c.id)
  )) from cases c where c.workspace_id = current_workspace() and c.id = wanted
$$;

create function load_cases() returns jsonb language sql stable set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'createdAt', iso(c.created_at), 'procedure', c.procedure_name, 'doctor', c.doctor,
    'patient', jsonb_build_object('hospitalNumber', c.hospital_number, 'name', c.patient_name, 'age', c.patient_age, 'sex', c.patient_sex),
    'departmentId', c.department_id, 'departmentName', c.department_name,
    'duration', coalesce(t.duration, 0), 'trackCount', coalesce(t.count, 0), 'posterTrackId', t.first,
    'stillCount', (select count(*) from stills s where s.workspace_id = c.workspace_id and s.case_id = c.id and s.removed_at is null),
    'trashCount', (select count(*) from cuts x where x.workspace_id = c.workspace_id and x.case_id = c.id and x.restored_at is null)
  ) order by c.created_at desc), '[]')
  from cases c left join lateral (
    select max(start_offset + duration) as duration, count(*) as count, (array_agg(id order by position, id))[1] as first
      from tracks where workspace_id = c.workspace_id and case_id = c.id) t on true
  where c.workspace_id = current_workspace()
$$;

create function load_trash() returns jsonb language sql stable set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('caseId', c.id, 'departmentName', c.department_name, 'caseCreatedAt', iso(c.created_at),
    'patient', jsonb_build_object('hospitalNumber', c.hospital_number, 'name', c.patient_name, 'age', c.patient_age, 'sex', c.patient_sex), 'item', i.item)), '[]')
  from cases c join lateral (
    select jsonb_build_object('kind', 'cut', 'cut', jsonb_build_object('id', x.id, 'in', x.cut_in, 'out', x.cut_out, 'by', x.made_by, 'acceptedBy', x.accepted_by, 'createdAt', iso(x.created_at), 'restoredAt', null)) as item
      from cuts x where x.workspace_id = c.workspace_id and x.case_id = c.id and x.restored_at is null
    union all
    select jsonb_build_object('kind', 'still', 'still', jsonb_build_object('id', s.id, 'trackId', s.track_id, 't', s.t, 'file', s.file, 'createdAt', iso(s.created_at), 'removedAt', iso(s.removed_at)))
      from stills s where s.workspace_id = c.workspace_id and s.case_id = c.id and s.removed_at is not null) i on true
  where c.workspace_id = current_workspace()
$$;

create function load_audit(wanted uuid) returns jsonb language sql stable set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('at', iso(a.at), 'who', p.name, 'action', a.action, 'caseId', a.case_id, 'detail', '') order by a.id), '[]')
  from (select * from audit_events where workspace_id = current_workspace() and (wanted is null or case_id = wanted) order by id desc limit 1000) a
  join staff p on p.workspace_id = a.workspace_id and p.id = a.staff_id
$$;

/* Writing */

create function save_departments(base integer, input jsonb) returns void language plpgsql set search_path = public, pg_temp as $$
declare
  ws uuid := current_workspace();
begin
  if ws is null then raise exception 'signed out' using errcode = 'EC401'; end if;
  update workspaces set settings_revision = settings_revision + 1, updated_at = now() where id = ws and settings_revision = base;
  if not found then raise exception 'stale' using errcode = 'EC409'; end if;

  insert into departments (workspace_id, id, name, position)
    select ws, (d ->> 'id')::uuid, d ->> 'name', n - 1 from jsonb_array_elements(input) with ordinality as e (d, n)
    on conflict (workspace_id, id) do update set name = excluded.name, position = excluded.position, removed_at = null;
  insert into channels (workspace_id, id, department_id, name, position)
    select ws, (c ->> 'id')::uuid, (d ->> 'id')::uuid, c ->> 'name', n - 1
      from jsonb_array_elements(input) as d, jsonb_array_elements(d -> 'channels') with ordinality as e (c, n)
    on conflict (workspace_id, id) do update set department_id = excluded.department_id, name = excluded.name, position = excluded.position, removed_at = null;
  insert into procedures (workspace_id, id, department_id, name, position)
    select ws, (p ->> 'id')::uuid, (d ->> 'id')::uuid, p ->> 'name', n - 1
      from jsonb_array_elements(input) as d, jsonb_array_elements(coalesce(d -> 'procedures', '[]')) with ordinality as e (p, n)
    on conflict (workspace_id, id) do update set department_id = excluded.department_id, name = excluded.name, position = excluded.position, removed_at = null;
  delete from procedure_channels where workspace_id = ws;
  insert into procedure_channels (workspace_id, procedure_id, channel_id)
    select distinct ws, (p ->> 'id')::uuid, chosen::uuid
      from jsonb_array_elements(input) as d, jsonb_array_elements(coalesce(d -> 'procedures', '[]')) as p, jsonb_array_elements_text(p -> 'channelIds') as chosen;
  update procedures set removed_at = now() where workspace_id = ws and removed_at is null
    and id not in (select (p ->> 'id')::uuid from jsonb_array_elements(input) as d, jsonb_array_elements(coalesce(d -> 'procedures', '[]')) as p);
  update departments set removed_at = now() where workspace_id = ws and removed_at is null
    and id not in (select (d ->> 'id')::uuid from jsonb_array_elements(input) as d);
  update channels set removed_at = now() where workspace_id = ws and removed_at is null
    and id not in (select (c ->> 'id')::uuid from jsonb_array_elements(input) as d, jsonb_array_elements(d -> 'channels') as c);
  insert into audit_events (workspace_id, staff_id, action) values (ws, current_staff(), 'settings.departments');
end $$;

-- Saves a whole case in one go and answers with it as stored. Only what a person may change is updated on rows that
-- already exist: a recording's details, a cut's times and a picture's moment stay as they were first written.
create function save_case(base integer, input jsonb, what text) returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  ws uuid := current_workspace();
  me uuid := current_staff();
  this_case uuid := (input ->> 'id')::uuid;
  patient jsonb := input -> 'patient';
  idle jsonb := input -> 'idle';
  saved integer;
begin
  if ws is null then raise exception 'signed out' using errcode = 'EC401'; end if;

  if base = 0 then
    insert into cases (workspace_id, id, hospital_number, patient_name, patient_age, patient_sex, department_id, department_name, procedure_name, doctor, idle_status, idle_in, idle_out, idle_reason, created_at)
      values (ws, this_case, patient ->> 'hospitalNumber', patient ->> 'name', (patient ->> 'age')::smallint, patient ->> 'sex',
        (input #>> '{department,id}')::uuid, input #>> '{department,name}', input ->> 'procedure', input ->> 'doctor',
        idle ->> 'status', (idle ->> 'in')::double precision, (idle ->> 'out')::double precision, idle ->> 'reason', now())
      on conflict (workspace_id, id) do nothing returning revision into saved;
  else
    update cases set revision = revision + 1, updated_at = now(),
        hospital_number = patient ->> 'hospitalNumber', patient_name = patient ->> 'name', patient_age = (patient ->> 'age')::smallint, patient_sex = patient ->> 'sex',
        procedure_name = input ->> 'procedure', doctor = input ->> 'doctor',
        idle_status = idle ->> 'status', idle_in = (idle ->> 'in')::double precision, idle_out = (idle ->> 'out')::double precision, idle_reason = idle ->> 'reason'
      where workspace_id = ws and id = this_case and revision = base returning revision into saved;
  end if;
  if saved is null then raise exception 'stale' using errcode = 'EC409'; end if;

  insert into tracks (workspace_id, id, case_id, channel_id, channel_name, position, file, playback_file, start_offset, duration, width, height, fps, codec, bytes, sha256, source)
    select ws, (t ->> 'id')::uuid, this_case, (t ->> 'channelId')::uuid, t ->> 'channelName', n - 1, t ->> 'file', t ->> 'playbackFile',
        (t ->> 'offset')::double precision, (t ->> 'duration')::double precision, (t ->> 'width')::integer, (t ->> 'height')::integer, (t ->> 'fps')::double precision, t ->> 'codec', (t ->> 'bytes')::bigint, t ->> 'sha256', t ->> 'source'
      from jsonb_array_elements(input -> 'tracks') with ordinality as e (t, n)
    on conflict (workspace_id, id) do update set start_offset = excluded.start_offset
      where tracks.case_id = this_case and tracks.start_offset is distinct from excluded.start_offset;

  insert into cuts (workspace_id, id, case_id, cut_in, cut_out, made_by, accepted_by, created_at, restored_at)
    select ws, (c ->> 'id')::uuid, this_case, (c ->> 'in')::double precision, (c ->> 'out')::double precision, c ->> 'by', (select name from staff where workspace_id = ws and id = me), now(), (c ->> 'restoredAt')::timestamptz
      from jsonb_array_elements(input -> 'cuts') as c
    on conflict (workspace_id, id) do update set restored_at = excluded.restored_at
      where cuts.case_id = this_case and cuts.restored_at is distinct from excluded.restored_at;

  insert into stills (workspace_id, id, case_id, track_id, t, file, created_at, removed_at)
    select ws, (s ->> 'id')::uuid, this_case, (s ->> 'trackId')::uuid, (s ->> 't')::double precision, s ->> 'file', now(), (s ->> 'removedAt')::timestamptz
      from jsonb_array_elements(input -> 'stills') as s
    on conflict (workspace_id, id) do update set removed_at = excluded.removed_at
      where stills.case_id = this_case and stills.removed_at is distinct from excluded.removed_at;

  insert into exports (workspace_id, id, case_id, mode, files, created_at)
    select ws, (e ->> 'id')::uuid, this_case, e ->> 'mode', array(select jsonb_array_elements_text(e -> 'files')), now()
      from jsonb_array_elements(input -> 'exports') as e
    on conflict (workspace_id, id) do nothing;

  insert into audit_events (workspace_id, staff_id, case_id, action) values (ws, me, this_case, what);
  return load_case(this_case);
end $$;

-- Checking files changes nothing, but it is worth an entry
create function note(wanted uuid, what text) returns void language plpgsql set search_path = public, pg_temp as $$
begin
  if not exists (select from cases where workspace_id = current_workspace() and id = wanted) then raise exception 'gone' using errcode = 'EC404'; end if;
  insert into audit_events (workspace_id, staff_id, case_id, action) values (current_workspace(), current_staff(), wanted, what);
end $$;

-- A file may be sent only for a case of the team, never over one that is already recorded, and up to 50 GB per team
create function start_upload(wanted uuid, item uuid, what text, size bigint) returns uuid language plpgsql set search_path = public, pg_temp as $$
declare
  ws uuid := current_workspace();
begin
  if not exists (select from cases where workspace_id = ws and id = wanted)
    or exists (select from tracks where workspace_id = ws and id = item)
    or exists (select from stills where workspace_id = ws and id = item) then raise exception 'gone' using errcode = 'EC404'; end if;
  perform pg_advisory_xact_lock(hashtextextended('uploads:' || ws, 0));
  if size + (select coalesce(sum(bytes), 0) from uploads where workspace_id = ws and (id, kind) <> (item, what)) > 50 * 1024::bigint ^ 3 then
    raise exception 'full' using errcode = 'EC413';
  end if;
  insert into uploads (workspace_id, id, kind, case_id, bytes) values (ws, item, what, wanted, size)
    on conflict (workspace_id, id, kind) do update set bytes = excluded.bytes where uploads.case_id = excluded.case_id;
  return ws;
end $$;

revoke all on all tables in schema public from public;
revoke all on all functions in schema public from public;
revoke insert on workspaces from endocare_app;
grant select on staff to endocare_app;
-- Once written, a recording can only be lined up, and a cut or picture only trashed and restored
revoke update on tracks, cuts, stills from endocare_app;
grant update (start_offset) on tracks to endocare_app;
grant update (restored_at) on cuts to endocare_app;
grant update (removed_at) on stills to endocare_app;
grant select, insert on exports to endocare_app;
grant select, insert, update on uploads to endocare_app;
grant select, insert, update on procedures to endocare_app;
grant select, insert, delete on procedure_channels to endocare_app;
grant execute on all functions in schema public to endocare_app;
