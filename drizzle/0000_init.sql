CREATE TYPE "public"."item_status" AS ENUM('draft', 'listed', 'sold', 'delisted');--> statement-breakpoint
CREATE TYPE "public"."offer_kind" AS ENUM('primary', 'resale');--> statement-breakpoint
CREATE TYPE "public"."order_status" AS ENUM('pending', 'paid', 'shipped', 'delivered', 'failed');--> statement-breakpoint
CREATE TABLE "agent_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"query" text NOT NULL,
	"engine" text NOT NULL,
	"steps" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"result" jsonb,
	"tokens_in" integer DEFAULT 0 NOT NULL,
	"tokens_out" integer DEFAULT 0 NOT NULL,
	"cost_usd" numeric(10, 6) DEFAULT '0' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "claims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"item_id" uuid NOT NULL,
	"asset" text NOT NULL,
	"shopify_order_id" text NOT NULL,
	"email_hash" text NOT NULL,
	"code_hash" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"claimed_by" text,
	"tx_sig" text,
	"claimed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"asset" text,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"category" text DEFAULT 'general' NOT NULL,
	"price_usdc" bigint NOT NULL,
	"photos" text[] DEFAULT '{}' NOT NULL,
	"fingerprint" jsonb,
	"registration_hash" text,
	"origin_sig" text,
	"metadata_uri" text,
	"shopify_product_id" text,
	"status" "item_status" DEFAULT 'draft' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "merchants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"domain" text,
	"domain_token" text,
	"domain_verified_at" timestamp with time zone,
	"payout_wallet" text,
	"vault_wallet" text NOT NULL,
	"vault_secret_enc" text NOT NULL,
	"agent_pubkey" text NOT NULL,
	"agent_secret_enc" text,
	"agent_endpoint" text,
	"categories" text[] DEFAULT '{}' NOT NULL,
	"collection_asset" text,
	"shopify_shop" text,
	"shopify_token_enc" text,
	"owner_wallet" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "merchants_domain_unique" UNIQUE("domain"),
	CONSTRAINT "merchants_shopify_shop_unique" UNIQUE("shopify_shop"),
	CONSTRAINT "merchants_owner_wallet_unique" UNIQUE("owner_wallet")
);
--> statement-breakpoint
CREATE TABLE "nonces" (
	"value" text PRIMARY KEY NOT NULL,
	"purpose" text NOT NULL,
	"data" jsonb,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "offers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"item_id" uuid NOT NULL,
	"merchant_id" uuid,
	"kind" "offer_kind" DEFAULT 'primary' NOT NULL,
	"seller_wallet" text NOT NULL,
	"asset" text NOT NULL,
	"price_usdc" bigint NOT NULL,
	"photos" text[] DEFAULT '{}' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"envelope" jsonb NOT NULL,
	"sig" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"offer_id" uuid NOT NULL,
	"buyer_wallet" text NOT NULL,
	"seller_wallet" text NOT NULL,
	"asset" text NOT NULL,
	"amount_usdc" bigint NOT NULL,
	"fee_usdc" bigint NOT NULL,
	"reference" text NOT NULL,
	"tx_sig" text,
	"status" "order_status" DEFAULT 'pending' NOT NULL,
	"events" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "orders_reference_unique" UNIQUE("reference"),
	CONSTRAINT "orders_tx_sig_unique" UNIQUE("tx_sig")
);
--> statement-breakpoint
CREATE TABLE "outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"to" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"delivered" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "records" (
	"sig" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"payload" jsonb NOT NULL,
	"hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "claims" ADD CONSTRAINT "claims_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_offer_id_offers_id_fk" FOREIGN KEY ("offer_id") REFERENCES "public"."offers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "claims_order_item_idx" ON "claims" USING btree ("shopify_order_id","item_id");--> statement-breakpoint
CREATE INDEX "items_merchant_idx" ON "items" USING btree ("merchant_id");--> statement-breakpoint
CREATE INDEX "items_asset_idx" ON "items" USING btree ("asset");--> statement-breakpoint
CREATE INDEX "offers_item_idx" ON "offers" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "offers_asset_idx" ON "offers" USING btree ("asset");