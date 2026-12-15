# peanut-admin-core-web

**层级定位（Web Core 前端基座层）**：本仓仅提供框架无关客户端、通用基础 UI、Vue/Nuxt/UniApp 适配与测试工具；通用宿主壳归 `peanut-admin-code`，共用业务页面/状态与 Module SDK 归 `peanut-module-code`，应用专属页面/状态归各自业务应用。仅本仓真实变化时发版。

## 维护与交付边界

- 维护者任务按需直接查阅私有 `peanut-admin-project/AGENTS.md` 及 `project-rules/README.md` 对应规则文档；变更只验证受影响的 Web Core 构建与测试。
- 日常单任务串行直接在主目录 `dev` 完成，多端或同仓多任务并行写代码默认使用独立 worktree 隔离；正常提交并推送 `dev`，不向公开仓写入私有规则、凭据或客户数据。`main`、公开发行、部署与许可证变更须相应授权。
- 实例管理员凭据归已安装应用自身所有；Web Core 仅支持正常认证表单，不打包或读取实例凭据文件。
