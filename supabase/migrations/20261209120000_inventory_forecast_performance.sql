-- Inventory forecast load was dominated by two database patterns:
--
-- 1. The app downloaded every forecast-warehouse stock row for the last six
--    completed months (about 157k rows, 150+ sequential PostgREST pages) just
--    to keep the minimum daily on-hand per SKU per month (a few thousand
--    numbers). get_forecast_min_on_hand does that reduction in the database.
--
-- 2. get_sku_forecast_base materialized every sale, then cross-joined each
--    active SKU with a 24-month generate_series and spilled the hash aggregate
--    to disk (about 5.3s). The body below aggregates each SKU-day once and
--    fills the same dense demand arrays. Checked against the previous function
--    on production data: 104 SKUs, zero differing rows
--    (sku, stock, history, first sale, and demand_qtys).
--
-- p_history_days and p_ewma_days stay in the signature so existing callers
-- keep working. The demand window is still the last 24 completed months.

create index if not exists stock_levels_location_as_of_idx
  on public.stock_levels (location, as_of_date)
  include (sku_id, qty_on_hand);

create or replace function public.get_forecast_min_on_hand(
  p_start date,
  p_end date
)
returns jsonb
language sql
stable
set search_path = public
as $$
  with daily as (
    select
      s.sku_code,
      sl.as_of_date,
      sum(sl.qty_on_hand) as qty
    from public.stock_levels sl
    left join public.sku_aliases sa on sa.alias_sku_id = sl.sku_id
    join public.skus s
      on s.id = coalesce(sa.canonical_sku_id, sl.sku_id)
    where sl.location in (
      'Gudang Finished Goods',
      'Gudang Inventory',
      'Gudang Inventory Offline'
    )
      and sl.as_of_date >= p_start
      and sl.as_of_date <= p_end
    group by s.sku_code, sl.as_of_date
  ),
  mins as (
    select
      sku_code,
      to_char(as_of_date, 'YYYY-MM') as month,
      min(qty) as min_qty
    from daily
    group by sku_code, to_char(as_of_date, 'YYYY-MM')
  )
  select coalesce(
    jsonb_object_agg(sku_code, by_month),
    '{}'::jsonb
  )
  from (
    select
      sku_code,
      jsonb_object_agg(month, min_qty) as by_month
    from mins
    group by sku_code
  ) grouped;
$$;

comment on function public.get_forecast_min_on_hand(date, date) is
  'Minimum combined forecast-warehouse on-hand by canonical SKU and YYYY-MM. Sums locations per day, then takes the lowest day in each month. Months with no snapshot are omitted.';

