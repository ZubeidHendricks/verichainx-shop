// Uploads App Store screenshots and an app preview to the iOS version being prepared.
// Usage: node asc-media.mjs <appId> <screenshotsDir> <preview.mp4>
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const KEY_ID = "3RD2T7T3DN";
const ISSUER = "5c9dba94-c725-4d7d-aa47-8cba7f515031";
const KEY = fs.readFileSync(`${process.env.HOME}/.appstoreconnect/private_keys/AuthKey_${KEY_ID}.p8`, "utf8");
const [appId, shotsDir, previewFile] = process.argv.slice(2);

const b64 = (o) => Buffer.from(typeof o === "string" ? o : JSON.stringify(o)).toString("base64url");
function token() {
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: "ES256", kid: KEY_ID, typ: "JWT" });
  const body = b64({ iss: ISSUER, iat: now, exp: now + 1100, aud: "appstoreconnect-v1" });
  const sig = crypto.sign("sha256", Buffer.from(`${head}.${body}`), { key: KEY, dsaEncoding: "ieee-p1363" });
  return `${head}.${body}.${sig.toString("base64url")}`;
}

async function api(method, p, body) {
  const res = await fetch(`https://api.appstoreconnect.apple.com${p}`, {
    method,
    headers: { Authorization: `Bearer ${token()}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${p} -> ${res.status} ${text.slice(0, 600)}`);
  return text ? JSON.parse(text) : {};
}

async function uploadAsset(kind, setRel, setId, file) {
  const data = fs.readFileSync(file);
  const attrs = { fileName: path.basename(file), fileSize: data.length };
  if (kind === "appPreviews") attrs.mimeType = "video/mp4";
  const made = await api("POST", `/v1/${kind}`, {
    data: { type: kind, attributes: attrs, relationships: { [setRel]: { data: { type: `${setRel}s`, id: setId } } } },
  });
  for (const op of made.data.attributes.uploadOperations) {
    const headers = Object.fromEntries((op.requestHeaders || []).map((h) => [h.name, h.value]));
    const r = await fetch(op.url, { method: op.method, headers, body: data.subarray(op.offset, op.offset + op.length) });
    if (!r.ok) throw new Error(`upload part ${r.status}`);
  }
  const md5 = crypto.createHash("md5").update(data).digest("hex");
  await api("PATCH", `/v1/${kind}/${made.data.id}`, {
    data: { type: kind, id: made.data.id, attributes: { uploaded: true, sourceFileChecksum: md5 } },
  });
  console.log(`uploaded ${path.basename(file)}`);
}

const versions = await api("GET", `/v1/apps/${appId}/appStoreVersions?filter[platform]=IOS&limit=5`);
const version = versions.data.find((v) => ["PREPARE_FOR_SUBMISSION", "DEVELOPER_REJECTED", "REJECTED", "METADATA_REJECTED"].includes(v.attributes.appStoreState)) ?? versions.data[0];
console.log("version", version.attributes.versionString, version.attributes.appStoreState);
const locs = await api("GET", `/v1/appStoreVersions/${version.id}/appStoreVersionLocalizations`);
const loc = locs.data.find((l) => l.attributes.locale === "en-US") ?? locs.data[0];
console.log("locale", loc.attributes.locale);

// Screenshots: the 6.9-inch set (1320x2868 goes in APP_IPHONE_67).
const sets = await api("GET", `/v1/appStoreVersionLocalizations/${loc.id}/appScreenshotSets`);
let shotSet = sets.data.find((s) => s.attributes.screenshotDisplayType === "APP_IPHONE_67");
if (!shotSet) {
  shotSet = (await api("POST", "/v1/appScreenshotSets", {
    data: { type: "appScreenshotSets", attributes: { screenshotDisplayType: "APP_IPHONE_67" },
      relationships: { appStoreVersionLocalization: { data: { type: "appStoreVersionLocalizations", id: loc.id } } } },
  })).data;
}
const existing = await api("GET", `/v1/appScreenshotSets/${shotSet.id}/appScreenshots`);
for (const s of existing.data) await api("DELETE", `/v1/appScreenshots/${s.id}`);
for (const f of fs.readdirSync(shotsDir).filter((f) => f.endsWith(".png")).sort()) {
  await uploadAsset("appScreenshots", "appScreenshotSet", shotSet.id, path.join(shotsDir, f));
}

// App preview video.
if (previewFile) {
  const psets = await api("GET", `/v1/appStoreVersionLocalizations/${loc.id}/appPreviewSets`);
  let pset = psets.data.find((s) => s.attributes.previewType === "IPHONE_67");
  if (!pset) {
    pset = (await api("POST", "/v1/appPreviewSets", {
      data: { type: "appPreviewSets", attributes: { previewType: "IPHONE_67" },
        relationships: { appStoreVersionLocalization: { data: { type: "appStoreVersionLocalizations", id: loc.id } } } },
    })).data;
  }
  const old = await api("GET", `/v1/appPreviewSets/${pset.id}/appPreviews`);
  for (const p of old.data) await api("DELETE", `/v1/appPreviews/${p.id}`);
  await uploadAsset("appPreviews", "appPreviewSet", pset.id, previewFile);
}

// Report processing state.
await new Promise((r) => setTimeout(r, 15000));
const after = await api("GET", `/v1/appScreenshotSets/${shotSet.id}/appScreenshots`);
for (const s of after.data) console.log(s.attributes.fileName, s.attributes.assetDeliveryState?.state);
