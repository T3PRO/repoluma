ALTER TABLE public.shop_order ALTER COLUMN total SET NOT NULL;
ALTER TABLE public.shop_order RENAME COLUMN note TO notes;
ALTER TABLE public.shop_order ADD COLUMN paid_at timestamptz;
ALTER TABLE public.shop_products DROP COLUMN legacy_code;
