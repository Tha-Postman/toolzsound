
-- ============================================================
-- TOOLZ MR. PRODUCER
-- Supabase database schema
-- ============================================================
-- Run in Supabase SQL Editor on a fresh project.
--
-- Create your first admin user in Supabase Authentication.
-- After running this schema, insert that user's UUID into
-- public.producer_admins using the final instruction below.
--
-- Both audio buckets are private.
-- The backend generates signed preview and download links.
-- ============================================================

create extension if not exists pgcrypto;

-- ------------------------------------------------------------
-- ADMIN USERS
-- ------------------------------------------------------------

create table if not exists public.producer_admins (
  user_id uuid primary key
    references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create or replace function public.is_producer_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.producer_admins
    where user_id = auth.uid()
  );
$$;

revoke all on function public.is_producer_admin() from public;
grant execute on function public.is_producer_admin()
  to anon, authenticated;

-- ------------------------------------------------------------
-- BEATS
-- ------------------------------------------------------------

create table if not exists public.beats (
  id uuid primary key default gen_random_uuid(),

  title text not null,
  genre text,
  bpm integer check (bpm is null or bpm between 1 and 300),
  musical_key text,
  mood text,
  description text,

  cover_url text,
  preview_path text,

  preview_seconds integer not null default 60
    check (preview_seconds between 15 and 60),

  agreement_text text not null,

  is_published boolean not null default false,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ------------------------------------------------------------
-- LICENCE OFFERS
-- ------------------------------------------------------------

create table if not exists public.offers (
  id uuid primary key default gen_random_uuid(),

  beat_id uuid not null
    references public.beats(id),

  label text not null,
  format text not null,

  price_ngn numeric(12,2) not null
    check (price_ngn >= 0),

  price_usd numeric(12,2) not null
    check (price_usd >= 0),

  file_path text not null,

  created_at timestamptz not null default now()
);

create index if not exists offers_beat_id_idx
  on public.offers(beat_id);

-- ------------------------------------------------------------
-- ORDERS
-- ------------------------------------------------------------

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),

  reference text unique not null,

  beat_id uuid not null
    references public.beats(id),

  offer_id uuid not null
    references public.offers(id),

  beat_title text not null,
  offer_label text not null,

  buyer_name text not null,
  buyer_email text not null,
  buyer_country text,

  amount numeric(12,2) not null
    check (amount > 0),

  currency text not null
    constraint orders_currency_allowed_check
    check (currency in ('NGN','USD')),

  gateway text not null
    constraint orders_gateway_allowed_check
    check (gateway in ('paystack','flutterwave','nowpayments')),

  status text not null default 'pending'
    constraint orders_status_allowed_check
    check (status in ('pending','paid','failed','refunded','expired')),

  accepted_agreement boolean not null default false,
  agreement_snapshot text not null,

  provider_reference text,
  paid_at timestamptz,

  created_at timestamptz not null default now(),

  fulfillment_status text not null default 'pending'
    constraint orders_fulfillment_status_check
    check (fulfillment_status in ('pending','sending','sent','failed')),

  fulfillment_attempted_at timestamptz,
  email_sent_at timestamptz,
  download_url_expires_at timestamptz
);

-- Keep fulfilment columns available on an existing orders table.

alter table public.orders
  add column if not exists fulfillment_status text not null default 'pending';

alter table public.orders
  add column if not exists fulfillment_attempted_at timestamptz;

alter table public.orders
  add column if not exists email_sent_at timestamptz;

alter table public.orders
  add column if not exists download_url_expires_at timestamptz;

-- Add the fulfilment constraint if it does not already exist.

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'orders_fulfillment_status_check'
      and conrelid = 'public.orders'::regclass
  ) then
    alter table public.orders
      add constraint orders_fulfillment_status_check
      check (
        fulfillment_status in ('pending','sending','sent','failed')
      );
  end if;
end
$$;

-- Order indexes.

create index if not exists orders_created_at_idx
  on public.orders(created_at desc);

create index if not exists orders_buyer_email_idx
  on public.orders(buyer_email);

create index if not exists orders_status_idx
  on public.orders(status);

create index if not exists orders_fulfillment_status_idx
  on public.orders(fulfillment_status);

-- ------------------------------------------------------------
-- WEBSITE SETTINGS
-- ------------------------------------------------------------

create table if not exists public.site_settings (
  key text primary key,
  value text not null default ''
);

-- ------------------------------------------------------------
-- TABLE PERMISSIONS
-- ------------------------------------------------------------

grant usage on schema public to anon, authenticated;

-- Public visitors can read the catalogue and public settings.
grant select on public.beats to anon, authenticated;
grant select on public.offers to anon, authenticated;
grant select on public.site_settings to anon, authenticated;

-- Authenticated users need table privileges for the admin UI.
-- RLS policies below restrict these operations to producer admins.
grant select, insert, update, delete
  on public.beats to authenticated;

grant select, insert, update, delete
  on public.offers to authenticated;

grant select, insert, update, delete
  on public.site_settings to authenticated;

-- Admin records are readable by authenticated users only
-- through their own-row policy.
grant select on public.producer_admins to authenticated;

-- Orders are readable by authenticated producer admins.
-- No browser-side order insert or update privileges are granted.
grant select on public.orders to authenticated;

