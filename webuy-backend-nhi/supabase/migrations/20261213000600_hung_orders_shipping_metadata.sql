-- P0-06: match the three nullable fields observed on public.orders.
-- Set defaults only after adding a column so old orders keep NULL, not a
-- fictitious shipping status or a timestamp from the migration.
-- Existing fields, carrier, fulfillment_status and shipment_updated_at stay intact.
do $$
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'orders' and column_name = 'shipping_carrier') then
    alter table public.orders add column shipping_carrier text;
    alter table public.orders alter column shipping_carrier set default 'GHN';
  end if;

  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'orders' and column_name = 'shipping_status') then
    alter table public.orders add column shipping_status text;
    alter table public.orders alter column shipping_status set default 'pending_shipment';
  end if;

  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'orders' and column_name = 'shipping_updated_at') then
    alter table public.orders add column shipping_updated_at timestamptz;
    alter table public.orders alter column shipping_updated_at set default now();
  end if;
end
$$;
