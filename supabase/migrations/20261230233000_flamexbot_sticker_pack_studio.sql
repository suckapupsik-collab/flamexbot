alter table public.flamexbot_sticker_packs
  drop constraint if exists flamexbot_sticker_packs_telegram_user_id_key;

alter table public.flamexbot_sticker_packs
  add column if not exists remove_bot_attribution boolean not null default false;

create index if not exists flamexbot_sticker_packs_owner_idx
  on public.flamexbot_sticker_packs (telegram_user_id, created_at);

create table if not exists public.flamexbot_sticker_pack_payments (
  id uuid primary key default gen_random_uuid(),
  sticker_pack_id uuid not null references public.flamexbot_sticker_packs(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  telegram_user_id text not null check (telegram_user_id ~ '^[0-9]{5,20}$'),
  invoice_payload text not null unique,
  currency text not null default 'XTR' check (currency = 'XTR'),
  total_amount integer not null default 30 check (total_amount = 30),
  status text not null default 'pending' check (status in ('pending','paid','refunded','expired')),
  telegram_payment_charge_id text unique,
  provider_payment_charge_id text,
  valid_until timestamptz not null default (now() + interval '30 minutes'),
  created_at timestamptz not null default now(),
  paid_at timestamptz
);

create index if not exists flamexbot_sticker_pack_payments_owner_idx
  on public.flamexbot_sticker_pack_payments (telegram_user_id, created_at desc);

create index if not exists flamexbot_sticker_pack_payments_expiry_idx
  on public.flamexbot_sticker_pack_payments (valid_until)
  where status = 'pending';

create table if not exists public.flamexbot_sticker_menu_sessions (
  telegram_user_id text primary key check (telegram_user_id ~ '^[0-9]{5,20}$'),
  sticker_pack_id uuid not null references public.flamexbot_sticker_packs(id) on delete cascade,
  action text not null check (action in ('add','rename')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

alter table public.flamexbot_sticker_pack_payments enable row level security;
alter table public.flamexbot_sticker_menu_sessions enable row level security;
revoke all on public.flamexbot_sticker_pack_payments from anon, authenticated;
revoke all on public.flamexbot_sticker_menu_sessions from anon, authenticated;

create or replace function public.apply_flamexbot_sticker_attribution_payment(
  p_invoice_payload text,
  p_telegram_user_id text,
  p_telegram_payment_charge_id text,
  p_provider_payment_charge_id text,
  p_currency text,
  p_total_amount integer
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  payment_row public.flamexbot_sticker_pack_payments%rowtype;
begin
  if p_currency <> 'XTR' or p_total_amount <> 30 or coalesce(p_telegram_payment_charge_id, '') = '' then
    raise exception 'Sticker attribution payment mismatch';
  end if;

  select * into payment_row
  from public.flamexbot_sticker_pack_payments
  where invoice_payload = p_invoice_payload
  for update;

  if not found then
    raise exception 'Sticker attribution invoice not found';
  end if;

  if payment_row.telegram_user_id <> p_telegram_user_id then
    raise exception 'Sticker attribution payer mismatch';
  end if;

  if payment_row.status = 'paid' then
    if payment_row.telegram_payment_charge_id = p_telegram_payment_charge_id then
      return false;
    end if;
    raise exception 'Sticker attribution invoice was already paid';
  end if;

  if payment_row.status <> 'pending' or payment_row.valid_until <= now() then
    raise exception 'Sticker attribution invoice is not payable';
  end if;

  update public.flamexbot_sticker_pack_payments
  set status = 'paid',
      telegram_payment_charge_id = p_telegram_payment_charge_id,
      provider_payment_charge_id = p_provider_payment_charge_id,
      paid_at = now()
  where id = payment_row.id;

  update public.flamexbot_sticker_packs
  set remove_bot_attribution = true,
      expected_title = regexp_replace(expected_title, '\\s*\\|\\s*by\\s+@flamexgame$', '', 'i'),
      updated_at = now(),
      last_checked_at = now(),
      last_error = null
  where id = payment_row.sticker_pack_id
    and telegram_user_id = p_telegram_user_id;

  if not found then
    raise exception 'Sticker attribution pack not found';
  end if;

  return true;
end;
$$;

revoke all on function public.apply_flamexbot_sticker_attribution_payment(text,text,text,text,text,integer) from public, anon, authenticated;
grant execute on function public.apply_flamexbot_sticker_attribution_payment(text,text,text,text,text,integer) to service_role;
