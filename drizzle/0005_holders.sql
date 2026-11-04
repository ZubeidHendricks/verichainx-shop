CREATE TABLE "holders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email_hash" text NOT NULL,
	"wallet" text NOT NULL,
	"secret_enc" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "holders_email_hash_unique" UNIQUE("email_hash"),
	CONSTRAINT "holders_wallet_unique" UNIQUE("wallet")
);
--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "held_for" uuid;--> statement-breakpoint
ALTER TABLE "merchants" ADD COLUMN "owner_email_hash" text;--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_held_for_holders_id_fk" FOREIGN KEY ("held_for") REFERENCES "public"."holders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchants" ADD CONSTRAINT "merchants_owner_email_hash_unique" UNIQUE("owner_email_hash");