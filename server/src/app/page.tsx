"use client";

import { useEffect, useState } from "react";
import type { ArchiveEntry, ArchiveFlag } from "@/lib/rules";
import { ALLOWED_TAGS } from "@/lib/rules";

const FLAG_PRIORITY: Record<ArchiveFlag, number> = {
  "": 0,
  "?": 1,
  "!": 2,
  "★": 3,
};

const QUICK_EXAMPLES = [
  "今天买咖啡花了28走支付宝",
  "决定这周把副业项目先停掉",
  "体检血压正常，最近睡眠变好了",
];

function mergeArchiveEntries(items: ArchiveEntry[]): ArchiveEntry {
  const first = items[0];
  const entryDate = first.entry_date;
  const highestFlag = items.reduce<ArchiveFlag>(
    (best, cur) => (FLAG_PRIORITY[cur.flag] > FLAG_PRIORITY[best] ? cur.flag : best),
    ""
  );
  const tags = Array.from(new Set(items.flatMap((e) => e.tags)));
  const summary = items
    .map((e) => e.summary.trim())
    .filter(Boolean)
    .join("；");

  const mmdd = entryDate.slice(5);
  const flagPrefix = highestFlag ? `${highestFlag} ` : "";
  const tagSuffix = tags.length > 0 ? ` ${tags.join(" ")}` : "";
  const markdown_line = `- ${flagPrefix}${mmdd} ${summary}${tagSuffix}`.trim();

  const expense = items.find((e) => e.expense && e.expense.amount !== null)?.expense || null;
  const shouldCreateEvent =
    highestFlag === "★" || items.some((e) => e.event_card?.should_create);
  const eventTitle =
    items.find((e) => e.event_card?.suggested_title)?.event_card?.suggested_title || null;
  const warnings = Array.from(
    new Set(items.map((e) => e.privacy_warning).filter((w): w is string => Boolean(w)))
  );

  return {
    entry_date: entryDate,
    kind: expense ? "expense" : shouldCreateEvent ? "event" : first.kind,
    flag: highestFlag,
    tags,
    summary,
    markdown_line,
    expense,
    event_card: {
      should_create: shouldCreateEvent,
      suggested_title: eventTitle,
      domains: tags,
    },
    privacy_warning: warnings.length > 0 ? warnings.join("；") : null,
  };
}

