#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
从 archive-gateway 轻量服务器拉取 pending 队列，
按 UUID 幂等去重并路由写入本地 个人档案/ 目录。
仅使用 Python 标准库。
"""

import csv
import json
import os
import re
import ssl
import subprocess
import sys
import traceback
import urllib.request
from datetime import datetime
from pathlib import Path


SCRIPT_DIR = Path(__file__).resolve().parent
CONFIG_PATH = SCRIPT_DIR / "config.json"
STATE_DIR = SCRIPT_DIR / ".sync_state"
APPLIED_IDS_FILE = STATE_DIR / "applied_ids.txt"
LOG_FILE = STATE_DIR / "sync.log"
FAIL_COUNT_FILE = STATE_DIR / "fail_count.txt"


def log(msg: str) -> None:
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    line = f"[{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}] {msg}"
    if sys.stdout is not None:
        print(line)
    with LOG_FILE.open("a", encoding="utf-8") as f:
        f.write(line + "\n")


def read_fail_count() -> int:
    try:
        return max(0, int(FAIL_COUNT_FILE.read_text(encoding="utf-8").strip()))
    except Exception:
        return 0


def write_fail_count(count: int) -> None:
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    FAIL_COUNT_FILE.write_text(str(max(0, count)), encoding="utf-8")


def notify_failure(title: str, message: str) -> None:
    """Best-effort system notification on failure (zero third-party deps)."""
    try:
        if sys.platform == "win32":
            ps_script = (
                "[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null;"
                "[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] > $null;"
                "$t = [System.Security.SecurityElement]::Escape($env:AG_NOTIFY_TITLE);"
                "$m = [System.Security.SecurityElement]::Escape($env:AG_NOTIFY_MSG);"
                "$xml = New-Object Windows.Data.Xml.Dom.XmlDocument;"
                "$xml.LoadXml(\"<toast><visual><binding template='ToastText02'><text id='1'>$t</text><text id='2'>$m</text></binding></visual></toast>\");"
                "$toast = [Windows.UI.Notifications.ToastNotification]::new($xml);"
                "$appId = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe';"
                "[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId).Show($toast);"
            )
            env = os.environ.copy()
            env["AG_NOTIFY_TITLE"] = title
            env["AG_NOTIFY_MSG"] = message
            creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
            subprocess.run(
                ["powershell", "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", ps_script],
                env=env,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                creationflags=creationflags,
                timeout=10,
                check=False,
            )
        elif sys.platform == "darwin":
            script = "on run argv\ndisplay notification (item 2 of argv) with title (item 1 of argv)\nend run"
            subprocess.run(
                ["osascript", "-e", script, title, message],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=10,
                check=False,
            )
    except Exception:
        # Never fail the sync task itself due to notification errors
        pass


def load_config() -> dict:
    if not CONFIG_PATH.exists():
        raise FileNotFoundError(f"缺少配置文件: {CONFIG_PATH}")
    return json.loads(CONFIG_PATH.read_text(encoding="utf-8"))


def load_applied_ids() -> set:
    if not APPLIED_IDS_FILE.exists():
        return set()
    return {
        line.strip()
        for line in APPLIED_IDS_FILE.read_text(encoding="utf-8").splitlines()
        if line.strip()
    }


def save_applied_ids(new_ids: list[str]) -> None:
    if not new_ids:
        return
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    with APPLIED_IDS_FILE.open("a", encoding="utf-8") as f:
        for eid in new_ids:
            f.write(eid + "\n")


def make_ssl_context(insecure_skip_verify: bool) -> ssl.SSLContext | None:
    if not insecure_skip_verify:
        return None
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    return ctx


def http_get_json(url: str, token: str, insecure_skip_verify: bool = False) -> dict:
    req = urllib.request.Request(
        url,
        headers={"Authorization": f"Bearer {token}"},
        method="GET",
    )
    with urllib.request.urlopen(req, timeout=20, context=make_ssl_context(insecure_skip_verify)) as resp:
        return json.loads(resp.read().decode("utf-8"))


def http_post_json(url: str, token: str, payload: dict, insecure_skip_verify: bool = False) -> dict:
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=20, context=make_ssl_context(insecure_skip_verify)) as resp:
        return json.loads(resp.read().decode("utf-8"))


def sanitize_filename(name: str) -> str:
    return re.sub(r'[\\/:*?"<>|]+', "_", name).strip() or "未命名事件"


def ensure_monthly_log(archive_root: Path, entry_date: str) -> Path:
    year = entry_date[:4]
    ym = entry_date[:7]
    log_path = archive_root / "20_时间线" / year / f"{ym}_日常流水.md"
    log_path.parent.mkdir(parents=True, exist_ok=True)
    if not log_path.exists():
        header = (
            f"---\nid: log-{ym}\ntype: timeline-log\nperiod: {ym}\n"
            f"updated: {entry_date}\nstatus: active\nsensitivity: L2-internal\n---\n\n"
            f"# {ym} 日常流水\n\n"
        )
        log_path.write_text(header, encoding="utf-8")
    return log_path


def append_expense_csv(archive_root: Path, entry: dict) -> None:
    expense = entry.get("expense") or {}
    amount = expense.get("amount")
    if amount is None:
        return
    entry_date = entry.get("entry_date", datetime.now().strftime("%Y-%m-%d"))
    ym = entry_date[:7]
    csv_path = archive_root / "90_附件原件" / "财务账单" / f"{ym}_收支.csv"
    csv_path.parent.mkdir(parents=True, exist_ok=True)
    exists = csv_path.exists()
    with csv_path.open("a", encoding="utf-8-sig", newline="") as f:
        writer = csv.writer(f)
        if not exists:
            writer.writerow(["日期", "方向", "金额", "币种", "分类", "账户", "备注", "来源ID"])
        writer.writerow([
            entry_date,
            expense.get("direction") or "",
            amount,
            expense.get("currency") or "CNY",
            expense.get("category") or "",
            expense.get("account") or "",
            entry.get("summary") or "",
            entry.get("id") or "",
        ])


def create_event_card(archive_root: Path, entry: dict) -> None:
    event_info = entry.get("event_card") or {}
    if not event_info.get("should_create") and entry.get("flag") != "★":
        return
    entry_date = entry.get("entry_date", datetime.now().strftime("%Y-%m-%d"))
    year = entry_date[:4]
    title = sanitize_filename(event_info.get("suggested_title") or entry.get("summary", "重大事件")[:20])
    event_dir = archive_root / "20_时间线" / year / "重大事件"
    event_dir.mkdir(parents=True, exist_ok=True)
    target = event_dir / f"{entry_date}_{title}.md"
    suffix = 2
    while target.exists():
        target = event_dir / f"{entry_date}_{title}_{suffix}.md"
        suffix += 1
    domains = event_info.get("domains") or entry.get("tags") or []
    content = (
        f"---\nid: event-{entry.get('id', '')[:8]}\ntype: event\ndate: {entry_date}\n"
        f"domains: {json.dumps(domains, ensure_ascii=False)}\n"
        f"updated: {entry_date}\nstatus: draft\nsensitivity: L2-internal\n---\n\n"
        f"# {title}\n\n## 原始记录\n{entry.get('markdown_line', '')}\n\n"
        f"## 后续补充\n- \n"
    )
    target.write_text(content, encoding="utf-8")


def main() -> None:
    cfg = load_config()
    server_url = cfg["server_url"].rstrip("/")
    sync_token = cfg["sync_token"]
    archive_root = Path(cfg["archive_root"])
    insecure_skip_verify = bool(cfg.get("insecure_skip_verify", False))

    resp = http_get_json(f"{server_url}/api/queue/pending", sync_token, insecure_skip_verify)
    entries = resp.get("entries") or []
    if not entries:
        log("无待同步条目")
        return

    applied = load_applied_ids()
    newly_applied: list[str] = []
    to_ack: list[str] = []

    for entry in entries:
        eid = entry.get("id")
        if not eid:
            continue
        if eid in applied:
            # Previously applied locally but ACK may have failed; re-ACK idempotently
            to_ack.append(eid)
            continue

        entry_date = entry.get("entry_date") or datetime.now().strftime("%Y-%m-%d")
        if not re.match(r"^\d{4}-\d{2}-\d{2}$", entry_date):
            entry_date = datetime.now().strftime("%Y-%m-%d")
        md_line = (entry.get("markdown_line") or "").strip()
        if not md_line:
            flag = entry.get("flag", "")
            prefix = f"{flag} " if flag else ""
            md_line = f"- {prefix}{entry_date[5:]} {entry.get('summary', '')}".strip()

        log_path = ensure_monthly_log(archive_root, entry_date)
        with log_path.open("a", encoding="utf-8") as f:
            f.write(md_line + "\n")

        append_expense_csv(archive_root, entry)
        create_event_card(archive_root, entry)

        applied.add(eid)
        newly_applied.append(eid)
        to_ack.append(eid)

    save_applied_ids(newly_applied)

    if to_ack:
        ack_resp = http_post_json(
            f"{server_url}/api/queue/ack",
            sync_token,
            {"ids": to_ack},
            insecure_skip_verify,
        )
        reacked = len(to_ack) - len(newly_applied)
        extra = f"（含补发 ACK {reacked} 条）" if reacked > 0 else ""
        log(f"已落盘 {len(newly_applied)} 条，ACK {len(to_ack)} 条{extra}，服务器剩余: {ack_resp.get('remaining')}")
    else:
        log("无有效待处理 ID")


if __name__ == "__main__":
    try:
        main()
        if read_fail_count() > 0:
            write_fail_count(0)
    except Exception as exc:
        log("同步异常:\n" + traceback.format_exc().rstrip())
        fail_count = read_fail_count() + 1
        write_fail_count(fail_count)
        try:
            cfg = load_config()
        except Exception:
            cfg = {}
        notify_on_failure = bool(cfg.get("notify_on_failure", True))
        try:
            threshold = max(1, int(cfg.get("notify_after_failures", 2)))
        except Exception:
            threshold = 2
        if notify_on_failure and fail_count >= threshold:
            err_text = str(exc).strip().splitlines()[0] if str(exc).strip() else type(exc).__name__
            if len(err_text) > 100:
                err_text = err_text[:97] + "..."
            notify_failure(
                f"Archive Gateway 同步失败（连续 {fail_count} 次）",
                f"{err_text}（详情见 .sync_state/sync.log）",
            )
        raise
