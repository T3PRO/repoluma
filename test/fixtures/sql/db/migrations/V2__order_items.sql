CREATE TABLE public.shop_orderitem (
    id bigserial PRIMARY KEY,
    order_id bigint NOT NULL,
    product_id bigint NOT NULL,
    quantity integer DEFAULT 1 NOT NULL CHECK (quantity >= 0)
);
ALTER TABLE public.shop_orderitem ADD CONSTRAINT oi_order FOREIGN KEY (order_id) REFERENCES public.shop_order (id) ON DELETE CASCADE;
ALTER TABLE public.shop_orderitem ADD CONSTRAINT oi_product FOREIGN KEY (product_id) REFERENCES public.shop_products (id);