create or replace function public.get_sku_forecast_base(
  p_history_days integer default 90,
  p_ewma_days integer default 30
)
returns table (
  sku_code text,
  franchise_name text,
  qty_on_hand numeric,
  stock_as_of date,
  history_days integer,
  demand_start_date date,
  first_sale_date date,
  demand_qtys numeric[]
)
language sql
stable
set search_path = public
set work_mem = '64MB'
as $$
  with month_bounds as (
    select
      (date_trunc('month', current_date) - interval '24 months')::date as demand_start,
      (date_trunc('month', current_date) - interval '1 day')::date as demand_end
  ),
  latest_stock_date as (
    select coalesce(max(sl.as_of_date), current_date) as d
    from public.stock_levels sl
    where sl.location in (
      'Gudang Finished Goods',
      'Gudang Inventory',
      'Gudang Inventory Offline'
    )
  ),
  window_bounds as (
    select
      ls.d as stock_as_of,
      mb.demand_start,
      mb.demand_end
    from latest_stock_date ls
    cross join month_bounds mb
  ),
  mapped_skus as (
    select s.id, s.sku_code, pf.name as franchise_name
    from public.skus s
    join public.product_franchises pf on pf.id = s.franchise_id
    where s.is_bundle = false
      and s.is_packaging = false
      and s.is_extract = false
      and s.franchise_id is not null
      and s.is_active = true
      and not exists (
        select 1
        from public.sku_aliases sa
        where sa.alias_sku_id = s.id
      )
  ),
  sku_days as (
    select
      e.sku_code,
      e.sale_date,
      sum(e.qty_sold)::numeric as qty,
      bool_or(e.qty_sold > 0) as had_positive
    from (
      select
        ms.sku_code,
        sr.sale_date,
        sr.qty_sold
      from public.sales_records sr
      left join public.sku_aliases sa on sa.alias_sku_id = sr.sku_id
      join mapped_skus ms
        on ms.id = coalesce(sa.canonical_sku_id, sr.sku_id)

      union all

      select
        ms.sku_code,
        sr.sale_date,
        sr.qty_sold * bc.qty_per_bundle as qty_sold
      from public.sales_records sr
      left join public.sku_aliases sa on sa.alias_sku_id = sr.sku_id
      join public.skus bs
        on bs.id = coalesce(sa.canonical_sku_id, sr.sku_id)
        and bs.is_bundle = true
      join public.bundle_components bc on bc.bundle_sku_id = bs.id
      join mapped_skus ms on ms.id = bc.component_sku_id
    ) e
    group by e.sku_code, e.sale_date
  ),
  daily as (
    select s.sku_code, s.sale_date, s.qty
    from sku_days s
    cross join window_bounds wb
    where s.sale_date between wb.demand_start and wb.demand_end
  ),
  first_sales as (
    select
      sku_code,
      min(sale_date) as first_sale_date
    from sku_days
    where had_positive
    group by sku_code
  ),
  history_counts as (
    select
      sku_code,
      count(*)::integer as history_days
    from daily
    where qty > 0
    group by sku_code
  ),
  stock_by_sku as (
    select
      ms.sku_code,
      ms.franchise_name,
      coalesce(st.qty_on_hand, 0) as qty_on_hand,
      wb.stock_as_of
    from mapped_skus ms
    cross join window_bounds wb
    left join (
      select
        coalesce(sa.canonical_sku_id, sl.sku_id) as sku_id,
        sum(sl.qty_on_hand) as qty_on_hand
      from public.stock_levels sl
      left join public.sku_aliases sa on sa.alias_sku_id = sl.sku_id
      join latest_stock_date lsd on sl.as_of_date = lsd.d
      where sl.location in (
        'Gudang Finished Goods',
        'Gudang Inventory',
        'Gudang Inventory Offline'
      )
      group by coalesce(sa.canonical_sku_id, sl.sku_id)
    ) st on st.sku_id = ms.id
  ),
  active_skus as (
    select sku_code from stock_by_sku where qty_on_hand <> 0
    union
    select sku_code from daily
  ),
  calendar as (
    select gs::date as sale_date
    from window_bounds wb
    cross join lateral generate_series(
      wb.demand_start,
      wb.demand_end,
      interval '1 day'
    ) gs
  ),
  demand_series as (
    select
      a.sku_code,
      wb.demand_start,
      array_agg(coalesce(d.qty, 0) order by c.sale_date) as demand_qtys
    from active_skus a
    cross join window_bounds wb
    cross join calendar c
    left join daily d
      on d.sku_code = a.sku_code
      and d.sale_date = c.sale_date
    group by a.sku_code, wb.demand_start
  )
  select
    st.sku_code,
    st.franchise_name,
    st.qty_on_hand,
    st.stock_as_of,
    coalesce(hc.history_days, 0) as history_days,
    ds.demand_start as demand_start_date,
    fs.first_sale_date,
    coalesce(ds.demand_qtys, array[]::numeric[]) as demand_qtys
  from stock_by_sku st
  inner join active_skus a on a.sku_code = st.sku_code
  left join demand_series ds on ds.sku_code = st.sku_code
  left join history_counts hc on hc.sku_code = st.sku_code
  left join first_sales fs on fs.sku_code = st.sku_code
  order by st.qty_on_hand asc, st.sku_code;
$$;

notify pgrst, 'reload schema';
