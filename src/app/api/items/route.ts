import { errorResponse, HttpError, jsonSafe, rateLimit } from "@/lib/http";
import { registerItem } from "@/lib/market/items";
import { fromUsdc } from "@/lib/money";
import { currentMerchant } from "@/lib/session";

export const maxDuration = 300;

const MAX_PHOTO_BYTES = 8 * 1024 * 1024;

// Create an item from photos and details: fingerprint, origin record, Core NFT (§5.2).
export async function POST(req: Request) {
  try {
    const m = await currentMerchant();
    if (!m) throw new HttpError("Sign in first", 401);
    rateLimit(`items:${m.id}`, 6, 600_000);
    const form = await req.formData();
    const title = String(form.get("title") ?? "").trim();
    const description = String(form.get("description") ?? "").trim();
    const category = String(form.get("category") ?? "general").trim().toLowerCase() || "general";
    const price = Number(form.get("price"));
    if (title.length < 2 || title.length > 80) throw new HttpError("Title must be 2-80 characters");
    if (description.length > 1000) throw new HttpError("Description is too long");
    if (!Number.isFinite(price) || price <= 0 || price > 1_000_000) throw new HttpError("Enter a price in USDC");
    const files = form.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0);
    if (files.length < 1 || files.length > 4) throw new HttpError("Add 1-4 photos");
    if (files.some((f) => f.size > MAX_PHOTO_BYTES || !f.type.startsWith("image/"))) throw new HttpError("Photos must be images under 8 MB");
    const photos = await Promise.all(files.map(async (f) => Buffer.from(await f.arrayBuffer())));
    const item = await registerItem({ merchant: m, title, description, category, priceUsdc: fromUsdc(price), photos, list: form.get("list") === "on" || form.get("list") === "true" });
    return Response.json(jsonSafe({ id: item.id, asset: item.asset, origin_sig: item.originSig, registration_hash: item.registrationHash, status: item.status, fingerprint: item.fingerprint }));
  } catch (err) {
    return errorResponse(err);
  }
}
