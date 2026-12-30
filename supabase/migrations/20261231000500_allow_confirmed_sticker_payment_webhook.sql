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

  -- Checkout expiry is enforced in pre_checkout_query. Once Telegram confirms
  -- a charge, apply it even if the webhook arrives a few seconds after valid_until.
  if payment_row.status <> 'pending' then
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
      expected_title = regexp_replace(expected_title, '[[:space:]]*[|][[:space:]]*by[[:space:]]+@flamexgame$', '', 'i'),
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
