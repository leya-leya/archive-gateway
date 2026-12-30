import { NextRequest } from "next/server";
import crypto from "node:crypto";

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf-8");
  const bufB = Buffer.from(b, "utf-8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyToken(
  req: NextRequest,
  scope: "mobile" | "sync" | "any" = "any"
): boolean {
  const auth = req.headers.get("authorization") || "";
  if (!auth.startsWith("Bearer ")) return false;
  const token = auth.slice(7).trim();
  if (!token) return false;

  const mobileToken = process.env.MOBILE_TOKEN || "";
  const syncToken = process.env.SYNC_TOKEN || "";

  if (scope === "mobile") return Boolean(mobileToken && safeEqual(token, mobileToken));
  if (scope === "sync") return Boolean(syncToken && safeEqual(token, syncToken));
  return Boolean(
    (mobileToken && safeEqual(token, mobileToken)) ||
      (syncToken && safeEqual(token, syncToken))
  );
}
