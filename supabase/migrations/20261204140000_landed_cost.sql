-- Landed cost inputs.
-- Gross weight splits a shipment's shipping bill.
-- Surveyor is a separate fee on the purchase order, split by packaging pieces.
-- Exchange rate converts a shipment payment that is not in rupiah.
-- Historical shipping invoices cover shipments logged before the payment module was used.

alter table public.shipment_items
  add column if not exists gross_weight_kg numeric(14, 4);

alter table public.shipment_items
  drop constraint if exists shipment_items_gross_weight_kg_check;

alter table public.shipment_items
  add constraint shipment_items_gross_weight_kg_check
  check (gross_weight_kg is null or gross_weight_kg >= 0);

comment on column public.shipment_items.gross_weight_kg is
  'Total gross weight in kilograms for this shipment line, from the packing list. Used to split the shipment shipping bill.';

alter table public.purchase_orders
  add column if not exists surveyor_amount numeric(14, 2),
  add column if not exists surveyor_currency text,
  add column if not exists surveyor_exchange_rate numeric(18, 6);

alter table public.purchase_orders
  drop constraint if exists purchase_orders_surveyor_amount_check;

alter table public.purchase_orders
  add constraint purchase_orders_surveyor_amount_check
  check (surveyor_amount is null or surveyor_amount >= 0);

alter table public.purchase_orders
  drop constraint if exists purchase_orders_surveyor_exchange_rate_check;

alter table public.purchase_orders
  add constraint purchase_orders_surveyor_exchange_rate_check
  check (surveyor_exchange_rate is null or surveyor_exchange_rate > 0);

comment on column public.purchase_orders.surveyor_amount is
  'Surveyor fee for this purchase order, in surveyor_currency. Divided by all packaging pieces on the order. Kept separate from other charges.';

comment on column public.purchase_orders.surveyor_currency is
  'Currency of surveyor_amount. Rupiah when omitted and an amount is set.';

comment on column public.purchase_orders.surveyor_exchange_rate is
  'Rupiah per unit of surveyor_currency. Required for landed cost when the surveyor fee is not in rupiah.';

alter table public.shipment_lark_submissions
  add column if not exists exchange_rate numeric(18, 6);

alter table public.shipment_lark_submissions
  drop constraint if exists shipment_lark_submissions_exchange_rate_check;

alter table public.shipment_lark_submissions
  add constraint shipment_lark_submissions_exchange_rate_check
  check (exchange_rate is null or exchange_rate > 0);

comment on column public.shipment_lark_submissions.exchange_rate is
  'Rupiah per unit of submitted_currency for this shipment payment. Ignored when the payment is already in rupiah.';

create table if not exists public.shipment_shipping_invoices (
  id uuid primary key default gen_random_uuid(),
  shipment_id uuid references public.shipments (id) on delete cascade,
  po_id uuid references public.purchase_orders (id) on delete set null,
  invoice_number text not null,
  invoice_date date not null,
  vendor_name text not null,
  amount numeric(14, 2) not null,
  currency text not null default 'IDR',
  exchange_rate numeric(18, 6),
  notes text,
  storage_path text,
  file_name text,
  mime_type text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint shipment_shipping_invoices_amount_check check (amount > 0),
  constraint shipment_shipping_invoices_exchange_rate_check
    check (exchange_rate is null or exchange_rate > 0),
  constraint shipment_shipping_invoices_target_check
    check (shipment_id is not null or po_id is not null),
  constraint shipment_shipping_invoices_currency_check
    check (char_length(trim(currency)) > 0),
  constraint shipment_shipping_invoices_invoice_number_check
    check (char_length(trim(invoice_number)) > 0),
  constraint shipment_shipping_invoices_vendor_name_check
    check (char_length(trim(vendor_name)) > 0)
);

create index if not exists shipment_shipping_invoices_shipment_idx
  on public.shipment_shipping_invoices (shipment_id);

create index if not exists shipment_shipping_invoices_po_idx
  on public.shipment_shipping_invoices (po_id);

create index if not exists shipment_shipping_invoices_date_idx
  on public.shipment_shipping_invoices (invoice_date desc);

comment on table public.shipment_shipping_invoices is
  'Shipping invoices typed in for shipments that predate the shipping payment request. Landed cost uses these only when the shipment has no shipping payment request.';

alter table public.shipment_shipping_invoices enable row level security;

drop policy if exists "authenticated read shipment_shipping_invoices"
  on public.shipment_shipping_invoices;
create policy "authenticated read shipment_shipping_invoices"
  on public.shipment_shipping_invoices
  for select to authenticated
  using (true);

drop policy if exists "writer write shipment_shipping_invoices"
  on public.shipment_shipping_invoices;
create policy "writer write shipment_shipping_invoices"
  on public.shipment_shipping_invoices
  for all to authenticated
  using (public.current_user_role() in ('admin', 'supply_chain'))
  with check (public.current_user_role() in ('admin', 'supply_chain'));
