import { NextRequest, NextResponse } from "next/server";
import { verifyToken } from "@/lib/auth";
import { normalizeEntry, PARSE_SYSTEM_PROMPT } from "@/lib/rules";

function buildChatCompletionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  if (trimmed.endsWith("/chat/completions")) {
    return trimmed;
  }
  return `${trimmed}/chat/completions`;
}

export async function POST(req: NextRequest) {
  if (!verifyToken(req, "mobile")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json().catch(() => null);
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  const singleEntry = Boolean(body?.single_entry);
  const rawDate = typeof body?.local_date === "string" ? body.local_date.trim() : "";
  const localDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
    ? rawDate
    : new Date().toISOString().slice(0, 10);

  if (!text) {
    return NextResponse.json({ error: "text is required" }, { status: 400 });
  }

  const baseUrl = (process.env.AI_BASE_URL || "").trim();
  const apiKey = (process.env.AI_API_KEY || "").trim();
  const model = (process.env.AI_MODEL || "gpt-4o-mini").trim();

  if (!baseUrl || !apiKey) {
    return NextResponse.json(
      { error: "请在服务端 .env.local 中配置 AI_BASE_URL 和 AI_API_KEY" },
      { status: 500 }
    );
  }

  const endpoint = buildChatCompletionsUrl(baseUrl);
  const singleHint = singleEntry
    ? "\n注意：用户已开启「单条模式」，请务必将所有内容归纳合并为恰好 1 条 entry（entries 数组长度必须为 1），保留关键细节、金额与标签。"
    : "";
  const userMessage = `当前手机日期：${localDate}\n用户输入：${text}${singleHint}`;

  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: PARSE_SYSTEM_PROMPT },
          { role: "user", content: userMessage },
        ],
        response_format: { type: "json_object" },
      }),
    });
  } catch (err) {
    return NextResponse.json(
      { error: `请求中转站 API 失败: ${String(err)}` },
      { status: 502 }
    );
  }

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    return NextResponse.json(
      {
        error:
          data?.error?.message ||
          data?.message ||
          `AI API error (${res.status})`,
      },
      { status: res.status }
    );
  }

  const content = data?.choices?.[0]?.message?.content;
  const rawText = (typeof content === "string" ? content : "{}")
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();

  try {
    const parsed = JSON.parse(rawText);
    const rawEntries = Array.isArray(parsed?.entries) ? parsed.entries : [];
    const entries = rawEntries.map((item: unknown) => normalizeEntry(item, localDate));
    return NextResponse.json({ entries });
  } catch {
    return NextResponse.json(
      { error: "模型返回的不是有效 JSON", raw: rawText },
      { status: 502 }
    );
  }
}
