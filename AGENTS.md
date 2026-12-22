# AGENTS.md

本文件是 `taptap/maker-mcp` 的仓库级开发入口，供 Codex、Claude Code、Copilot 等 Agent 使用。
它只记录稳定、跨模块、需要在开始工作前知道的约束；实现细节、完整 API 清单、一次性验收记录和排障过程应维护在对应模块文档中，不要持续追加到本文件。

## 仓库定位与模块边界

本仓库专注 TapTap Maker 本地开发工具链（`@taptap/maker-mcp`）：CLI / MCP Server、本地制造工作台、创作画布、内置 UI / SVG 编辑器、本地窗口预览、多端 Agent 插件（Codex / WorkBuddy）以及双端共享包（`@taptap/maker-canvas`、`@taptap/maker-ui-editor`）。

- `src/maker/`：Maker CLI、MCP Server、控制台、画布宿主、UI / SVG 编辑器宿主与本地预览。
- `src/shared/`：通用基础层（日志、环境配置、OAuth、进程生命周期）。
- `src/mcp-proxy/`：Maker 内置持久化 MCP Proxy 与连接生命周期（不把 Maker 业务策略写死在通用 Proxy 默认行为里）。
- `packages/`：`maker-canvas`、`maker-ui-editor`。
- `plugins/`：`plugins/sources/` 为插件源码，其余为生成的客户端插件产物。
- `skills/`、`scripts/`、`docs/`：Agent 任务路由、构建发布脚本与专题文档。

依赖方向严格单向：

- `src/maker/` 与 `src/mcp-proxy/` 可依赖 `src/shared/`；`src/shared/` 不得反向 import `src/maker/`。
- `packages/maker-canvas/` 与 `packages/maker-ui-editor/` 是双端共享包，不得反向 import `src/maker/`。
- 新增 MCP tool / resource 沿用模块注册机制，不在入口文件重复编排业务逻辑。

## 不可违反的行为约束

### 安全、凭证与数据隔离

- 不把 PAT、MAC token、Bearer token、client secret、API key 或完整认证响应写入源码、提交、普通日志、URL、命令参数或用户可见错误。
- 不为了排障打印完整环境变量；输出前脱敏凭证和 URL 中的认证信息。
- 本地项目操作必须绑定已校验的项目 realpath；不猜测 workspace，不跨项目混用缓存、会话、任务与凭证。
- 受控文件写入应使用路径校验、原子写入、revision / 锁和权限策略；不绕过受控路由直接改写打开中的画布、项目绑定或用户草稿。
- 控制台只监听本机 loopback。loopback 地址只用于本机，页面和 CLI 请求不携带 Bearer。不删除或覆盖未知进程与用户文件。

### 用户确认、付费操作与不确定结果

- 用户未明确指定应用、项目、方向或模板等目标时，展示候选并等待确认，不因只有一个候选就自动选择。
- 生成、上传、发布、远端构建、二维码、素材处理等可能扣费或产生不可逆副作用的操作必须遵循确认门，不得主动扩展用户请求。
- 远端请求中断、超时或返回 `unknown` 时，不得直接判定失败或盲目重放；应先查询原任务、产物、状态或用量，再由用户决定是否重试。
- 保留上游业务错误和结构化诊断，不用笼统文案覆盖真实错误。

### Agent 行为

- 先读取当前状态和上下文，再执行写操作；状态查询默认只读。
- 优先复用已有 CLI、MCP tool、Store 与网络客户端，不另起第二套工作流或重试器。
- 工具描述使用英文，清楚写明前置条件、确认要求、失败恢复路径与副作用；用户可见回复默认使用简体中文（代码、命令、API 与协议字段保留原文）。

## 开发与持久化约定

- 新代码使用 TypeScript，遵循仓库 ESLint、Prettier 与 Conventional Commits 配置。
- 异步流程优先使用 `async/await`，正确传播取消、超时、未知结果与原始错误。
- 画布及控制台所有从 CDN 加载图片/视频的入口必须有明确的 loading 状态，并在失败或超时时结束 loading 且提供可操作的恢复入口。
- 持久化模型、引用关系、任务状态和缓存只保留一个权威来源；停止本地等待不等同于取消远端任务。

## Git 与提交规范

- 不直接向 `main` 提交。版本开发使用 `dev/<版本号>`（如 `dev/1.0.1`），先 `git fetch` 从最新 `origin/main` 创建，版本发版合并后不复用旧分支。
- 非版本开发任务需要新分支时默认使用 `fix/`，确认需要 minor 版本升级的新功能使用 `feature/`；过渡期同步分支使用 `sync/`。
- Commit 严格遵循 Conventional Commits：`feat`、`fix`、`refactor`、`perf`、`docs`、`chore`、`test`、`ci`、`build`、`style`；type/scope 小写英文，subject 不以句号结尾，每行不超过 100 字符。
- 禁止使用 `WIP`、`temp`、`test` 或 `Initial plan` 作为提交消息；禁止使用 `git reset --hard`、`git checkout -- .` 等破坏性清理命令。

## 共享包构建与快照

- `npm run maker:shared:build` 按序构建 `packages/maker-canvas` 与 `packages/maker-ui-editor`，并执行冒烟与 `api-surface.*.txt` 只读快照比对。
- 有意变更公开 API 时运行 `npm run maker:api-surface:update` 并逐行确认 diff；不要提交 `packages/*/dist/` 构建产物。

## 验证与交付

- 小修默认跑相关静态检查与最小定向测试；文档修改只检查内容、链接与差异。
- 完成前运行 `git diff --check`，确认未夹带无关修改、凭证、临时图片或调查记录，并在交付中如实说明已运行的检查与未验证边界。
