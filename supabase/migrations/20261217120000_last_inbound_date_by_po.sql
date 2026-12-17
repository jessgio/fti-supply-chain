-- Latest known goods-arrival day per purchase order.
-- Replaces paging through every inbound receive and every PO receipt
-- just to attach one date to the procurement list.

create or replace function public.get_last_known_inbound_date_by_po()
returns table (
  po_id uuid,
  inbound_date date
)
language sql
stable
set search_path = public
as $$
  with inbound as (
    select
      ir.po_id,
      max(ir.receive_date) as inbound_date
    from public.inbound_receives ir
    where ir.po_id is not null
      and ir.receive_date is not null
    group by ir.po_id
  ),
  receipts as (
    select
      pol.po_id,
      max(pr.received_date) as inbound_date
    from public.po_receipts pr
    join public.purchase_order_lines pol on pol.id = pr.po_line_id
    where pr.received_date is not null
    group by pol.po_id
  ),
  combined as (
    select po_id, inbound_date from inbound
    union all
    select po_id, inbound_date from receipts
  )
  select
    combined.po_id,
    max(combined.inbound_date) as inbound_date
  from combined
  group by combined.po_id;
$$;

comment on function public.get_last_known_inbound_date_by_po() is
  'Latest inbound receive date or PO receipt date for each purchase order. Blank dates are ignored.';

notify pgrst, 'reload schema';
