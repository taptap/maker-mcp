# Security Policy

## 漏洞上报

如果你在 TapTap Maker MCP 中发现了安全漏洞，**请勿通过公开 GitHub Issue 披露细节**。

请通过以下任一方式私下联系我们：

1. 使用 GitHub 仓库的 **Security → Advisories → Report a vulnerability**（Private Vulnerability Reporting）。
2. 内部同学可直接联系 TapTap Maker 团队维护者。

上报时请尽量附带：复现步骤、影响版本（`taptap-maker --version`）、操作系统与脱敏后的最小日志。

## 仓库安全底线

- 严禁在源码、提交记录、PR 描述、Issue 或普通日志中包含 PAT、MAC token、Bearer token、client secret、API key 或完整认证响应。
- 制造工作台与本地预览服务仅监听本机 loopback（`127.0.0.1`），不得对外网接口暴露未鉴权写操作。
- 公开提交前确保本地 `.env`、临时缓存、未脱敏截图与抓包文件均未被纳入 Git 跟踪。
