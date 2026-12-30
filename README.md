<div align="center">

<img src="./server/src/app/icon.svg" alt="Archive Gateway Logo" width="76" height="76" />

# Archive Gateway

**移动端个人档案录入网关 · 随手记在手机，数据落在自己电脑**

[![Next.js](https://img.shields.io/badge/Next.js-15-000000?logo=next.js&logoColor=white)](https://nextjs.org/)
[![Python](https://img.shields.io/badge/Python-Stdlib%20Only-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)](https://www.docker.com/)
[![OpenAI Compatible](https://img.shields.io/badge/LLM-OpenAI%20Compatible-412991)](https://platform.openai.com/docs/api-reference/chat)
[![Self-Hosted](https://img.shields.io/badge/Self--Hosted-Local%20First-10B981)](#系统架构与实现)

[核心特性](#可以做哪些事) · [运行前置条件](#运行前置条件) · [快速开始](#快速使用) · [系统架构](#系统架构与实现) · [安全说明](#安全与边界说明)

</div>

---

一个极简、低维护、**数据主权在本地**的移动端个人档案录入网关。

平时在手机上想到什么（花钱、状态变化、决定、想法、重大事件），随手打字或语音输入一句话；轻量服务器调用 AI 将其整理为结构化条目并放进短期暂存队列；家里电脑开机联网后，后台静默拉取并按规则合并到本地的纯文本 `个人档案/` 目录。

> **界面截图**
>
> 待补充真实手机端预览图（建议放入 `docs/images/`，覆盖：口语输入、AI 拆解预览卡片、本地 Markdown / CSV 落盘效果）。

---

## 运行前置条件

部署和使用本项目前，需要准备以下三样东西：

1. **模型 API Key（必须自备）**  
   服务端解析口语时调用 **OpenAI 兼容的 `/chat/completions` 接口**。你可以接入任意兼容服务（如 OpenAI、DeepSeek、硅基流动、Gemini 兼容端点或中转站），并填入对应的 `AI_BASE_URL`、`AI_API_KEY`、`AI_MODEL`。不配置则无法使用「整理预览」功能。
2. **一台运行服务端的机器**  
   推荐使用 24/7 在线的轻量云服务器（Docker Compose + HTTPS 反向代理），也可以先在本地跑开发测试。
3. **一台存放档案的本地电脑**  
   用于运行纯 Python 标准库同步脚本（Windows 已内置静默计划任务脚本 `register_task.ps1`；macOS / Linux 可用 `cron`）。

---

## 这个项目解决什么问题

- **手机随时记，电脑才落盘**：云端只做短期中转缓冲，不托管你的完整个人档案。
- **电脑关机也不丢数据**：家里电脑关机期间，手机照常录入，条目暂存在服务器 JSONL 队列中；开机登录后自动补拉。
- **AI 整理但由你确认**：先预览、微调日期 / 标签 / 状态符，再点「确认提交」入队，不会把错误解析直接写进档案。
- **纯文本、零外部数据库**：服务端用单文件 JSONL 队列，同步端只用 Python 标准库，长期可读、易备份，可配合 Obsidian 等任意 Markdown 工具使用。

---

## 可以做哪些事

- **口语 / 语音快速录入**：自动识别日期、类型（流水 / 记账 / 决策 / 弃坑 / 重大事件）并生成规范的 Markdown 列表行。
- **多意图自动拆分与一键合并**：一句话包含多件事时自动拆成多条预览；也支持开启「单条模式」或点击「合并为一条」。
- **11 个固定标签 + 4 种状态符**（定义在 `server/src/lib/rules.ts`）：
  - **标签**：`#职业`、`#财务`、`#健康`、`#关系`、`#装备`、`#环境`、`#遗产`、`#决策`、`#情感复盘`、`#弃坑`、`#事件`
  - **状态符**：`""`（普通流水）、`!`（状态变更）、`?`（决策 / 念头）、`★`（重大事件，会额外生成独立事件卡）
- **记账结构化提取**：识别收支方向、金额、币种、账户、分类，同步时自动追加到月度 CSV。
- **隐私脱敏提醒**：解析和入队时通过 AI 提示 + 本地正则（私钥片段、常见 API Key、身份证号、银行卡号）自动脱敏为 `[已脱敏]` 并给出告警。
- **幂等同步与自动落盘**：按 UUID 去重；即使某次 ACK 失败，下次拉取只会补发 ACK，不会重复写入。

---

## 系统架构与实现

```text
手机 PWA（Next.js 单页）
   ├── POST /api/parse   ──► OpenAI 兼容 /chat/completions（仅预览，不写文件）
   └── POST /api/queue   ──► data/inbox_queue.jsonl（暂存队列）
                                ▲
本地电脑（最终数据底座）           │ GET  /api/queue/pending
sync-client/pull_and_merge.py   │ POST /api/queue/ack（确认后立即从队列移除）
   ├── 20_时间线/YYYY/YYYY-MM_日常流水.md
   ├── 90_附件原件/财务账单/YYYY-MM_收支.csv
   └── 20_时间线/YYYY/重大事件/YYYY-MM-DD_标题.md
```

- **服务端（`server/`）**
  - **技术栈**：Next.js 15 App Router、React 19、TypeScript。
  - **双 Token 鉴权**：使用 `crypto.timingSafeEqual` 常量时间比对，区分 `MOBILE_TOKEN`（手机录入/解析）与 `SYNC_TOKEN`（同步端拉取/ACK）；`GET /api/queue`（获取待同步数量）两者均可访问。
  - **队列实现**：`data/inbox_queue.jsonl` 纯文本文件，`ack` 时通过临时文件 + `fs.renameSync` 原子替换并立即删除已确认条目。
  - **解析接口**：兼容任意 OpenAI 格式的 `/chat/completions` 接口（通过 `AI_BASE_URL` 配置）。
- **同步端（`sync-client/`）**
  - `pull_and_merge.py`：仅依赖 Python 标准库（`csv` / `json` / `ssl` / `urllib` 等），零第三方包。
  - 状态文件：`.sync_state/applied_ids.txt`（已落盘 UUID）与 `.sync_state/sync.log`（运行日志与异常堆栈）。
  - `register_task.ps1`：注册 Windows 计划任务 `ArchiveGatewaySync`，使用 `pythonw.exe` 无窗口静默运行（登录时触发 + 每 15 分钟重复 + 错过补跑）。

---

## 目录结构

```text
archive-gateway/
├── server/
│   ├── src/app/
│   │   ├── page.tsx                  # 移动端 PWA 单页
│   │   ├── layout.tsx                # 元信息与 PWA viewport
│   │   └── api/
│   │       ├── parse/route.ts        # AI 结构化解析（不落盘）
│   │       └── queue/
│   │           ├── route.ts          # GET 待同步数量 / POST 提交入队
│   │           ├── pending/route.ts  # GET 拉取待同步条目（sync）
│   │           └── ack/route.ts      # POST 确认落盘并清理（sync）
│   ├── src/lib/
│   │   ├── auth.ts                   # 双 Token Bearer 鉴权
│   │   ├── queue.ts                  # JSONL 文件队列读写与原子 ACK
│   │   └── rules.ts                  # 标签/状态符字典、Prompt 与正则脱敏
│   ├── public/                       # PWA manifest 与图标
│   ├── .env.example                  # 服务端环境变量模板
│   ├── Dockerfile
│   └── docker-compose.yml            # 默认映射 127.0.0.1:3001:3000
├── sync-client/
│   ├── config.example.json           # 同步端配置模板
│   ├── pull_and_merge.py             # 拉取、去重与本地落盘脚本
│   └── register_task.ps1             # Windows 计划任务注册脚本
├── DEV_PLAN.md
└── README.md
```

---

## 快速使用

### 1. 生成两个随机 Token

分别生成两组长随机字符串，用于 `MOBILE_TOKEN` 和 `SYNC_TOKEN`：

```bash
# Node.js
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

# 或 Python
python -c "import secrets; print(secrets.token_hex(32))"
```

### 2. 部署服务端

#### 方式 A：本地开发运行

```bash
cd server
cp .env.example .env.local
# 编辑 .env.local，填入你的模型 API 配置和两个 Token
npm install
npm run dev
```

#### 方式 B：服务器 Docker Compose 部署（推荐）

```bash
cd server
cp .env.example .env.local
# 编辑 .env.local 填入真实配置
docker compose up -d --build
```

默认只监听 `127.0.0.1:3001`（映射容器 `3000` 端口），队列数据持久化在 `./data`。建议在前面挂 Caddy / Nginx 提供 HTTPS 反向代理。

#### 服务端环境变量说明

| 变量名 | 必填 | 说明 |
| --- | --- | --- |
| `AI_BASE_URL` | 是 | OpenAI 兼容接口地址，如 `https://api.example.com/v1`（自动拼接 `/chat/completions`） |
| `AI_API_KEY` | 是 | 自备的模型 API Key |
| `AI_MODEL` | 否 | 模型名称，默认 `gpt-4o-mini` |
| `MOBILE_TOKEN` | 是 | 手机网页端访问令牌 |
| `SYNC_TOKEN` | 是 | 本地同步脚本访问令牌 |
| `QUEUE_FILE_PATH` | 否 | 队列文件路径，默认 `./data/inbox_queue.jsonl` |

### 3. 配置手机端 PWA

1. 用手机浏览器打开你的 HTTPS 网关地址。
2. 首次打开时粘贴 `MOBILE_TOKEN`，保存在本机浏览器 `localStorage` 中。
3. 可点击「添加到主屏幕」作为 PWA 使用。

> **小提示**：部分手机浏览器（尤其是 iOS Safari）的桌面快捷方式与浏览器本体的 `localStorage` 是**隔离**的，在常用入口保存一次 Token 即可。

### 4. 配置本地同步端

```bash
cd sync-client
cp config.example.json config.json
```

编辑 `sync-client/config.json`：

```json
{
  "server_url": "https://your-gateway.example.com",
  "sync_token": "与服务端 SYNC_TOKEN 一致",
  "archive_root": "C:/Users/YourName/Documents/个人档案",
  "insecure_skip_verify": false,
  "notify_on_failure": true,
  "notify_after_failures": 2
}
```

| 字段 | 说明 |
| --- | --- |
| `server_url` | 服务端地址（不带尾部斜杠也兼容） |
| `sync_token` | 与服务端 `.env.local` 中的 `SYNC_TOKEN` 保持一致 |
| `archive_root` | 本地档案根目录（不存在的子目录会自动创建） |
| `insecure_skip_verify` | 可选，默认 `false`；仅在使用自签 HTTPS 证书时设为 `true` |
| `notify_on_failure` | 可选，默认 `true`；同步连续失败达到阈值时发送系统通知 |
| `notify_after_failures` | 可选，默认 `2`；连续失败多少次后弹窗提醒（成功一次后自动清零） |

#### 失败提醒在不同系统下的表现

同步脚本保持**零第三方依赖**，仅在同步失败且达到连续失败次数阈值时尝试发送系统通知（成功时完全静默）：

| 系统 | 表现 | 实现方式 |
| --- | --- | --- |
| **Windows** | 右下角弹出原生系统通知（Toast） | 调用系统自带 PowerShell（隐藏窗口），不依赖额外包 |
| **macOS** | 右上角弹出原生系统通知 | 调用系统自带 `osascript` |
| **Linux / 其他** | 不弹窗，仅写入日志并返回非零退出码 | 可查看 `.sync_state/sync.log` 或配合 `cron` 邮件告警 |

先手动运行一次验证：

```bash
python pull_and_merge.py
```

#### 设置定时自动同步

- **Windows（开机自启 + 静默无黑框）**：

  ```powershell
  powershell -ExecutionPolicy Bypass -File .\register_task.ps1
  ```

  默认任务名为 `ArchiveGatewaySync`，每 15 分钟运行一次，并在当前用户登录 Windows 时自动触发（带错过补跑）。脚本优先使用同目录的 `pythonw.exe`，不会弹出终端窗口；运行日志见 `sync-client/.sync_state/sync.log`。

- **macOS / Linux（cron 示例）**：

  ```cron
  */15 * * * * cd /path/to/archive-gateway/sync-client && /usr/bin/python3 pull_and_merge.py
  ```

---

## 安全与边界说明

- **请勿提交以下文件到 Git**：`server/.env.local`、`server/data/*.jsonl`、`sync-client/config.json`、`sync-client/.sync_state/`（已通过根目录 `.gitignore` 忽略）。
- **定位为个人单用户工具**：队列读写为同步文件操作，无数据库锁，适合个人低频使用。
- **公网部署务必使用 HTTPS**：Token 通过 HTTP Header 传输，请通过反向代理启用 TLS。
- **自定义规则与目录**：当前标签字典、Prompt 在 `server/src/lib/rules.ts` 中，本地落盘目录结构在 `sync-client/pull_and_merge.py` 中，后续可按需进一步抽离为独立配置文件。
