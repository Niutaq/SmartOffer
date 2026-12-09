ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS purchase_price numeric(10,2),
  ADD COLUMN IF NOT EXISTS internal_margin numeric(10,2),
  ADD COLUMN IF NOT EXISTS supplier_internal_notes text;
