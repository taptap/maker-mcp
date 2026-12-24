# TapTap Maker MCP

TapTap Maker 的官方本地开发工具链（CLI & MCP Server）：一条命令把线上 Maker 游戏拉到本机，使用 AI Agent 改玩法、画 UI、出素材、跑本地预览，再推回 Maker 远端构建。

本仓库是 `@taptap/maker-mcp`、本地制造工作台、创作画布、内置 UI 编辑器、SVG 编辑器、多端 Agent 插件（Codex / WorkBuddy）以及双端共享包（`@taptap/maker-canvas`、`@taptap/maker-ui-editor`）的独立源码仓库。

## 核心能力

| 能力                  | 说明                                                                                |
| --------------------- | ----------------------------------------------------------------------------------- |
| 本地开发 CLI / MCP    | `npx -y @taptap/maker-mcp init` 完成登录、拉项目、装 dev kit、写 MCP 配置与基础验证 |
| 制造工作台（Console） | 项目列表、构建与预览、Runtime 日志、验证记录、画布与 UI 编辑器入口                  |
| 创作画布（Canvas）    | 图片 / 视频 / 序列帧 / 音频 / 3D 模型 / 模板库；生成、抽帧、拆图与导出              |
| 内置 UI 编辑器        | 直接编辑 `.ui.json`，支持参考图比对、NanoVG 校验与实时预览                          |
| SVG 编辑器            | SVG 画板、声明式控件、组合装配与 UrhoX WASM 预览                                    |
| 本地窗口预览          | 本地启动游戏窗口，跑通构建、运行、日志收集、截图与断言                              |
| 多 Agent 平台插件     | Codex / WorkBuddy 官方插件                                                          |
| Web 双端共享包        | `@taptap/maker-canvas`、`@taptap/maker-ui-editor`                                   |

## 快速开始

```bash
# 新用户首次配置（支持 Claude Code / Codex / Cursor / Trae / OpenCode / WorkBuddy / DSH）
npx -y @taptap/maker-mcp init

# 从旧包 @taptap/maker（0.0.x）平滑切换至 1.0+（保留本机登录态与项目绑定，免重登）
npx -y @taptap/maker-mcp upgrade
```

日常高频命令（CLI 命令保持 `taptap-maker`，也可使用别名 `taptap-maker-mcp`）：

```bash
taptap-maker console open --target-dir "<游戏项目绝对路径>" --json          # 打开制造工作台
taptap-maker console open --target-dir "<游戏项目绝对路径>" --page canvas   # 直达创作画布
taptap-maker console open --target-dir "<游戏项目绝对路径>" --page ui-editor # 直达内置 UI 编辑器
taptap-maker preview start --target-dir "<游戏项目绝对路径>" --json         # 启动本地窗口预览
taptap-maker doctor                                                         # 环境自检
taptap-maker upgrade                                                        # 升级到最新版
taptap-maker --help                                                         # 查看完整命令
```

## TapTap Maker 本地开发（CLI-first）

编辑器插件从 GitHub Releases 安装，包内附带 `INSTALL.md` 说明安装与升级步骤。旧用户安装插件前，先用插件目录里的 CLI 跑一次 `taptap-maker plugin inspect --client codex --json`，确认旧的独立 Maker MCP 注册状态。

- **二维码预览与测试白名单**：调用真机预览二维码生成前必须明确确认屏幕方向（`confirmed_screen_orientation`，仅接受 `landscape` 或 `portrait`）；只有明确开启白名单流程时才通过 `add_test_whitelist` 配置测试白名单。
- **非 MCP 故障上报（需用户授权）**：遇到疑似 Maker MCP / Proxy 基础设施故障时，优先原样保留当前客户端上下文，在用户明确同意后运行 `npx -y --package @taptap/maker-mcp@<exact-version> taptap-maker mcp report --ide <client> --target-dir <project> --context-stdin --consent --json` 提交脱敏 Issue；如 GitHub CLI / 网络不可用则返回 `manual_required` 并提供可复制报告，不阻塞原任务。

## 仓库结构

```text
src/
  maker/             Maker 核心：CLI、MCP server、控制台、画布宿主、UI / SVG 编辑器宿主
  shared/            通用基础层（日志、环境配置、OAuth、进程生命周期）
  mcp-proxy/         Maker 内置持久化 MCP proxy
packages/
  maker-canvas/      双端共享画布包（@taptap/maker-canvas）
  maker-ui-editor/   双端共享 UI 编辑器包（@taptap/maker-ui-editor）
plugins/             Codex / WorkBuddy 客户端插件源码与打包产物
skills/              Maker 内置工作流 Skills
resources/           示例与模板媒体资源（按需从 CDN / GitHub 拉取并校验）
config/              版本策略（maker-version-policy.json）与插件版本清单
scripts/             构建、打包、发布与验收脚本
docs/                开发、运维与排障文档
```

## 参与贡献

开发规范、分支策略、提交格式与本地检查清单见 [CONTRIBUTING.md](CONTRIBUTING.md)；Agent 协作规则见 [AGENTS.md](AGENTS.md)；安全漏洞反馈见 [SECURITY.md](SECURITY.md)。

## License

[MIT](LICENSE) © TapTap Team
