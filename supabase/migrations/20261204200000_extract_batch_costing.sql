-- Formula versions, who supplied each extract on a manufacturing run,
-- and kilograms assigned from a specific extract purchase.

alter table public.product_extract_formulas
  add column if not exists effective_from date not null default '2000-01-01';

comment on column public.product_extract_formulas.effective_from is
  'First production date this kg-per-piece applies. Earlier runs keep the previous version.';

alter table public.product_extract_formulas
  drop constraint if exists product_extract_formulas_unique;

create unique index if not exists product_extract_formulas_version_uidx
  on public.product_extract_formulas (product_sku_id, extract_id, effective_from);

create table if not exists public.fg_extract_sourcing (
  id uuid primary key default gen_random_uuid(),
  fg_po_line_id uuid not null references public.purchase_order_lines (id) on delete cascade,
  extract_id uuid not null references public.extracts (id) on delete cascade,
  source text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fg_extract_sourcing_source_check
    check (source in ('fti', 'manufacturer')),
  constraint fg_extract_sourcing_unique unique (fg_po_line_id, extract_id)
);

create index if not exists fg_extract_sourcing_extract_idx
  on public.fg_extract_sourcing (extract_id);

comment on table public.fg_extract_sourcing is
  'Whether FTI or the manufacturer supplied one extract on a finished-good order line.';

create table if not exists public.extract_batch_allocations (
  id uuid primary key default gen_random_uuid(),
  fg_po_line_id uuid not null references public.purchase_order_lines (id) on delete cascade,
  extract_po_line_id uuid not null references public.purchase_order_lines (id) on delete cascade,
  kg numeric(18, 5) not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint extract_batch_allocations_kg_check check (kg > 0),
  constraint extract_batch_allocations_distinct_lines_check
    check (fg_po_line_id <> extract_po_line_id),
  constraint extract_batch_allocations_unique unique (fg_po_line_id, extract_po_line_id)
);

create index if not exists extract_batch_allocations_extract_line_idx
  on public.extract_batch_allocations (extract_po_line_id);

comment on table public.extract_batch_allocations is
  'Kilograms from one extract purchase line assigned to a finished-good run. Unassigned kilograms stay in stock.';

create or replace function public.enforce_extract_allocation_kg()
returns trigger
language plpgsql
as $$
declare
  v_received numeric;
  v_used numeric;
begin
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

drop trigger if exists extract_batch_allocations_kg
  on public.extract_batch_allocations;

create trigger extract_batch_allocations_kg
  before insert or update on public.extract_batch_allocations
  for each row
  execute function public.enforce_extract_allocation_kg();

alter table public.fg_extract_sourcing enable row level security;
alter table public.extract_batch_allocations enable row level security;

drop policy if exists "authenticated read fg_extract_sourcing"
  on public.fg_extract_sourcing;
create policy "authenticated read fg_extract_sourcing"
  on public.fg_extract_sourcing
  for select to authenticated
  using (true);

drop policy if exists "writer write fg_extract_sourcing"
  on public.fg_extract_sourcing;
create policy "writer write fg_extract_sourcing"
  on public.fg_extract_sourcing
  for all to authenticated
  using (public.current_user_role() in ('admin', 'supply_chain'))
  with check (public.current_user_role() in ('admin', 'supply_chain'));

drop policy if exists "authenticated read extract_batch_allocations"
  on public.extract_batch_allocations;
create policy "authenticated read extract_batch_allocations"
  on public.extract_batch_allocations
  for select to authenticated
  using (true);

drop policy if exists "writer write extract_batch_allocations"
  on public.extract_batch_allocations;
create policy "writer write extract_batch_allocations"
  on public.extract_batch_allocations
  for all to authenticated
  using (public.current_user_role() in ('admin', 'supply_chain'))
  with check (public.current_user_role() in ('admin', 'supply_chain'));
