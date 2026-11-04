// Product barcodes (GS1 GTIN-8, UPC-A/GTIN-12, EAN/GTIN-13, GTIN-14). A certified product needs one that
// is globally unique: a valid check digit, and not from the ranges GS1 reserves for in-store or
// restricted-circulation codes, which any shop can print for itself.

export type GtinCheck = { ok: true; gtin: string } | { ok: false; reason: string };

export function gtinCheckDigitOk(digits: string) {
  const body = digits.slice(0, -1);
  let sum = 0;
  for (let i = 0; i < body.length; i++) sum += Number(body[body.length - 1 - i]) * (i % 2 === 0 ? 3 : 1);
  return (10 - (sum % 10)) % 10 === Number(digits.at(-1));
}

// Returns the barcode as a 14-digit GTIN, so the same product compares equal however it was entered.
export function checkGtin(raw: string | null | undefined): GtinCheck {
  const code = (raw ?? "").replace(/[\s-]/g, "");
  if (!code) return { ok: false, reason: "no barcode" };
  if (!/^\d+$/.test(code)) return { ok: false, reason: `barcode "${raw}" isn't a GTIN (digits only)` };
  if (![8, 12, 13, 14].includes(code.length)) return { ok: false, reason: `barcode has ${code.length} digits; a GTIN has 8, 12, 13 or 14` };
  if (/^0+$/.test(code)) return { ok: false, reason: "barcode is all zeros" };
  if (!gtinCheckDigitOk(code)) return { ok: false, reason: `barcode ${code} has a wrong check digit` };
  const gtin = code.padStart(14, "0");
  // GTIN-13 prefixes 02, 04 and 20-29 (UPC-A starting 2 or 4), and GTIN-8 starting 0 or 2, are for
  // in-store and restricted use.
  const prefix = gtin.slice(1, 3);
  const restricted = code.length === 8 ? code[0] === "0" || code[0] === "2" : prefix === "02" || prefix === "04" || prefix[0] === "2";
  if (restricted) {
    return { ok: false, reason: `barcode ${code} is an in-store code, not a GS1-registered one` };
  }
  return { ok: true, gtin };
}
