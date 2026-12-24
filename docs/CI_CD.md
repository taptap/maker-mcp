# CI/CD 和发布

本仓库（`taptap/maker-mcp`）使用 GitHub Actions 完成 PR 质量门禁、`@taptap/maker-mcp` npm 发版、客户端插件打包以及双端共享包 Release 发布。

> 日常发版快速操作见 [MAKER_RELEASE_GUIDE.md](MAKER_RELEASE_GUIDE.md)。

## 1. 工作流总览

| 工作流                                               | 触发方式                                                                      | 用途                                                                                              |
| ---------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `.github/workflows/pr.yml`                           | `pull_request`（目标 `main` / `develop` / `beta` / `alpha` / `next` / `1.x`） | Lint、格式检查、构建、共享包构建与快照校验、Jest、画布 Web 基础回归、Commitlint、禁止 CI 跳过检查 |
| `.github/workflows/codeql.yml`                       | `push`（`main`）/ `PR`（`main` / `develop`）/ 周一 02:40 UTC                  | JavaScript / TypeScript 静态安全分析                                                              |
| `.github/workflows/auto-assign.yml`                  | 同仓 `pull_request`（`opened` 到 `main`）                                     | 自动指派 PR 负责人                                                                                |
| `.github/workflows/publish-maker.yml`                | `workflow_dispatch`                                                           | 发布 `@taptap/maker-mcp` 到 npm（OIDC Trusted Publishing）与 GitHub Release                       |
| `.github/workflows/prepare-maker-plugin-release.yml` | `workflow_dispatch`                                                           | 准备 Codex / WorkBuddy 客户端插件版本 PR                                                          |
| `.github/workflows/publish-maker-plugin.yml`         | `workflow_dispatch`                                                           | 打包并发布 Codex / WorkBuddy 客户端插件 GitHub Release                                            |
| `.github/workflows/publish-maker-shared.yml`         | `workflow_dispatch`                                                           | 打包并发布 `@taptap/maker-canvas` / `@taptap/maker-ui-editor` Release 附件                        |

## 2. 分支与提交规范

- `main` 为唯一主干，受组织级 `trunk-guard` 保护，所有变更必须通过 PR 合入。
- Maker 版本开发分支使用 `dev/<版本号>`（如 `dev/1.0.1`），从最新 `origin/main` 创建；普通修复使用 `fix/*`，新功能使用 `feature/*`。
- 提交遵循 Conventional Commits（`.commitlintrc.cjs` 校验）：`feat`、`fix`、`refactor`、`perf`、`docs`、`chore`、`test`、`ci`、`build`、`style`，禁止在正常 PR commit 中使用 `[skip ci]` 等跳过指令。

## 3. `@taptap/maker-mcp` npm 发布（`publish-maker.yml`）

**触发方式**：在 GitHub Actions 手动运行 **Publish Maker Package**，选择分支和 `tag`（`beta` 默认 / `latest`）。

**核心规则**：

- **发布认证**：使用 GitHub Actions OIDC Trusted Publishing（`id-token: write` + `npm_publish` Environment + `--provenance`）。
- **分支与提醒**：可从选定分支手动触发；当发布提交含尚未合入 `main` 的改动时，会在运行结束后提示将对应改动合入 `main`。
- **版本解析**（`scripts/resolve-maker-version.js`，固定 `auto-last-number`）：
  - `tag=latest`：递增当前稳定 patch（如 `1.0.0` → `1.0.1`）。
  - `tag=beta`：基于当前主次版本最高稳定版自动递增预发布号（如 `1.0.0` → `1.0.1-beta.1` → `1.0.1-beta.2`）。
- **打包与校验**：依次执行 `npm run lint`、`npm run maker:canvas:check`、Jest、`maker-demo-resources.mjs check --release`、`npm run build`、`node scripts/prepare-maker-package.js --version <version>`，并在 `npm publish` 前二次确认 npm 上目标版本尚未存在。
- **产物与回写**：发布 npm 包、创建 `maker-v<version>` GitHub Release，并通过 `RELEASE_APP_ID` / `RELEASE_APP_PRIVATE_KEY` 由 `taptap-cps-bot` 自动提交 `config/maker-version-policy.json` 更新 PR。

