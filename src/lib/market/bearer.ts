import { HttpError } from "../http";
import { keyFromToken } from "./api-keys";

export const bearerToken = (req: Request) => req.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];

export async function requireKey(req: Request) {
  const key = await keyFromToken(bearerToken(req));
  if (!key) throw new HttpError("Send a valid API key as 'Authorization: Bearer <key>'", 401);
  return key;
}
