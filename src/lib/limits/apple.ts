import { createHash } from "node:crypto";

import { Environment, SignedDataVerifier } from "@apple/app-store-server-library";

// HeyBuddy Plus: checks the App Store's signed transaction (StoreKit's jwsRepresentation) the iOS app
// sends, so the server knows a subscription is real without trusting the app.

export const BUNDLE_ID = "com.verichainx.app";
export const APP_APPLE_ID = 6841973528;
export const PLUS_PRODUCTS = {
  "com.verichainx.app.plus.weekly": "week",
  "com.verichainx.app.plus.monthly": "month",
  "com.verichainx.app.plus.yearly": "month",
} as const;

// Apple Root CA - G3 (DER), from https://www.apple.com/certificateauthority/.
// SHA-256 63:34:3A:BF:B8:9A:6A:03:EB:B5:7E:9B:3F:5F:A7:BE:7C:4F:5C:75:6F:30:17:B3:A8:C4:88:C3:65:3E:91:79
const APPLE_ROOT_CA_G3 = "MIICQzCCAcmgAwIBAgIILcX8iNLFS5UwCgYIKoZIzj0EAwMwZzEbMBkGA1UEAwwSQXBwbGUgUm9vdCBDQSAtIEczMSYwJAYDVQQLDB1BcHBsZSBDZXJ0aWZpY2F0aW9uIEF1dGhvcml0eTETMBEGA1UECgwKQXBwbGUgSW5jLjELMAkGA1UEBhMCVVMwHhcNMTQwNDMwMTgxOTA2WhcNMzkwNDMwMTgxOTA2WjBnMRswGQYDVQQDDBJBcHBsZSBSb290IENBIC0gRzMxJjAkBgNVBAsMHUFwcGxlIENlcnRpZmljYXRpb24gQXV0aG9yaXR5MRMwEQYDVQQKDApBcHBsZSBJbmMuMQswCQYDVQQGEwJVUzB2MBAGByqGSM49AgEGBSuBBAAiA2IABJjpLz1AcqTtkyJygRMc3RCV8cWjTnHcFBbZDuWmBSp3ZHtfTjjTuxxEtX/1H7YyYl3J6YRbTzBPEVoA/VhYDKX1DyxNB0cTddqXl5dvMVztK517IDvYuVTZXpmkOlEKMaNCMEAwHQYDVR0OBBYEFLuw3qFYM4iapIqZ3r6966/ayySrMA8GA1UdEwEB/wQFMAMBAf8wDgYDVR0PAQH/BAQDAgEGMAoGCCqGSM49BAMDA2gAMGUCMQCD6cHEFl4aXTQY2e3v9GwOAEZLuN+yRhHFD/3meoyhpmvOwgPUnPWTxnS4at+qIxUCMG1mihDK1A3UT82NQz60imOlM27jbdoXt2QfyFMm+YhidDkLF1vLUagM6BgD56KyKA==";

export type PlusSubscription = {
  originalTransactionId: string;
  // "week" plans have weekly limits, monthly and yearly plans monthly ones.
  period: "week" | "month";
  expiresAt: number;
  environment: string;
};

let verifiers: SignedDataVerifier[] | undefined;
function getVerifiers() {
  if (!verifiers) {
    const roots = [Buffer.from(APPLE_ROOT_CA_G3, "base64")];
    // Production for App Store installs; Sandbox for TestFlight and App Review.
    verifiers = [
      new SignedDataVerifier(roots, false, Environment.PRODUCTION, BUNDLE_ID, APP_APPLE_ID),
      new SignedDataVerifier(roots, false, Environment.SANDBOX, BUNDLE_ID),
    ];
  }
  return verifiers;
}

// Verified results by token hash, so a busy app doesn't re-verify the certificate chain every request.
const cache = new Map<string, PlusSubscription | null>();

// The active subscription a token proves, or null (not Apple's, another app, not Plus, expired or refunded).
export async function verifyPlusToken(jws: string, now = Date.now()): Promise<PlusSubscription | null> {
  const key = createHash("sha256").update(jws).digest("hex");
  let sub = cache.get(key);
  if (sub === undefined) {
    sub = null;
    for (const v of getVerifiers()) {
      try {
        const t = await v.verifyAndDecodeTransaction(jws);
        const period = t.productId ? PLUS_PRODUCTS[t.productId as keyof typeof PLUS_PRODUCTS] : undefined;
        if (period && t.originalTransactionId && t.expiresDate && !t.revocationDate) {
          sub = { originalTransactionId: t.originalTransactionId, period, expiresAt: t.expiresDate, environment: String(t.environment) };
        }
        break;
      } catch {
        // Wrong environment or not valid; try the next.
      }
    }
    if (cache.size > 5_000) cache.clear();
    cache.set(key, sub);
  }
  return sub && sub.expiresAt > now ? sub : null;
}
