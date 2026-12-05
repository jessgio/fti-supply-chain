-- Opening extract stock bought before purchases were recorded in the dashboard.
-- Landed cost treats each row like a received extract purchase.

create table if not exists public.historical_extract_purchases (
  id uuid primary key default gen_random_uuid(),
  extract_id uuid not null references public.extracts (id) on delete restrict,
  supplier_name text not null,
  purchased_on date not null,
  kg numeric(18, 5) not null,
  amount numeric(14, 2) not null,
  currency text not null default 'IDR',
  exchange_rate numeric(18, 6),
  notes text,
  storage_path text,
  file_name text,
  mime_type text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint historical_extract_purchases_kg_check check (kg > 0),
  constraint historical_extract_purchases_amount_check check (amount >= 0),
  constraint historical_extract_purchases_exchange_rate_check
    check (exchange_rate is null or exchange_rate > 0),
  constraint historical_extract_purchases_supplier_check
    check (char_length(trim(supplier_name)) > 0),
  constraint historical_extract_purchases_currency_check
    check (char_length(trim(currency)) > 0)
);

create index if not exists historical_extract_purchases_extract_idx
  on public.historical_extract_purchases (extract_id);

create index if not exists historical_extract_purchases_date_idx
  on public.historical_extract_purchases (purchased_on desc);

comment on table public.historical_extract_purchases is
  'Historical extract purchases from before the dashboard. Used as received lots for landed-cost averages and allocations.';

alter table public.historical_extract_purchases enable row level security;

drop policy if exists "authenticated read historical_extract_purchases"
  on public.historical_extract_purchases;
create policy "authenticated read historical_extract_purchases"
  on public.historical_extract_purchases
  for select to authenticated
  using (true);

drop policy if exists "writer write historical_extract_purchases"
  on public.historical_extract_purchases;
create policy "writer write historical_extract_purchases"
  on public.historical_extract_purchases
  for all to authenticated
  using (public.current_user_role() in ('admin', 'supply_chain'))
  with check (public.current_user_role() in ('admin', 'supply_chain'));

alter table public.extract_batch_allocations
  alter column extract_po_line_id drop not null;

alter table public.extract_batch_allocations
  add column if not exists historical_extract_purchase_id uuid
  references public.historical_extract_purchases (id) on delete cascade;

alter table public.extract_batch_allocations
  drop constraint if exists extract_batch_allocations_unique;

create unique index if not exists extract_batch_allocations_po_line_uidx
  on public.extract_batch_allocations (fg_po_line_id, extract_po_line_id)
  where extract_po_line_id is not null;

create unique index if not exists extract_batch_allocations_historical_uidx
  on public.extract_batch_allocations (fg_po_line_id, historical_extract_purchase_id)
  where historical_extract_purchase_id is not null;

create index if not exists extract_batch_allocations_historical_idx
  on public.extract_batch_allocations (historical_extract_purchase_id);

alter table public.extract_batch_allocations
  drop constraint if exists extract_batch_allocations_one_source_check;

alter table public.extract_batch_allocations
  add constraint extract_batch_allocations_one_source_check
  check (
    (extract_po_line_id is not null and historical_extract_purchase_id is null)
    or (extract_po_line_id is null and historical_extract_purchase_id is not null)
  );

create or replace function public.enforce_extract_allocation_kg()
returns trigger
language plpgsql
as $$
declare
  v_received numeric;
  v_used numeric;
begin
  if new.extract_po_line_id is null and new.historical_extract_purchase_id is null then
    raise exception 'Choose an extract purchase';
  end if;

  if new.extract_po_line_id is not null then
    select pol.qty_received
      into v_received
    from public.purchase_order_lines pol
    join public.skus s on s.id = pol.sku_id
    where pol.id = new.extract_po_line_id
      and s.is_extract is true;

    if v_received is null then
      raise exception 'Choose a received extract purchase line';
    end if;

    if v_received <= 0 then
      raise exception 'That extract purchase has not been received';
    end if;

    select coalesce(sum(kg), 0)
      into v_used
    from public.extract_batch_allocations
    where extract_po_line_id = new.extract_po_line_id
      and id is distinct from new.id;
  else
    select kg
      into v_received
    from public.historical_extract_purchases
    where id = new.historical_extract_purchase_id;

    if v_received is null then
      raise exception 'Historical extract purchase not found';
    end if;

    select coalesce(sum(kg), 0)
      into v_used
    from public.extract_batch_allocations
    where historical_extract_purchase_id = new.historical_extract_purchase_id
      and id is distinct from new.id;
  end if;

  if v_used + new.kg > v_received then
    raise exception 'Allocated kilograms exceed the extract received';
  end if;

  if not exists (
    select 1
    from public.purchase_order_lines pol
    join public.skus s on s.id = pol.sku_id
    where pol.id = new.fg_po_line_id
      and s.is_packaging is not true
      and s.is_extract is not true
  ) then
    raise exception 'Extract allocations must point at a finished-good order line';
  end if;

  return new;
end;
$$;