export default function HomePage() {
  const [token, setToken] = useState("");
  const [savedToken, setSavedToken] = useState("");
  const [inputText, setInputText] = useState("");
  const [singleMode, setSingleMode] = useState(false);
  const [entries, setEntries] = useState<ArchiveEntry[]>([]);
  const [pendingCount, setPendingCount] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [isError, setIsError] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => {
    const t = localStorage.getItem("archive_mobile_token") || "";
    if (t) {
      setSavedToken(t);
      setToken(t);
      refreshPending(t);
    }
  }, []);

  function showNotice(text: string, error = false) {
    setMessage(text);
    setIsError(error);
  }

  async function refreshPending(t: string) {
    try {
      const res = await fetch("/api/queue", {
        headers: { Authorization: `Bearer ${t}` },
      });
      if (res.status === 401) {
        setPendingCount(null);
        showNotice("Token 验证失败，请在右上角齿轮中重置", true);
        return;
      }
      if (res.ok) {
        const data = await res.json();
        setPendingCount(data.pendingCount ?? 0);
      }
    } catch {
      // ignore network error on silent refresh
    }
  }

  function saveToken() {
    const trimmed = token.trim();
    if (!trimmed) return;
    localStorage.setItem("archive_mobile_token", trimmed);
    setSavedToken(trimmed);
    showNotice("Token 已保存到本机浏览器");
    refreshPending(trimmed);
  }

  async function handleParse() {
    if (!inputText.trim() || !savedToken || loading) return;
    setLoading(true);
    setMessage("");
    setIsError(false);
    try {
      const today = new Date().toLocaleDateString("sv-SE");
      const res = await fetch("/api/parse", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${savedToken}`,
        },
        body: JSON.stringify({
          text: inputText,
          local_date: today,
          single_entry: singleMode,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showNotice(res.status === 401 ? "Token 无效，请重置 Token" : data.error || "解析失败", true);
        return;
      }
      const nextEntries: ArchiveEntry[] = data.entries || [];
      setEntries(nextEntries);
      showNotice(
        nextEntries.length > 1
          ? `已拆出 ${nextEntries.length} 条预览，不需要拆分可点「合并为一条」`
          : `已生成 ${nextEntries.length} 条预览，确认后提交`
      );
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      showNotice("网络错误：" + String(err), true);
    } finally {
      setLoading(false);
    }
  }

  async function handleCommit(items: ArchiveEntry[]) {
    if (!items.length || !savedToken || loading) return;
    setLoading(true);
    setMessage("");
    setIsError(false);
    try {
      const res = await fetch("/api/queue", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${savedToken}`,
        },
        body: JSON.stringify({ entries: items }),
      });
      const data = await res.json();
      if (!res.ok) {
        showNotice(res.status === 401 ? "Token 无效，请重置 Token" : data.error || "提交失败", true);
        return;
      }
      setEntries((prev) => {
        const remaining = prev.filter((e) => !items.includes(e));
        if (remaining.length === 0) {
          setInputText("");
        }
        return remaining;
      });
      setPendingCount(data.pendingCount ?? null);
      showNotice(`已入队 ${data.saved?.length || 0} 条，等待家里电脑拉取`);
    } catch (err) {
      showNotice("提交失败：" + String(err), true);
    } finally {
      setLoading(false);
    }
  }

  function handleMergeAll() {
    if (entries.length <= 1) return;
    const merged = mergeArchiveEntries(entries);
    setEntries([merged]);
    showNotice("已合并为 1 条，可微调后提交");
  }

  function updateEntry(idx: number, patch: Partial<ArchiveEntry>) {
    setEntries((prev) => prev.map((e, i) => (i === idx ? { ...e, ...patch } : e)));
  }

  function toggleTag(idx: number, tag: string) {
    setEntries((prev) =>
      prev.map((e, i) => {
        if (i !== idx) return e;
        const exists = e.tags.includes(tag);
        const nextTags = exists ? e.tags.filter((t) => t !== tag) : [...e.tags, tag];
        return { ...e, tags: nextTags };
      })
    );
  }

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="top-bar-inner">
          <h1 className="app-title">档案录入</h1>
          <div className="top-actions">
            <button
              type="button"
              className="pending-pill"
              onClick={() => savedToken && refreshPending(savedToken)}
              title="点击刷新待同步数量"
            >
              <span>待同步</span>
              <strong>{pendingCount === null ? "-" : pendingCount}</strong>
              <span aria-hidden="true">↻</span>
            </button>
            {savedToken && (
              <button
                type="button"
                className={`icon-btn${settingsOpen ? " active" : ""}`}
                onClick={() => setSettingsOpen((prev) => !prev)}
                aria-label="设置"
                title="设置"
              >
                ⚙
              </button>
            )}
          </div>

          {savedToken && settingsOpen && (
            <div className="settings-popover">
              <button
                type="button"
                className="settings-danger-btn"
                onClick={() => {
                  localStorage.removeItem("archive_mobile_token");
                  setSavedToken("");
                  setSettingsOpen(false);
                  setPendingCount(null);
                  setEntries([]);
                }}
              >
                重置 Token
              </button>
            </div>
          )}
        </div>
      </header>

      <main className="content-area">
        {!savedToken ? (
          <section className="token-card">
            <h2 style={{ margin: "0 0 8px", fontSize: 16 }}>连接你的归档网关</h2>
            <p style={{ margin: "0 0 14px", fontSize: 13.5, color: "#64748b" }}>
              首次使用，请输入服务端配置的 MOBILE_TOKEN（仅保存在本机浏览器）：
            </p>
            <input
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && saveToken()}
              placeholder="粘贴 MOBILE_TOKEN"
              className="field-input"
              style={{ marginBottom: 12, padding: "12px" }}
            />
            <button
              type="button"
              onClick={saveToken}
              className="btn-parse"
              style={{ width: "100%" }}
            >
              保存 Token
            </button>
          </section>
        ) : (
          <>
            {message && (
              <div className={`status-banner${isError ? " error" : ""}`}>
                {message}
              </div>
            )}

            {entries.length === 0 && (
              <div className="empty-state">
                <p className="empty-title">想到什么，直接写在底部</p>
                <p className="empty-sub">支持语音输入 · 自动分类打标 · 确认后才会入队</p>
                <div className="sample-chips">
                  {QUICK_EXAMPLES.map((sample) => (
                    <button
                      key={sample}
                      type="button"
                      className="sample-chip"
                      onClick={() => setInputText(sample)}
                    >
                      {sample}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {entries.length > 1 && (
              <div className="batch-bar">
                <button
                  type="button"
                  className="batch-btn"
                  onClick={handleMergeAll}
                  disabled={loading}
                >
                  合并为一条
                </button>
                <button
                  type="button"
                  className="batch-btn primary"
                  onClick={() => handleCommit(entries)}
                  disabled={loading}
                >
                  全部提交（{entries.length}）
                </button>
              </div>
            )}

            {entries.map((entry, idx) => (
              <section key={idx} className="entry-card">
                {entry.privacy_warning && (
                  <div className="entry-alert">
                    隐私提醒：{entry.privacy_warning}
                  </div>
                )}

                <div className="entry-row">
                  <input
                    type="date"
                    className="field-input"
                    value={entry.entry_date}
                    onChange={(e) => updateEntry(idx, { entry_date: e.target.value })}
                    style={{ flex: 1 }}
                  />
                  <select
                    className="field-input"
                    value={entry.flag}
                    onChange={(e) => updateEntry(idx, { flag: e.target.value as ArchiveFlag })}
                    style={{ width: "auto", minWidth: 112 }}
                  >
                    <option value="">普通流水</option>
                    <option value="!">! 状态变更</option>
                    <option value="?">? 决策念头</option>
                    <option value="★">★ 重大事件</option>
                  </select>
                </div>

                <textarea
                  rows={3}
                  className="field-input"
                  value={entry.markdown_line}
                  onChange={(e) => updateEntry(idx, { markdown_line: e.target.value })}
                  style={{ marginBottom: 10, lineHeight: 1.45, resize: "vertical" }}
                />

                <div className="tag-grid">
                  {ALLOWED_TAGS.map((tag) => {
                    const active = entry.tags.includes(tag);
                    return (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => toggleTag(idx, tag)}
                        className={`tag-pill${active ? " active" : ""}`}
                      >
                        {tag}
                      </button>
                    );
                  })}
                </div>

                {entry.expense && entry.expense.amount !== null && (
                  <div className="meta-note">
                    记账：{entry.expense.direction === "in" ? "收入" : "支出"}{" "}
                    {entry.expense.amount} {entry.expense.currency}
                    {entry.expense.account ? ` · ${entry.expense.account}` : ""}
                    {entry.expense.category ? ` · ${entry.expense.category}` : ""}
                  </div>
                )}

                {(entry.flag === "★" || entry.event_card?.should_create) && (
                  <div className="event-box">
                    <span>★ 事件卡：</span>
                    <input
                      type="text"
                      value={entry.event_card?.suggested_title || ""}
                      placeholder="输入事件卡标题"
                      onChange={(e) =>
                        updateEntry(idx, {
                          event_card: {
                            should_create: true,
                            suggested_title: e.target.value,
                            domains: entry.event_card?.domains || entry.tags,
                          },
                        })
                      }
                    />
                  </div>
                )}

                <div className="entry-actions">
                  <button
                    type="button"
                    className="btn-commit"
                    onClick={() => handleCommit([entry])}
                    disabled={loading}
                  >
                    确认提交
                  </button>
                  <button
                    type="button"
                    className="btn-delete"
                    onClick={() => setEntries((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    删除
                  </button>
                </div>
              </section>
            ))}
          </>
        )}
      </main>

      {savedToken && (
        <div className="composer-dock">
          <div className="composer-inner">
            <textarea
              rows={2}
              className="composer-textarea"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !loading) {
                  handleParse();
                }
              }}
              placeholder="说或写一句话，点右侧整理预览…"
            />
            <div className="composer-bar">
              <button
                type="button"
                className={`mode-toggle${singleMode ? " active" : ""}`}
                onClick={() => setSingleMode((prev) => !prev)}
                aria-pressed={singleMode}
                title="开启后要求 AI 强制输出 1 条记录"
              >
                <span>{singleMode ? "✓ 单条" : "自动拆分"}</span>
              </button>
              <button
                type="button"
                className="btn-parse"
                onClick={handleParse}
                disabled={loading || !inputText.trim()}
              >
                {loading ? "整理中…" : "整理预览"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