用户安装示例：

```bash
# 正式版
npx -y "@taptap/maker-mcp" init

# Beta 版
npx -y "@taptap/maker-mcp@beta" init
```

## 4. 客户端插件发布（Codex / WorkBuddy）

版本号由 `config/maker-plugin-version.json` 独立管理，不跟随 `@taptap/maker-mcp` npm 版本，也不会触发 npm 发布：

1. 从 `main` 手动运行 **Prepare Maker Plugin Release**（`prepare-maker-plugin-release.yml`），生成版本与产物更新 PR。
2. PR 合入 `main` 后，手动运行 **Publish Maker Plugin**（`publish-maker-plugin.yml`），校验生成产物与仓库一致后打包并发布 `maker-plugin-v<version>` GitHub Release（含 Codex ZIP、WorkBuddy ZIP 与 `SHA256SUMS`）。
3. 从 `develop` 手动运行 **Publish Maker Plugin** 可发布 `-dev.<run_number>` 测试版，不占用稳定版本号。

## 5. 双端共享包发布与 Tag 体系（`publish-maker-shared.yml`）

`@taptap/maker-canvas` 与 `@taptap/maker-ui-editor` 保持 `private: true`，不发布公网 npm，通过 GitHub Release 附件（`.tgz`）按版本号分发。

仓库全部 Release Tag 前缀互不冲突，各自由对应工作流创建：

| Tag                          | 对象                             | 创建方                     |
| ---------------------------- | -------------------------------- | -------------------------- |
| `maker-v<version>`           | `@taptap/maker-mcp` npm 包       | `publish-maker.yml`        |
| `maker-plugin-v<version>`    | Codex / WorkBuddy 客户端插件 ZIP | `publish-maker-plugin.yml` |
| `maker-canvas-v<version>`    | `@taptap/maker-canvas` tgz       | `publish-maker-shared.yml` |
| `maker-ui-editor-v<version>` | `@taptap/maker-ui-editor` tgz    | `publish-maker-shared.yml` |

共享包发版步骤：

1. 在 PR 中升级 `packages/<包名>/package.json` 的 `version`，并在同目录 `CHANGELOG.md` 新增对应 `## <version>` 段；公开导出有变化时运行 `npm run maker:api-surface:update` 并提交快照。
2. PR 合入 `main` 后，手动运行 **Publish Maker Shared Package**，选择 `maker-canvas` 或 `maker-ui-editor`（版本号直接读取自 `package.json`）。
3. workflow 只允许从 `main` 运行，且拒绝覆盖已存在的同名 tag / Release；若上次上传中断留下同名草稿，预检会报错并提示核对 SHA 与摘要后处理。
4. 依次执行 `npm ci`、`npm run maker:shared:build`、`npx jest src/__tests__/makerSharedPackages.test.ts --runInBand`，在包目录 `npm pack`，通过 `gh release create <tag> --target <SHA> --latest=false` 上传 `.tgz`（如 `taptap-maker-canvas-0.6.0.tgz`），不抢占仓库级 Latest Release。

## 6. Secrets 与权限

- **GitHub Actions Secrets**（用于自动创建策略/插件版本 PR）：
  - `RELEASE_APP_ID`：`taptap-cps-bot` GitHub App ID
  - `RELEASE_APP_PRIVATE_KEY`：`taptap-cps-bot` 私钥
- **npm 发布**：使用 `npm_publish` Environment 的 OIDC Trusted Publishing，无静态 token。
- **Release PR 门禁**：自动创建的策略/插件 PR 须通过组织级 `trunk-guard` 与必要 CI 检查后合入 `main`。

## 相关文档

- [CONTRIBUTING.md](../CONTRIBUTING.md) - 贡献指南
- [MAKER_RELEASE_GUIDE.md](MAKER_RELEASE_GUIDE.md) - Maker 日常发版操作指南
- [Conventional Commits 规范](https://www.conventionalcommits.org/)
- [Semantic Versioning 规范](https://semver.org/)

---

**需要帮助？** 提交 Issue：https://github.com/taptap/maker-mcp/issues
