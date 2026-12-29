---
name: maker-mcp-isolated-dev
description: Manage Maker MCP source-repository console/canvas dev instances safely. Only isolate TAPTAP_MAKER_HOME when another live Maker console instance is actually running (or when explicitly requested); otherwise reuse the user's normal ~/.taptap-maker home so login, projects, and runtimes stay intact. Even when isolated, reuse read-only login credentials from ~/.taptap-maker instead of dropping authentication.
---

# Maker MCP 开发环境启动与按需隔离

开发 Maker MCP 源码仓库并验证本地控制台/画布时，核心目标只有两个：**不破坏已有运行中的控制台，也不无故割裂用户本机的正常环境（登录态、项目列表、Runtime）。**

## 第一步：只读探测是否存在冲突控制台

启动或重建前，只读检查默认目录 `~/.taptap-maker/console/session.json` 及其 `/api/health`（不输出凭证、不杀进程）：

- **判定为「存在冲突」的唯一条件**：`session.json` 中记录的 PID 仍存活、`/api/health` 可达，且其入口或版本与本次开发产物不同（说明另一个 AI 或用户正在使用原控制台）。
- **不算冲突的情况**：`session.json` 不存在、PID 已退出、`/api/health` 不可达，或本机仅后台挂着无控制台会话的 MCP 进程。

## 第二步：二选一启动策略

### 情况 A：无冲突控制台（默认直连模式）

本机没有其他控制台在运行，且用户未要求隔离时，**不要新建空 `TAPTAP_MAKER_HOME`**。

1. **只隔离构建产物路径**（不覆盖已安装版 `dist/maker.js`）：
   ```bash
   maker_dev_entry="${TMPDIR:-/tmp}/maker-dev-bundle/maker.mjs"
   mkdir -p "$(dirname "$maker_dev_entry")"
   MAKER_BUNDLE_OUTFILE="$maker_dev_entry" node scripts/bundle-maker.js
   ```
2. **直接使用本机默认 `~/.taptap-maker` 启动开发控制台**：
   ```bash
   node "$maker_dev_entry" console open --no-open --json
   ```
   - 直接复用本机已登录的 Maker 凭证、项目登记、模型设置与本地 Runtime，零重复登录。
   - 不需要再额外造假项目或临时凭证目录；如需操作画布/项目，按用户明确指定的目标项目传 `--target-dir`。

### 情况 B：存在存活原控制台（或用户明确要求隔离）

发现原控制台正在运行时，简短提示用户：
“检测到已有 Maker 控制台正在运行，本次自动使用独立开发实例，保留原控制台和画布。”
随即启用隔离模式，无需等待确认：

1. **构建产物与运行态分开**：
   ```bash
   maker_dev_root="$(mktemp -d "${TMPDIR:-/tmp}/maker-isolated-dev.XXXXXX")"
   maker_dev_home="$maker_dev_root/home"
   maker_dev_entry="$maker_dev_root/dist/maker.mjs"
   MAKER_BUNDLE_OUTFILE="$maker_dev_entry" node scripts/bundle-maker.js
   ```
2. **仅隔离运行态，显式复用本机只读登录态**：
   - 独立 `TAPTAP_MAKER_HOME` 仅用于隔离 `console/session.json`、端口、锁、任务和草稿，避免与原控制台互相抢占；默认不读取 `~/.taptap-maker` 凭证以保持严格隔离。
   - 隔离启动开发实例时传入 `TAPTAP_MAKER_REUSE_DEFAULT_AUTH=1`，由 Maker MCP 只读回退读取 `~/.taptap-maker/pat.json` 等凭证；**不要**整目录复制 `~/.taptap-maker`，也**不要**因为隔离而要求用户重新登录或手动填 PAT。
   - 仅当本机本身未登录或 PAT 确实过期失效时，再走官方 `taptap-maker login` / 控制台官方登录流程。
3. **启动独立控制台**：
   ```bash
   TAPTAP_MAKER_HOME="$maker_dev_home" TAPTAP_MAKER_REUSE_DEFAULT_AUTH=1 node "$maker_dev_entry" console open --no-open --json
   ```
   （需要操作画布时，绝不指向原控制台正在编辑的同一项目目录，使用用户指定的独立测试目录或副本。）

## 修改后重启与清理

1. 核对 `console status --json` 的 `entry` 与本次开发入口一致后，执行 `console stop --json`（隔离模式带上同一 `TAPTAP_MAKER_HOME`）。
2. 确认开发进程退出后，重新构建 `MAKER_BUNDLE_OUTFILE="$maker_dev_entry"` 并重新 `console open`。
3. 严禁停止原控制台、按进程名批量清理、删除原环境锁文件、将临时变量写入全局 Shell 配置，或把临时构建产物提交到仓库。
4. 临时验证结束后关闭自己创建的开发实例；用户要求保留验收时，交付实际 URL 与入口路径即可。
