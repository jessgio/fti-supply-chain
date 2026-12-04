-- Point pieces from a packaging shipment line, or a packaging order line,
-- at one or more manufacturer filling runs. Unallocated pieces stay as buffer.

create table if not exists public.packaging_batch_allocations (
  id uuid primary key default gen_random_uuid(),
  shipment_item_id uuid references public.shipment_items (id) on delete cascade,
  packaging_po_line_id uuid not null references public.purchase_order_lines (id) on delete cascade,
  fg_po_line_id uuid not null references public.purchase_order_lines (id) on delete cascade,
  qty numeric(14, 4) not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint packaging_batch_allocations_qty_check check (qty > 0),
  constraint packaging_batch_allocations_distinct_lines_check
    check (packaging_po_line_id <> fg_po_line_id)
);

create unique index if not exists packaging_batch_allocations_shipment_fg_uidx
  on public.packaging_batch_allocations (shipment_item_id, fg_po_line_id)
  where shipment_item_id is not null;

create unique index if not exists packaging_batch_allocations_po_fg_uidx
  on public.packaging_batch_allocations (packaging_po_line_id, fg_po_line_id)
  where shipment_item_id is null;

create index if not exists packaging_batch_allocations_fg_idx
  on public.packaging_batch_allocations (fg_po_line_id);

create index if not exists packaging_batch_allocations_packaging_idx
  on public.packaging_batch_allocations (packaging_po_line_id);

comment on table public.packaging_batch_allocations is
  'Pieces of a packaging shipment line or packaging order line assigned to a finished-good manufacturing run. The remainder is buffer stock.';

create or replace function public.enforce_packaging_allocation_qty()
returns trigger
language plpgsql
as $$
declare
  v_shipped numeric;
  v_ship_used numeric;
  v_line uuid;
  v_received numeric;
  v_ordered numeric;
  v_po_cap numeric;
  v_po_used numeric;
begin
  if new.shipment_item_id is not null then
    select po_line_id, quantity
      into v_line, v_shipped
    from public.shipment_items
    where id = new.shipment_item_id;

    if v_line is null then
      raise exception 'Shipment line not found';
    end if;

    new.packaging_po_line_id := v_line;

    select coalesce(sum(qty), 0)
      into v_ship_used
    from public.packaging_batch_allocations
    where shipment_item_id = new.shipment_item_id
      and id is distinct from new.id;

    if v_ship_used + new.qty > v_shipped then
      raise exception 'Allocated quantity exceeds the shipped quantity';
    end if;
  end if;

  select qty_received, qty_ordered
    into v_received, v_ordered
  from public.purchase_order_lines
  where id = new.packaging_po_line_id;

  if v_ordered is null then
    raise exception 'Packaging order line not found';
  end if;

  v_po_cap := case when v_received > 0 then v_received else v_ordered end;

  select coalesce(sum(qty), 0)
    into v_po_used
  from public.packaging_batch_allocations
  where packaging_po_line_id = new.packaging_po_line_id
    and id is distinct from new.id;

  if v_po_used + new.qty > v_po_cap then
    raise exception 'Allocated quantity exceeds the packaging received';
  end if;

  if not exists (
    select 1
    from public.purchase_order_lines pol
    join public.skus s on s.id = pol.sku_id
    where pol.id = new.fg_po_line_id
      and s.is_packaging is not true
      and s.is_extract is not true
  ) then
    raise exception 'Allocations must point at a finished-good order line';
  end if;

  return new;
end;
$$;

drop trigger if exists packaging_batch_allocations_qty
  on public.packaging_batch_allocations;

create trigger packaging_batch_allocations_qty
  before insert or update on public.packaging_batch_allocations
  for each row
  execute function public.enforce_packaging_allocation_qty();

alter table public.packaging_batch_allocations enable row level security;

drop policy if exists "authenticated read packaging_batch_allocations"
  on public.packaging_batch_allocations;
create policy "authenticated read packaging_batch_allocations"
  on public.packaging_batch_allocations
  for select to authenticated
  using (true);

drop policy if exists "writer write packaging_batch_allocations"
  on public.packaging_batch_allocations;
create policy "writer write packaging_batch_allocations"
  on public.packaging_batch_allocations
  for all to authenticated
  using (public.current_user_role() in ('admin', 'supply_chain'))
  with check (public.current_user_role() in ('admin', 'supply_chain'));
