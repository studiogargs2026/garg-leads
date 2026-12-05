-- Garg Leads database (Kirti 2026-12-05). Run once in a fresh Supabase project.
-- Every enquiry from Meta ads, walk-ins and scouting in one place, given to a salesperson, with calls,
-- follow-up dates, showroom visit, selection and quotation tracked, so the manager sees everything
-- without chasing anyone.
--
-- Who sees what: a salesperson sees and updates only the leads given to them; admins see and change all,
-- and are the only ones who can give a lead to someone else or delete one.
-- Meta leads (and any lead an admin adds without picking a person) go to the next person in turn
-- (round robin) among the staff marked "in rotation".

-- Staff list. Only these emails can make an account (functions/signup); access and role follow this
-- list, so switching someone off cuts their access at once.
create table public.staff (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(trim(email))),
  full_name text not null,
  phone text,
  role text not null default 'sales' check (role in ('admin', 'coordinator', 'sales')),   -- coordinator: sees and hands out all leads
  active boolean not null default true,
  in_rotation boolean not null default false,    -- gets new leads in turn (off: the coordinator hands them out)
  last_assigned_at timestamptz,                  -- whose turn it is
  created_at timestamptz not null default now()
);

create or replace function public.my_staff_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from staff where email = lower(auth.jwt() ->> 'email') and active
$$;
create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from staff where email = lower(auth.jwt() ->> 'email') and active)
$$;
-- Admins manage the staff list; admins and the coordinator see every lead and hand them out.
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from staff where email = lower(auth.jwt() ->> 'email') and active and role = 'admin')
$$;
create or replace function public.is_manager() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from staff where email = lower(auth.jwt() ->> 'email') and active and role in ('admin', 'coordinator'))
$$;
revoke execute on function public.my_staff_id(), public.is_staff(), public.is_admin(), public.is_manager() from public, anon;
grant execute on function public.my_staff_id(), public.is_staff(), public.is_admin(), public.is_manager() to authenticated;

alter table public.staff enable row level security;
create policy staff_read on public.staff for select to authenticated using (public.is_staff());
create policy staff_admin on public.staff for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.staff to authenticated;

-- An admin cannot switch off or demote themselves, so there is always someone who can manage the list.
create or replace function public.staff_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if old.email = lower(auth.jwt() ->> 'email') then raise exception 'You cannot remove yourself.'; end if;
    return old;
  end if;
  if tg_op = 'UPDATE' and old.email = lower(auth.jwt() ->> 'email') and (not new.active or new.role <> 'admin') then
    raise exception 'You cannot switch off your own admin access.';
  end if;
  return new;
end;
$$;
create trigger staff_guard before update or delete on public.staff
  for each row execute function public.staff_guard();

create table public.leads (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  name text not null check (length(trim(name)) > 0),
  phone text,
  -- last 10 digits, to spot the same person coming in twice whatever way the number was written
  phone10 text generated always as (right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 10)) stored,
  email text,
  city text,
  requirement text,                        -- what they are looking for, e.g. "bathroom tiles, 3BHK flat"
  source text not null default 'walkin' check (source in ('meta', 'walkin', 'scouted', 'referral', 'other')),
  campaign text,                           -- Meta ad or form name, or where a scouted lead came from
  meta_lead_id text unique,                -- Meta's own id, so the same Meta lead is never added twice
  assigned_to uuid references public.staff on delete set null,
  assigned_at timestamptz,
  created_by uuid references public.staff on delete set null,
  -- Kirti 2026-12-05: three main groups (positive, negative, unanswered or other), each with its own
  -- sub-status from lead_options; 'new' until the first call.
  status text not null default 'new' check (status in ('new', 'positive', 'negative', 'other')),
  sub_status text,
  next_followup date,
  followup_time time,
  followup_note text,
  first_contact_at timestamptz,            -- for response time: given to a person → first call
  last_contact_at timestamptz,
  visited boolean not null default false,
  visited_on date,
  selection_done boolean not null default false,
  quotation_given boolean not null default false,
  quote_no text,
  quote_amount numeric,
  notes text
);
create index leads_assigned on public.leads (assigned_to, status);
create index leads_followup on public.leads (next_followup) where next_followup is not null;
create index leads_phone10 on public.leads (phone10);
create index leads_created on public.leads (created_at desc);

-- History of each lead: calls and notes typed by staff, and every change written automatically.
create table public.lead_activity (
  id bigint generated always as identity primary key,
  lead_id bigint not null references public.leads on delete cascade,
  at timestamptz not null default now(),
  by uuid default public.my_staff_id() references public.staff on delete set null,
  kind text not null check (kind in ('created', 'call', 'whatsapp', 'visit', 'note', 'status', 'assign', 'followup', 'progress')),
  text text
);
create index lead_activity_lead on public.lead_activity (lead_id, at desc);