-- ------------------------------------------------------------
-- ROW LEVEL SECURITY
-- ------------------------------------------------------------

alter table public.producer_admins enable row level security;
alter table public.beats enable row level security;
alter table public.offers enable row level security;
alter table public.orders enable row level security;
alter table public.site_settings enable row level security;

-- ------------------------------------------------------------
-- ADMIN RECORD POLICIES
-- ------------------------------------------------------------

drop policy if exists "Admins manage own admin row"
  on public.producer_admins;

create policy "Admins manage own admin row"
on public.producer_admins
for select
to authenticated
using (
  user_id = (select auth.uid())
);

-- ------------------------------------------------------------
-- BEAT POLICIES
-- ------------------------------------------------------------

drop policy if exists "Public reads published beats"
  on public.beats;

create policy "Public reads published beats"
on public.beats
for select
to anon, authenticated
using (
  is_published = true
  or (select public.is_producer_admin())
);

drop policy if exists "Admins manage beats"
  on public.beats;

create policy "Admins manage beats"
on public.beats
for all
to authenticated
using (
  (select public.is_producer_admin())
)
with check (
  (select public.is_producer_admin())
);

-- ------------------------------------------------------------
-- OFFER POLICIES
-- ------------------------------------------------------------

drop policy if exists "Public reads offers for published beats"
  on public.offers;

create policy "Public reads offers for published beats"
on public.offers
for select
to anon, authenticated
using (
  exists (
    select 1
    from public.beats b
    where b.id = offers.beat_id
      and (
        b.is_published = true
        or (select public.is_producer_admin())
      )
  )
);

drop policy if exists "Admins manage offers"
  on public.offers;

create policy "Admins manage offers"
on public.offers
for all
to authenticated
using (
  (select public.is_producer_admin())
)
with check (
  (select public.is_producer_admin())
);

-- ------------------------------------------------------------
-- ORDER POLICIES
-- ------------------------------------------------------------

drop policy if exists "Admins read orders"
  on public.orders;

create policy "Admins read orders"
on public.orders
for select
to authenticated
using (
  (select public.is_producer_admin())
);

-- Intentionally no browser-side INSERT, UPDATE or DELETE policy.
-- The trusted backend uses the service-role key for order
-- creation, payment verification and fulfilment updates.

-- ------------------------------------------------------------
-- WEBSITE SETTINGS POLICIES
-- ------------------------------------------------------------

drop policy if exists "Public reads site settings"
  on public.site_settings;

create policy "Public reads site settings"
on public.site_settings
for select
to anon, authenticated
using (true);

drop policy if exists "Admins manage site settings"
  on public.site_settings;

create policy "Admins manage site settings"
on public.site_settings
for all
to authenticated
using (
  (select public.is_producer_admin())
)
with check (
  (select public.is_producer_admin())
);

-- ------------------------------------------------------------
-- PRIVATE STORAGE BUCKETS
-- ------------------------------------------------------------

insert into storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
values
(
  'originals',
  'originals',
  false,
  524288000,
  array[
    'audio/mpeg',
    'audio/wav',
    'audio/x-wav',
    'audio/flac',
    'audio/aac',
    'audio/mp4',
    'application/octet-stream'
  ]
),
(
  'previews',
  'previews',
  false,
  52428800,
  array[
    'audio/mpeg',
    'audio/wav',
    'audio/x-wav',
    'audio/mp4'
  ]
)
on conflict (id)
do update set
  name = excluded.name,
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- ------------------------------------------------------------
-- ORIGINAL AUDIO STORAGE POLICIES
-- ------------------------------------------------------------

drop policy if exists "Producer uploads originals"
  on storage.objects;

create policy "Producer uploads originals"
on storage.objects
for all
to authenticated
using (
  bucket_id = 'originals'
  and (select public.is_producer_admin())
)
with check (
  bucket_id = 'originals'
  and (select public.is_producer_admin())
);

-- ------------------------------------------------------------
-- PREVIEW AUDIO STORAGE POLICIES
-- ------------------------------------------------------------

drop policy if exists "Producer uploads previews"
  on storage.objects;

create policy "Producer uploads previews"
on storage.objects
for all
to authenticated
using (
  bucket_id = 'previews'
  and (select public.is_producer_admin())
)
with check (
  bucket_id = 'previews'
  and (select public.is_producer_admin())
);

-- Remove the known legacy public preview policy.

drop policy if exists "Published preview objects may be selected"
  on storage.objects;

-- Both buckets must remain private.
-- No public SELECT policy should exist for either bucket.
--
-- The backend generates:
-- - Short-lived preview links for published beats.
-- - Purchase download links after verified payment.

-- ------------------------------------------------------------
-- FIRST ADMIN ACCOUNT
-- ------------------------------------------------------------
-- 1. Create your admin user in Supabase Authentication.
-- 2. Copy that user's UUID.
-- 3. Replace the placeholder below with the real UUID.
-- 4. Run this insert separately in the SQL Editor.
--
-- insert into public.producer_admins(user_id)
-- values ('YOUR-AUTH-USER-UUID');
--
-- ============================================================
-- END OF SCHEMA
-- ============================================================
