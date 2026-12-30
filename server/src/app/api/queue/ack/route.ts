import { NextRequest, NextResponse } from "next/server";
import { verifyToken } from "@/lib/auth";
import { ackEntries } from "@/lib/queue";

export async function POST(req: NextRequest) {
  if (!verifyToken(req, "sync")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = await req.json().catch(() => null);
  const ids: string[] = Array.isArray(body?.ids) ? body.ids : [];
  if (!ids.length) {
    return NextResponse.json({ error: "ids array is required" }, { status: 400 });
  }
  const result = ackEntries(ids);
  return NextResponse.json(result);
}