-- Next person in turn; moves the turn on. Returns null when nobody is in the rotation.
create or replace function public.lead_next_agent() returns uuid
language plpgsql security definer set search_path = public as $$
declare
  pick uuid;
begin
  select id into pick from staff where active and in_rotation
   order by last_assigned_at nulls first, created_at, id limit 1 for update;
  if pick is not null then
    update staff set last_assigned_at = clock_timestamp() where id = pick;
  end if;
  return pick;
end;
$$;
revoke execute on function public.lead_next_agent() from public, anon, authenticated;

create or replace function public.leads_before_write() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  me uuid := my_staff_id();
  admin boolean := auth.uid() is null or is_manager();     -- no user = the Meta intake function
begin
  if tg_op = 'INSERT' then
    if not admin then
      new.assigned_to := me;                 -- a salesperson's own walk-in or scouted lead stays with them
    elsif new.assigned_to is null then
      new.assigned_to := lead_next_agent();
    end if;
    if new.assigned_to is not null then new.assigned_at := now(); end if;
    new.created_by := me;
    new.updated_at := now();
  else
    if not admin and (new.assigned_to is distinct from old.assigned_to or new.created_by is distinct from old.created_by
                      or new.meta_lead_id is distinct from old.meta_lead_id) then
      raise exception 'Only the coordinator or an admin can give a lead to someone else.';
    end if;
    if new.assigned_to is distinct from old.assigned_to then new.assigned_at := now(); end if;
    if old.status = 'new' and new.status <> 'new' and new.first_contact_at is null then new.first_contact_at := now(); end if;
    new.updated_at := now();
  end if;
  if new.visited and new.visited_on is null then new.visited_on := (now() at time zone 'Asia/Kolkata')::date; end if;
  if not new.visited then new.visited_on := null; end if;
  return new;
end;
$$;
create trigger leads_before_write before insert or update on public.leads
  for each row execute function public.leads_before_write();

create or replace function public.lead_status_label(s text) returns text language sql immutable as $$
  select case s when 'new' then 'New' when 'positive' then 'Positive' when 'negative' then 'Negative'
    when 'other' then 'Unanswered / other' else s end
$$;

-- Writes the history line for each change, so nobody has to.
create or replace function public.leads_after_write() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  me uuid := my_staff_id();
  who text;
  src text;
begin
  if tg_op = 'INSERT' then
    src := case new.source when 'meta' then 'Meta ad' when 'walkin' then 'walk-in' when 'scouted' then 'scouted'
             when 'referral' then 'referral' else 'other' end;
    insert into lead_activity (lead_id, by, kind, text) values (new.id, me, 'created',
      'Lead added (' || src || coalesce(', ' || nullif(new.campaign, ''), '') || ')');
    if new.assigned_to is not null then
      select full_name into who from staff where id = new.assigned_to;
      insert into lead_activity (lead_id, by, kind, text) values (new.id, me, 'assign', 'Given to ' || coalesce(who, 'a salesperson'));
    end if;
    return null;
  end if;
  if new.assigned_to is distinct from old.assigned_to then
    select full_name into who from staff where id = new.assigned_to;
    insert into lead_activity (lead_id, by, kind, text) values (new.id, me, 'assign',
      case when new.assigned_to is null then 'Taken back (no one)' else 'Given to ' || coalesce(who, 'a salesperson') end);
  end if;
  if new.status is distinct from old.status or new.sub_status is distinct from old.sub_status then
    insert into lead_activity (lead_id, by, kind, text) values (new.id, me, 'status',
      'Status: ' || lead_status_label(new.status) || coalesce(' · ' || nullif(new.sub_status, ''), ''));
  end if;
  if new.next_followup is distinct from old.next_followup or new.followup_time is distinct from old.followup_time
     or new.followup_type is distinct from old.followup_type then
    insert into lead_activity (lead_id, by, kind, text) values (new.id, me, 'followup',
      case when new.next_followup is null then 'Follow-up cleared'
           else 'Next: ' || lead_followup_label(new.followup_type) || ' on ' || to_char(new.next_followup, 'DD Mon YYYY') || coalesce(' ' || to_char(new.followup_time, 'HH12:MI AM'), '')
                || coalesce(': ' || nullif(new.followup_note, ''), '') end);
  end if;
  if new.visited is distinct from old.visited then
    insert into lead_activity (lead_id, by, kind, text) values (new.id, me, 'progress',
      case when new.visited then 'Visited the showroom' else 'Showroom visit unmarked' end);
  end if;
  if new.selection_done is distinct from old.selection_done then
    insert into lead_activity (lead_id, by, kind, text) values (new.id, me, 'progress',
      case when new.selection_done then 'Selection done' else 'Selection unmarked' end);
  end if;
  if new.quotation_given is distinct from old.quotation_given or new.quote_no is distinct from old.quote_no
     or new.quote_amount is distinct from old.quote_amount then
    insert into lead_activity (lead_id, by, kind, text) values (new.id, me, 'progress',
      case when new.quotation_given then 'Quotation given' || coalesce(' ' || nullif(new.quote_no, ''), '')
             || coalesce(', ₹' || to_char(new.quote_amount, 'FM99,99,99,99,999'), '')
           else 'Quotation unmarked' end);
  end if;
  return null;
