# 贡献指南

面向参与 TapTap Maker MCP（`taptap/maker-mcp`）开发的贡献者。

## 环境准备

| 依赖 | 版本 | 用途 |
| --- | --- | --- |
| Node.js | `>= 18.14.1` | 全部构建、测试与 CLI |
| npm | 随 Node 提供 | 依赖安装（使用 `package-lock.json` 锁定） |
| Python | `>= 3.9`（可选） | 资源 `.meta` 生成、示例资源无损压缩 |
| Git | 近期版本 | 项目克隆、提交与发布流程 |

```bash
git clone https://github.com/taptap/maker-mcp.git
cd maker-mcp
npm ci
npm run build
npm run maker:shared:build
npm test
```

## 仓库地图

| 想改什么 | 目录 |
| --- | --- |
| Maker CLI、MCP Server、制造工作台 | `src/maker/` |
| 创作画布（双端共享） | `packages/maker-canvas/`（本地宿主在 `src/maker/canvas/`） |
| 内置 UI 编辑器（双端共享） | `src/maker/uiEditor/web/`、`packages/maker-ui-editor/` |
| 通用基础层（严格单向被依赖） | `src/shared/` |
| Maker 内置 MCP Proxy | `src/mcp-proxy/` |
| 客户端插件（Codex / WorkBuddy / DSH） | `plugins/sources/`、`packages/dsh-maker/` |
| 内置 Skills | `skills/` |

## 分支与提交规范

- 不直接向 `main` 提交，所有变更通过 Pull Request 合并。
- 版本开发分支：`dev/<版本号>`（如 `dev/1.0.1`），始终从最新 `origin/main` 切出。
- 日常修复与功能分支：`fix/<topic>`、`feature/<topic>`、`docs/<topic>`、`chore/<topic>`。
- Commit 遵循 [Conventional Commits](https://www.conventionalcommits.org/)：
  - 允许 type：`feat`、`fix`、`docs`、`style`、`refactor`、`perf`、`test`、`build`、`ci`、`chore`、`revert`
  - type 与 scope 使用英文小写，subject 不以句号结尾，header 和 body 每行不超过 100 字符。
- 禁止使用 `WIP`、`temp` 作为正式提交消息；禁止使用破坏性清理命令覆盖他人修改。

## 本地验证与 PR 检查清单

提交 PR 前按改动范围执行对应检查：

```bash
npm run lint
npm run format:check
npm run build
npm test
npm run maker:shared:build   # 改动共享包或构建期 UI 脚本时必跑
```

PR 提交前自检：

- [ ] 改动范围聚焦，不夹带无关文件或格式化漂移
- [ ] `lint`、`format:check`、相关单测与构建通过
- [ ] 改动共享包导出时已运行 `npm run maker:api-surface:update` 并逐行确认快照 diff
- [ ] 改动 CLI / MCP / 插件时同步更新对应 Skill 与文档
- [ ] 未包含任何密钥、Token、`.env`、临时产物或未脱敏日志
