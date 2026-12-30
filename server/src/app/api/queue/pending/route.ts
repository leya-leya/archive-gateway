import { NextRequest, NextResponse } from "next/server";
import { verifyToken } from "@/lib/auth";
import { getPendingEntries } from "@/lib/queue";

export async function GET(req: NextRequest) {
  if (!verifyToken(req, "sync")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const entries = getPendingEntries();
  return NextResponse.json({ entries });
}
