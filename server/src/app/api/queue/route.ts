import { NextRequest, NextResponse } from "next/server";
import { verifyToken } from "@/lib/auth";
import { appendEntries, getPendingEntries } from "@/lib/queue";
import { normalizeEntry } from "@/lib/rules";

export async function GET(req: NextRequest) {
  if (!verifyToken(req, "any")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const pending = getPendingEntries();
  return NextResponse.json({ pendingCount: pending.length });
}

export async function POST(req: NextRequest) {
  if (!verifyToken(req, "mobile")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = await req.json().catch(() => null);
  const rawEntries: unknown[] = Array.isArray(body?.entries) ? body.entries : [];
  if (!rawEntries.length) {
    return NextResponse.json({ error: "entries array is required" }, { status: 400 });
  }
  const fallbackDate = new Date().toISOString().slice(0, 10);
  const normalized = rawEntries.map((item) => normalizeEntry(item, fallbackDate));
  const saved = appendEntries(normalized);
  const pending = getPendingEntries();
  return NextResponse.json({ saved, pendingCount: pending.length });
}