end;
$$;
create trigger leads_after_write after insert or update on public.leads
  for each row execute function public.leads_after_write();

-- A logged call, WhatsApp or visit counts as contact.
create or replace function public.lead_activity_contact() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind in ('call', 'whatsapp', 'visit') then
    update leads set last_contact_at = greatest(last_contact_at, new.at), first_contact_at = coalesce(first_contact_at, new.at)
     where id = new.lead_id;
  end if;
  return null;
end;
$$;
create trigger lead_activity_contact after insert on public.lead_activity
  for each row execute function public.lead_activity_contact();

alter table public.leads enable row level security;
create policy leads_read on public.leads for select to authenticated
  using (public.is_manager() or (public.is_staff() and assigned_to = public.my_staff_id()));
create policy leads_add on public.leads for insert to authenticated
  with check (public.is_staff());
create policy leads_edit on public.leads for update to authenticated
  using (public.is_manager() or (public.is_staff() and assigned_to = public.my_staff_id()))
  with check (public.is_manager() or (public.is_staff() and assigned_to = public.my_staff_id()));
create policy leads_delete on public.leads for delete to authenticated using (public.is_manager());
grant select, insert, update, delete on public.leads to authenticated;
grant usage on schema public to authenticated;

alter table public.lead_activity enable row level security;
create policy lead_activity_read on public.lead_activity for select to authenticated
  using (exists (select 1 from public.leads l where l.id = lead_id));
create policy lead_activity_add on public.lead_activity for insert to authenticated
  with check (by = public.my_staff_id() and kind in ('call', 'whatsapp', 'visit', 'note')
              and exists (select 1 from public.leads l where l.id = lead_id));
create policy lead_activity_admin_delete on public.lead_activity for delete to authenticated using (public.is_admin());
grant select, insert, delete on public.lead_activity to authenticated;

-- Before adding a lead: is this number already with someone? Shows only the name, owner and status.
create or replace function public.lead_same_phone(p_phone text)
returns table (id bigint, name text, owner text, status text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select l.id, l.name, s.full_name, l.status, l.created_at
    from leads l left join staff s on s.id = l.assigned_to
   where public.is_staff()
     and length(right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10)) = 10
     and l.phone10 = right(regexp_replace(p_phone, '\D', '', 'g'), 10)
   order by l.created_at desc
   limit 5
$$;
revoke execute on function public.lead_same_phone(text) from public, anon;
grant execute on function public.lead_same_phone(text) to authenticated;

-- Admin: hand out every unassigned open lead in turn.
create or replace function public.lead_assign_waiting() returns integer
language plpgsql security definer set search_path = public as $$
declare
  r record;
  n integer := 0;
  who uuid;
begin
  if not is_manager() then raise exception 'Coordinator or admin only'; end if;
  for r in select id from leads where assigned_to is null and status in ('new', 'positive', 'other') order by created_at loop
    who := lead_next_agent();
    exit when who is null;
    update leads set assigned_to = who where id = r.id;
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke execute on function public.lead_assign_waiting() from public, anon;
grant execute on function public.lead_assign_waiting() to authenticated;

-- Meta Lead Ads intake (functions/meta-leads) and the CSV import both come through here.
-- Same Meta lead twice is ignored; returns the lead's id.
create or replace function public.lead_from_meta(p_meta_id text, p_name text, p_phone text, p_email text,
  p_city text, p_requirement text, p_campaign text, p_created timestamptz) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  lid bigint;
begin
  if auth.uid() is not null and not is_manager() then raise exception 'Coordinator or admin only'; end if;
  if p_meta_id is not null then
    select id into lid from leads where meta_lead_id = p_meta_id;
    if lid is not null then return lid; end if;
  end if;
  insert into leads (meta_lead_id, name, phone, email, city, requirement, campaign, source, created_at)
    values (p_meta_id, coalesce(nullif(trim(p_name), ''), 'Meta lead'), p_phone, p_email, p_city, p_requirement,
            p_campaign, 'meta', coalesce(p_created, now()))
    returning id into lid;
  return lid;
end;
$$;
revoke execute on function public.lead_from_meta(text, text, text, text, text, text, text, timestamptz) from public, anon;
grant execute on function public.lead_from_meta(text, text, text, text, text, text, text, timestamptz) to authenticated, service_role;

