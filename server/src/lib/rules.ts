export const ALLOWED_TAGS = [
  "#职业",
  "#财务",
  "#健康",
  "#关系",
  "#装备",
  "#环境",
  "#遗产",
  "#决策",
  "#情感复盘",
  "#弃坑",
  "#事件",
] as const;

export type ArchiveFlag = "" | "!" | "?" | "★";

export interface ExpenseInfo {
  direction: "out" | "in" | null;
  amount: number | null;
  currency: string;
  account: string | null;
  category: string | null;
}

export interface EventCardInfo {
  should_create: boolean;
  suggested_title: string | null;
  domains: string[];
}

export interface ArchiveEntry {
  id?: string;
  created_at?: string;
  entry_date: string; // YYYY-MM-DD
  kind: "log" | "expense" | "event" | "decision" | "abandoned";
  flag: ArchiveFlag;
  tags: string[];
  summary: string;
  markdown_line: string;
  expense: ExpenseInfo | null;
  event_card: EventCardInfo;
  privacy_warning: string | null;
  status?: "pending" | "acked";
}

export const PARSE_SYSTEM_PROMPT = `你是「个人档案」的结构化录入助手。用户会输入一句口语（可能是记账、装备变动、身体状态、家庭/关系、灵感、决策、放弃某个项目、或重大事件）。

请把它拆解为 1 条或多条结构化记录，严格输出 JSON 对象：{"entries": [...]}。

可用标签（仅限以下 11 个）：
#职业、#财务、#健康、#关系、#装备、#环境、#遗产、#决策、#情感复盘、#弃坑、#事件

状态符 flag（仅限 "" / "!" / "?" / "★"）：
- ""：普通流水/碎碎念
- "!"：状态变更（改变当前资产、装备、健康基线、居住/工作环境）
- "?"：决策/念头（待验证判断、想放弃的事、复盘线索）
- "★"：重大节点（需要单开独立事件卡）

markdown_line 格式：
- 无状态符："- MM-DD 摘要 #标签1 #标签2"
- 有状态符："- ! MM-DD 摘要 #标签1 #标签2"（或 ? / ★）

隐私守门：
- 如果原文疑似包含明文密码、助记词、完整身份证号、银行卡号或私钥，请在 privacy_warning 写明提醒，并把 summary 和 markdown_line 中的敏感串替换为 [已脱敏]。

每条 entry 必须包含字段：
entry_date (YYYY-MM-DD), kind ("log"|"expense"|"event"|"decision"|"abandoned"), flag, tags, summary, markdown_line, expense (若无财务金额则为 null，若有则含 direction/amount/currency/account/category), event_card ({should_create, suggested_title, domains}), privacy_warning (无则为 null)。`;

const ALLOWED_FLAGS = new Set<ArchiveFlag>(["", "!", "?", "★"]);
const ALLOWED_KINDS = new Set<ArchiveEntry["kind"]>([
  "log",
  "expense",
  "event",
  "decision",
  "abandoned",
]);
const ALLOWED_TAG_SET = new Set<string>(ALLOWED_TAGS);

const SENSITIVE_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: "私钥片段", regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g },
  { label: "API Key / 令牌", regex: /\b(?:sk-[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{30,})\b/g },
  { label: "身份证号", regex: /(?<!\d)[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)/g },
  { label: "银行卡号", regex: /(?<!\d)\d{16,19}(?!\d)/g },
];

export function redactSensitiveText(text: string): { redacted: string; warnings: string[] } {
  let redacted = text;
  const warnings: string[] = [];
  for (const { label, regex } of SENSITIVE_PATTERNS) {
    regex.lastIndex = 0;
    if (regex.test(redacted)) {
      warnings.push(label);
      regex.lastIndex = 0;
      redacted = redacted.replace(regex, "[已脱敏]");
    }
  }
  return { redacted, warnings };
}

