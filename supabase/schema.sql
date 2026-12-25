-- Frontline Digital: admin dashboard database.
-- Run once in Supabase > SQL Editor. Then run make-admin.sql.

-- ---------- who may use the dashboard ----------
create table public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);

create function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;

-- ---------- tables ----------
create table public.clients (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  name        text not null check (char_length(name) between 1 and 120),
  business    text check (char_length(business) <= 160),
  email       text check (char_length(email) <= 200),
  phone       text check (char_length(phone) <= 40),
  country     text check (char_length(country) <= 120),
  service     text check (char_length(service) <= 80),
  status      text not null default 'active' check (status in ('active', 'paused', 'past')),
  start_date  date not null default current_date,
  monthly_fee numeric(10,2) not null default 0 check (monthly_fee >= 0),
  site_url    text check (char_length(site_url) <= 300),
  notes       text check (char_length(notes) <= 5000)
);

create table public.enquiries (
  id         uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  name       text not null check (char_length(name) between 1 and 120),
  business   text check (char_length(business) <= 160),
  email      text not null check (char_length(email) between 3 and 200),
  country    text check (char_length(country) <= 120),
  package    text check (char_length(package) <= 80),
  message    text check (char_length(message) <= 5000),
  status     text not null default 'new' check (status in ('new', 'contacted', 'quoted', 'won', 'lost')),
  notes      text check (char_length(notes) <= 5000),
  client_id  uuid references public.clients (id) on delete set null
);

create table public.payments (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  client_id   uuid not null references public.clients (id) on delete restrict,
  description text not null check (char_length(description) between 1 and 200),
  kind        text not null default 'other' check (kind in ('deposit', 'final', 'milestone', 'care plan', 'support', 'other')),
  amount      numeric(10,2) not null check (amount > 0),
  due_date    date not null,
  paid_on     date,
  method      text check (method in ('EFT', 'Card', 'PayPal', 'Wise', 'Cash')),
  reference   text check (char_length(reference) <= 120),
  period      date -- first of the month, care-plan payments only
);
create index on public.payments (client_id);
-- One automatic care-plan payment per client per month.
create unique index payments_care_plan_once on public.payments (client_id, period);

create table public.activity (
  id      bigint generated always as identity primary key,
  at      timestamptz not null default now(),
  entity  text not null,
  summary text not null
);

-- ---------- quote-form flood guard (public inserts only) ----------
create function public.guard_enquiry() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null and
     (select count(*) from public.enquiries where created_at > now() - interval '1 hour') >= 40 then
    raise exception 'Too many enquiries, try again later';
  end if;
  return new;
end $$;
create trigger guard_enquiry before insert on public.enquiries
  for each row execute function public.guard_enquiry();

-- ---------- history, written automatically ----------
create function public.log_activity() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  who text;
  msg text;
begin
  if tg_table_name = 'enquiries' then
    if tg_op = 'INSERT' then msg := 'New query from ' || new.name;
    elsif tg_op = 'DELETE' then msg := 'Deleted query from ' || old.name;
    elsif new.status is distinct from old.status then
      msg := 'Query from ' || new.name || ': ' || old.status || ' → ' || new.status;
    end if;

  elsif tg_table_name = 'clients' then
    if tg_op = 'INSERT' then msg := 'New client: ' || new.name;
    elsif tg_op = 'DELETE' then msg := 'Deleted client ' || old.name;
    elsif new.status is distinct from old.status then
      msg := 'Client ' || new.name || ': ' || old.status || ' → ' || new.status;
    elsif new is distinct from old then msg := 'Updated client ' || new.name;
    end if;

  else
    select name into who from public.clients
      where id = case when tg_op = 'DELETE' then old.client_id else new.client_id end;
    if tg_op = 'DELETE' then msg := 'Deleted payment R' || old.amount || ' · ' || who;
    elsif tg_op = 'INSERT' then
      msg := case when new.paid_on is null then 'Payment requested R' else 'Payment received R' end || new.amount || ' · ' || who;
    elsif old.paid_on is null and new.paid_on is not null then msg := 'Payment received R' || new.amount || ' · ' || who;
    elsif old.paid_on is not null and new.paid_on is null then msg := 'Payment marked unpaid R' || new.amount || ' · ' || who;
    elsif new.amount <> old.amount then msg := 'Payment changed R' || old.amount || ' → R' || new.amount || ' · ' || who;
    elsif new is distinct from old then msg := 'Updated payment R' || new.amount || ' · ' || who;
    end if;
  end if;

  if msg is not null then
    insert into public.activity (entity, summary) values (tg_table_name, msg);
  end if;
  return null;
end $$;
create trigger log_enquiries after insert or update or delete on public.enquiries for each row execute function public.log_activity();
create trigger log_clients   after insert or update or delete on public.clients   for each row execute function public.log_activity();
create trigger log_payments  after insert or update or delete on public.payments  for each row execute function public.log_activity();

-- ---------- dashboard actions ----------
-- Turn a query into a client in one step.
create function public.convert_enquiry(p_id uuid, p_today date) returns uuid
language plpgsql set search_path = '' as $$
declare
  q public.enquiries;
  new_id uuid;
begin
  select * into q from public.enquiries where id = p_id for update;
  if not found then raise exception 'Query not found'; end if;
  if q.client_id is not null then return q.client_id; end if;
  insert into public.clients (name, business, email, country, service, start_date)
    values (q.name, q.business, q.email, q.country, q.package, p_today) returning id into new_id;
  update public.enquiries set status = 'won', client_id = new_id where id = p_id;
  return new_id;
end $$;

-- Create this month's care-plan payment for each active client with a monthly fee. Safe to run twice.
create function public.raise_care_plans(p_month date, p_due date) returns integer
language plpgsql set search_path = '' as $$
declare
  n integer;
  m date := date_trunc('month', p_month)::date;
begin
  insert into public.payments (client_id, description, kind, amount, due_date, period)
    select id, 'Care plan ' || to_char(m, 'FMMonth YYYY'), 'care plan', monthly_fee, p_due, m
    from public.clients
    where status = 'active' and monthly_fee > 0 and start_date < m + interval '1 month'
  on conflict (client_id, period) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------- permissions ----------
alter table public.admins    enable row level security; -- no policies: nobody reads or writes it over the API
alter table public.clients   enable row level security;
alter table public.enquiries enable row level security;
alter table public.payments  enable row level security;
alter table public.activity  enable row level security;

revoke all on public.admins, public.clients, public.enquiries, public.payments, public.activity from anon, authenticated;
grant select, insert, update, delete on public.clients, public.enquiries, public.payments to authenticated;
grant select on public.activity to authenticated;
-- Website visitors can only submit the six form fields. They can't read anything back.
grant insert (name, business, email, country, package, message) on public.enquiries to anon;

create policy admin_all  on public.clients   for all    to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy admin_all  on public.enquiries for all    to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy admin_all  on public.payments  for all    to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy admin_read on public.activity  for select to authenticated using ((select public.is_admin()));
create policy visitor_submit on public.enquiries for insert to anon with check (true);

revoke execute on all functions in schema public from public, anon;
grant execute on function public.is_admin(), public.convert_enquiry(uuid, date), public.raise_care_plans(date, date) to authenticated;