-- The sub-statuses under each main group. Admins change the list in the app.
create table public.lead_options (
  status text not null check (status in ('positive', 'negative', 'other')),
  label text not null check (length(trim(label)) > 0),
  sort integer not null default 0,
  closes boolean not null default false,    -- the lead is finished (won, lost): off the open lists
  primary key (status, label)
);
alter table public.lead_options enable row level security;
create policy lead_options_read on public.lead_options for select to authenticated using (public.is_staff());
create policy lead_options_admin on public.lead_options for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.lead_options to authenticated;
insert into public.lead_options (status, label, sort, closes) values
  ('positive', 'Hot: wants to buy soon', 1, false), ('positive', 'Warm: interested, comparing', 2, false),
  ('positive', 'Cold: maybe later', 3, false), ('positive', 'Visit planned', 4, false), ('positive', 'Order won', 5, true),
  ('negative', 'Not interested', 1, true), ('negative', 'Price too high', 2, true), ('negative', 'Bought elsewhere', 3, true),
  ('negative', 'Wrong number / fake', 4, true), ('negative', 'Outside our area', 5, true), ('negative', 'Order lost', 6, true),
  ('other', 'Did not answer', 1, false), ('other', 'Switched off / not reachable', 2, false), ('other', 'Asked to call back', 3, false),
  ('other', 'Other work (job, supplier, etc.)', 4, true);

-- Settings the Meta intake needs (page token, verify token). Never readable from the app.
create table public.app_secrets (
  key text primary key,
  value text not null
);
alter table public.app_secrets enable row level security;

-- Live updates in the app (new lead toasts, dashboards refreshing). Each person still only receives rows they may read.
alter publication supabase_realtime add table public.leads;
-- Kirti 2026-12-05 (2): colour per sub-status (hot red, warm amber, cold blue...), and what the next
-- follow-up is: a call, the client coming to the showroom for selection, or a site visit.
alter table public.lead_options add column if not exists color text not null default '#64748b' check (color ~ '^#[0-9a-fA-F]{6}$');
update public.lead_options set color = case label
  when 'Hot: wants to buy soon' then '#dc2626' when 'Warm: interested, comparing' then '#f59e0b'
  when 'Cold: maybe later' then '#2563eb' when 'Visit planned' then '#0e7c74' when 'Order won' then '#15803d'
  when 'Did not answer' then '#ea580c' when 'Switched off / not reachable' then '#ea580c' when 'Asked to call back' then '#ea580c'
  else '#64748b' end;
alter table public.leads add column if not exists followup_type text not null default 'call'
  check (followup_type in ('call', 'showroom', 'site'));

create or replace function public.lead_followup_label(t text) returns text language sql immutable as $$
  select case t when 'showroom' then 'Showroom visit / selection' when 'site' then 'Site visit' else 'Call' end
$$;
-- Meta lead intake (Kirti 2026-12-05): see functions/meta-leads.
create table if not exists public.meta_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  ok boolean not null,
  detail text,
  lead_id bigint references public.leads on delete set null
);
alter table public.meta_log enable row level security;
create policy meta_log_admin on public.meta_log for select to authenticated using (public.is_admin());
grant select on public.meta_log to authenticated;
insert into public.app_secrets (key, value) values
  ('meta_verify_token', replace(gen_random_uuid()::text, '-', '')),
  ('intake_key', replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''))
on conflict (key) do nothing;

-- What an admin needs on the Team screen to set up Meta: the verify token and intake key to paste into
-- Meta or Make, which Pages are connected, and the latest deliveries. Page tokens are never shown.
create or replace function public.meta_setup() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Admins only'; end if;
  return jsonb_build_object(
    'verify_token', (select value from app_secrets where key = 'meta_verify_token'),
    'intake_key', (select value from app_secrets where key = 'intake_key'),
    'pages', coalesce((select value::jsonb from app_secrets where key = 'meta_pages'), '[]'::jsonb),
    'app_secret_set', exists (select 1 from app_secrets where key = 'meta_app_secret'),
    'log', coalesce((select jsonb_agg(x order by x.at desc) from (select at, ok, detail, lead_id from meta_log order by at desc limit 15) x), '[]'::jsonb));
end;
$$;
revoke execute on function public.meta_setup() from public, anon;
grant execute on function public.meta_setup() to authenticated;

create or replace function public.set_meta_app_secret(p_value text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Admins only'; end if;
  insert into app_secrets (key, value) values ('meta_app_secret', trim(p_value))
    on conflict (key) do update set value = excluded.value;
end;
$$;
revoke execute on function public.set_meta_app_secret(text) from public, anon;
grant execute on function public.set_meta_app_secret(text) to authenticated;