export function normalizeEntry(raw: unknown, fallbackDate: string): ArchiveEntry {
  const obj = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const rawDate = typeof obj.entry_date === "string" ? obj.entry_date.trim() : "";
  const entryDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : fallbackDate;

  const rawFlag = typeof obj.flag === "string" ? (obj.flag.trim() as ArchiveFlag) : "";
  const flag: ArchiveFlag = ALLOWED_FLAGS.has(rawFlag) ? rawFlag : "";

  const rawKind = typeof obj.kind === "string" ? (obj.kind.trim() as ArchiveEntry["kind"]) : "log";
  const kind: ArchiveEntry["kind"] = ALLOWED_KINDS.has(rawKind) ? rawKind : "log";

  const tags = Array.isArray(obj.tags)
    ? Array.from(
        new Set(
          obj.tags
            .filter((t): t is string => typeof t === "string")
            .map((t) => (t.startsWith("#") ? t.trim() : `#${t.trim()}`))
            .filter((t) => ALLOWED_TAG_SET.has(t))
        )
      )
    : [];

  const summaryRes = redactSensitiveText(
    typeof obj.summary === "string" ? obj.summary.trim() : ""
  );

  const mmdd = entryDate.slice(5);
  const tagSuffix = tags.length > 0 ? ` ${tags.join(" ")}` : "";
  const defaultMdLine = `- ${flag ? `${flag} ` : ""}${mmdd} ${summaryRes.redacted}${tagSuffix}`.trim();

  const mdRes = redactSensitiveText(
    typeof obj.markdown_line === "string" && obj.markdown_line.trim()
      ? obj.markdown_line.trim()
      : defaultMdLine
  );

  let expense: ExpenseInfo | null = null;
  if (obj.expense && typeof obj.expense === "object") {
    const exp = obj.expense as Record<string, unknown>;
    const amount =
      typeof exp.amount === "number" && Number.isFinite(exp.amount) ? exp.amount : null;
    if (amount !== null) {
      expense = {
        direction: exp.direction === "in" ? "in" : exp.direction === "out" ? "out" : null,
        amount,
        currency: typeof exp.currency === "string" && exp.currency.trim() ? exp.currency.trim() : "CNY",
        account: typeof exp.account === "string" && exp.account.trim() ? exp.account.trim() : null,
        category: typeof exp.category === "string" && exp.category.trim() ? exp.category.trim() : null,
      };
    }
  }

  const rawEventCard =
    obj.event_card && typeof obj.event_card === "object"
      ? (obj.event_card as Record<string, unknown>)
      : {};
  const shouldCreate = Boolean(rawEventCard.should_create) || flag === "★";
  const event_card: EventCardInfo = {
    should_create: shouldCreate,
    suggested_title:
      typeof rawEventCard.suggested_title === "string" && rawEventCard.suggested_title.trim()
        ? redactSensitiveText(rawEventCard.suggested_title.trim()).redacted
        : null,
    domains: Array.isArray(rawEventCard.domains)
      ? rawEventCard.domains.filter((d): d is string => typeof d === "string" && Boolean(d.trim()))
      : tags,
  };

  const detectedWarnings = Array.from(new Set([...summaryRes.warnings, ...mdRes.warnings]));
  const existingWarning =
    typeof obj.privacy_warning === "string" && obj.privacy_warning.trim()
      ? obj.privacy_warning.trim()
      : null;
  const privacy_warning =
    existingWarning && detectedWarnings.length > 0
      ? `${existingWarning}；本地规则额外脱敏：${detectedWarnings.join("、")}`
      : existingWarning || (detectedWarnings.length > 0 ? `疑似包含敏感信息（${detectedWarnings.join("、")}），已自动脱敏` : null);

  return {
    id: typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : undefined,
    created_at:
      typeof obj.created_at === "string" && obj.created_at.trim()
        ? obj.created_at.trim()
        : undefined,
    entry_date: entryDate,
    kind,
    flag,
    tags,
    summary: summaryRes.redacted,
    markdown_line: mdRes.redacted,
    expense,
    event_card,
    privacy_warning,
  };
}
