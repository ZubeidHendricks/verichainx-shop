CREATE TABLE "resale_listings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"asset" text NOT NULL,
	"seller_wallet" text NOT NULL,
	"price_usdc" bigint NOT NULL,
	"listing_sig" text,
	"active" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "resale_asset_idx" ON "resale_listings" USING btree ("asset");