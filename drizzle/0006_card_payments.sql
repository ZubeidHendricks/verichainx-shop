ALTER TABLE "merchants" ADD COLUMN "stripe_account_id" text;--> statement-breakpoint
ALTER TABLE "merchants" ADD COLUMN "stripe_charges_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "payment" text DEFAULT 'usdc' NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "stripe_payment_intent" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "buyer_email_hash" text;--> statement-breakpoint
ALTER TABLE "merchants" ADD CONSTRAINT "merchants_stripe_account_id_unique" UNIQUE("stripe_account_id");--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_stripe_payment_intent_unique" UNIQUE("stripe_payment_intent");