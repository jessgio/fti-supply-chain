-- A historical shipping invoice of zero is an explicit "no charge".

alter table public.shipment_shipping_invoices
  drop constraint if exists shipment_shipping_invoices_amount_check;

alter table public.shipment_shipping_invoices
  add constraint shipment_shipping_invoices_amount_check check (amount >= 0);
