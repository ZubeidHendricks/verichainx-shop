import { clientIp, errorResponse, HttpError, rateLimit } from "@/lib/http";
import { consume, identify } from "@/lib/limits/quota";
import { checkChat, MAX_SCREENSHOTS, MAX_TEXT } from "@/lib/scam/check";

export const maxDuration = 120;

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

// Multipart: text (optional) and up to four screenshots (field "screenshot"). Nothing is stored.
export async function POST(req: Request) {
  try {
    rateLimit(`scam:${clientIp(req)}`, 6);
    const form = await req.formData().catch(() => {
      throw new HttpError("Send the messages as form data");
    });
    const text = String(form.get("text") ?? "").trim();
    if (text.length > MAX_TEXT) throw new HttpError(`Paste at most ${MAX_TEXT.toLocaleString("en")} characters`);
    const files = form.getAll("screenshot").filter((f): f is File => f instanceof File && f.size > 0);
    if (files.length > MAX_SCREENSHOTS) throw new HttpError(`Add at most ${MAX_SCREENSHOTS} screenshots`);
    if (files.some((f) => f.size > MAX_IMAGE_BYTES || !f.type.startsWith("image/"))) {
      throw new HttpError("Screenshots must be images under 4 MB");
    }
    if (!text && !files.length) throw new HttpError("Paste the messages or add a screenshot");
    const screenshots = await Promise.all(files.map(async (f) => Buffer.from(await f.arrayBuffer())));
    // Reading screenshots is an AI call, so it counts against the asker's limit. Text alone uses only
    // fixed rules and isn't counted.
    const grant = screenshots.length ? await consume(await identify(req), "scam_photo") : null;
    let result: Awaited<ReturnType<typeof checkChat>>;
    try {
      result = await checkChat({ text, screenshots });
    } catch (err) {
      await grant?.release();
      throw err;
    }
    // The model couldn't read them and the rules ran alone: not counted.
    if (result.fallbackUsed) await grant?.release();
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return errorResponse(err);
  }
}
