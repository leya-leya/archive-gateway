# archive-gateway 开发计划与现状（DEV_PLAN）

## 一、系统拓扑
1. **移动端 PWA（手机浏览器 / 添加到主屏幕）**：输入口语或语音转文字 → 调 `POST /api/parse` → 预览微调 / 合并 → 点「确认提交」调 `POST /api/queue`。
2. **轻量服务器（24/7 在线，不存长期主档案）**：Bearer Token 鉴权（`MOBILE_TOKEN` / `SYNC_TOKEN` 分离）、调 OpenAI 兼容 `/chat/completions` 接口做结构化解析、隐私脱敏提醒、原子追加到 `data/inbox_queue.jsonl`、提供 `pending` / `ack` 接口。
3. **本地电脑（最终主权底座）**：Windows 计划任务（`pythonw.exe` 静默运行，每 15 分钟 + 登录自启 + 错过补跑）拉取未确认条目，按 UUID 幂等去重后写入：
   - `20_时间线/YYYY/YYYY-MM_日常流水.md`
   - 若含财务金额：`90_附件原件/财务账单/YYYY-MM_收支.csv`
   - 若为 `★` 重大节点：`20_时间线/YYYY/重大事件/YYYY-MM-DD_标题.md`

## 二、核心硬约束
- `POST /api/parse` **绝对不能写入任何文件**。
- `sync-client/pull_and_merge.py` 仅使用 Python 标准库，支持 **UUID 幂等去重** 与 **UTF-8**。
- 服务器只做短期暂存缓冲；`ack` 后立即从活跃队列移除，不上传长期主档案目录。

## 三、分阶段状态
- [x] **Phase 1**：初始化 Next.js App Router、环境变量、Bearer Token 鉴权、JSONL 暂存队列。
- [x] **Phase 2**：实现 `POST /api/parse`（OpenAI 兼容接口、11 个标签字典、4 种状态符、多意图拆分、单条模式、敏感信息正则脱敏告警）。
- [x] **Phase 3**：实现移动端 PWA 单页（Token 配置、输入、预览编辑、一键合并、删除/提交、`pending` 计数）。
- [x] **Phase 4**：实现 `GET /api/queue/pending` 与 `POST /api/queue/ack`。
- [x] **Phase 5**：在 Windows 笔记本配置 `ArchiveGatewaySync` 计划任务（`pythonw.exe` 无黑框运行，每 15 分钟 + 登录自启）。
- [x] **Phase 6**：轻量服务器 Docker Compose 部署（`127.0.0.1:3001:3000` + `./data:/app/data`），配合反向代理提供 HTTPS。
- [ ] **后续可选**：将标签/Prompt 规则与本地落盘路径模板进一步外置到配置文件；补充持久化 `HttpOnly Cookie` 选项以应对移动端浏览器清理 `localStorage`。
