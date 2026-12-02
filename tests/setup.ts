import { config } from "dotenv";

config({ path: ".env.local", quiet: true });
// Tests use their own database and never call model APIs unless a test opts in.
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost:54329/vcx_test";
if (!process.env.TEST_USE_AI) {
  process.env.META_API_KEY = "";
  process.env.GROQ_API_KEY = "";
  process.env.AI_GATEWAY_API_KEY = "";
}
process.env.SHOPIFY_API_KEY ||= "test-key";
process.env.SHOPIFY_API_SECRET ||= "test-shopify-secret";
// Card payments are tested against a stand-in for Stripe; these only switch the feature on.
process.env.STRIPE_SECRET_KEY ||= "sk_test_placeholder";
process.env.STRIPE_PUBLISHABLE_KEY ||= "pk_test_placeholder";
process.env.STRIPE_WEBHOOK_SECRET ||= "whsec_placeholder";
