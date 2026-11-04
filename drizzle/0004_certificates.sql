CREATE TABLE "certificates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"shopify_product_id" text NOT NULL,
	"shopify_variant_id" text NOT NULL,
	"barcode" text,
	"gtin" text,
	"title" text NOT NULL,
	"variant_title" text,
	"description" text DEFAULT '' NOT NULL,
	"category" text DEFAULT 'general' NOT NULL,
	"price_usdc" bigint NOT NULL,
	"photos" text[] DEFAULT '{}' NOT NULL,
	"status" text NOT NULL,
	"reasons" text[] DEFAULT '{}' NOT NULL,
	"evidence" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"fingerprint" jsonb,
	"input_hash" text NOT NULL,
	"record_hash" text,
	"record_sig" text,
	"units_minted" integer DEFAULT 0 NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "certificate_id" uuid;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "serial" integer;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "unit_ref" text;--> statement-breakpoint
ALTER TABLE "certificates" ADD CONSTRAINT "certificates_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "certificates_variant_idx" ON "certificates" USING btree ("merchant_id","shopify_variant_id");--> statement-breakpoint
CREATE INDEX "certificates_gtin_idx" ON "certificates" USING btree ("gtin");--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_certificate_id_certificates_id_fk" FOREIGN KEY ("certificate_id") REFERENCES "public"."certificates"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_unit_ref_unique" UNIQUE("unit_ref");