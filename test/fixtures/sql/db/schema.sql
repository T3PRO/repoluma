-- PostgreSQL schema (pg_dump style)
SET search_path = public, pg_catalog;

CREATE TYPE public.order_status AS ENUM ('draft', 'paid', 'shipped');

CREATE TABLE public.accounts_user (
    id bigserial PRIMARY KEY,
    username character varying(150) NOT NULL UNIQUE,
    email character varying(254) NOT NULL,
    team_id bigint,
    date_joined timestamp with time zone DEFAULT now() NOT NULL
);
COMMENT ON TABLE public.accounts_user IS 'People who can sign in';
COMMENT ON COLUMN public.accounts_user.email IS 'Login and invoices';

CREATE TABLE public.accounts_team (
    id bigint NOT NULL,
    name varchar(80) NOT NULL,
    lead_id bigint,
    created timestamptz NOT NULL,
    updated timestamptz NOT NULL
);
ALTER TABLE ONLY public.accounts_team ADD CONSTRAINT accounts_team_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.accounts_team ADD CONSTRAINT accounts_team_lead_id_key UNIQUE (lead_id);
ALTER TABLE ONLY public.accounts_team ADD CONSTRAINT accounts_team_lead_fk FOREIGN KEY (lead_id) REFERENCES public.accounts_user(id) ON DELETE RESTRICT;
ALTER TABLE ONLY public.accounts_user ADD CONSTRAINT accounts_user_team_fk FOREIGN KEY (team_id) REFERENCES public.accounts_team(id) ON DELETE SET NULL;

CREATE TABLE public.shop_category (
    id bigserial PRIMARY KEY,
    name varchar(100) NOT NULL,
    parent_id bigint REFERENCES public.shop_category(id) ON DELETE CASCADE
);

CREATE TABLE public.shop_products (
    id bigserial PRIMARY KEY,
    sku varchar(32) NOT NULL,
    title varchar(200) NOT NULL,
    kind varchar(10) NOT NULL,
    price numeric(10,2) DEFAULT 0.00 NOT NULL,
    category_id bigint NOT NULL REFERENCES public.shop_category(id),
    data jsonb DEFAULT '{}'::jsonb NOT NULL,
    legacy_code varchar(12),
    created timestamptz NOT NULL,
    updated timestamptz NOT NULL,
    CONSTRAINT sku_kind_unique UNIQUE (sku, kind)
);
CREATE INDEX title_idx ON public.shop_products USING btree (title);

CREATE TABLE public.shop_tag (id bigserial PRIMARY KEY, label varchar(50) NOT NULL UNIQUE);
CREATE TABLE public.shop_products_tags (
    id bigserial PRIMARY KEY,
    product_id bigint NOT NULL REFERENCES public.shop_products(id),
    tag_id bigint NOT NULL REFERENCES public.shop_tag(id)
);

CREATE TABLE public.shop_order (
    id bigserial PRIMARY KEY,
    customer_id bigint NOT NULL REFERENCES public.accounts_user(id) ON DELETE CASCADE,
    status public.order_status DEFAULT 'draft' NOT NULL,
    note text NOT NULL,
    total numeric(12,2),
    tags text[],
    created timestamptz NOT NULL,
    updated timestamptz NOT NULL
);

COPY public.shop_tag (id, label) FROM stdin;
1	sale
2	new;thing
\.

CREATE VIEW public.paid_orders AS SELECT o.id, u.email FROM public.shop_order o JOIN public.accounts_user u ON u.id = o.customer_id WHERE o.status = 'paid';
