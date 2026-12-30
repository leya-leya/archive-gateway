import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { ArchiveEntry } from "./rules";

function getQueuePath(): string {
  return process.env.QUEUE_FILE_PATH || path.join(process.cwd(), "data", "inbox_queue.jsonl");
}

function ensureQueueFile(filePath: string) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  if (!fs.existsSync(filePath)) {
    fs.writeFileSync(filePath, "", "utf-8");
  }
}

export function readAllEntries(): ArchiveEntry[] {
  const filePath = getQueuePath();
  ensureQueueFile(filePath);
  const raw = fs.readFileSync(filePath, "utf-8");
  if (!raw.trim()) return [];
  const items: ArchiveEntry[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      items.push(JSON.parse(trimmed) as ArchiveEntry);
    } catch {
      // Skip corrupted JSONL line rather than crashing queue endpoints
    }
  }
  return items;
}

export function appendEntries(entries: ArchiveEntry[]): ArchiveEntry[] {
  const filePath = getQueuePath();
  ensureQueueFile(filePath);
  const now = new Date().toISOString();
  const saved: ArchiveEntry[] = entries.map((e) => ({
    ...e,
    id: e.id || crypto.randomUUID(),
    created_at: e.created_at || now,
    status: "pending",
  }));
  const chunk = saved.map((e) => JSON.stringify(e)).join("\n") + "\n";
  fs.appendFileSync(filePath, chunk, "utf-8");
  return saved;
}

export function getPendingEntries(): ArchiveEntry[] {
  return readAllEntries().filter((e) => e.status === "pending");
}

export function ackEntries(ids: string[]): { ackedCount: number; remaining: number } {
  const filePath = getQueuePath();
  ensureQueueFile(filePath);
  const idSet = new Set(ids);
  const all = readAllEntries();
  let ackedCount = 0;
  const remainingEntries: ArchiveEntry[] = [];

  for (const item of all) {
    if (item.id && idSet.has(item.id) && item.status === "pending") {
      ackedCount += 1;
      continue; // 确认落盘后立即从服务器活跃队列移除，避免长期留存明文
    }
    remainingEntries.push(item);
  }

  const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  const content =
    remainingEntries.length > 0
      ? remainingEntries.map((e) => JSON.stringify(e)).join("\n") + "\n"
      : "";
  fs.writeFileSync(tmpPath, content, "utf-8");
  fs.renameSync(tmpPath, filePath);

  return { ackedCount, remaining: remainingEntries.length };
}
