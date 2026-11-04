> 后续状态：本文件记录第一轮；第二轮已增加人工证据核对与审计释放/结算流程，当前状态见 [后续交接](project-b-followup-20261103.md)。无自动供应商账单对账。

# 项目 B 本轮交接（2026-11-03）

本轮只在工作副本 project-b 实施与本地验证。未部署、未调用真实 AI / 支付 API、未迁移用户现有书库、未将本地资料导入云余额。`.dev.vars` 为本轮本地测试配置，`.openai/hosting.json` 中的 DB / BUCKET 也是测试绑定；不得直接同步到生产。

## 功能与上线前配置

- 本地备份只携带可迁移的阅读资料，排除认证、API 连接、钱包、账本与管理员角色；恢复时也执行安全策略。
- 钱包与管理员接口使用 Better Auth 身份，管理员权限按用户 ID 查库。充值申请只产生 pending，必须由管理员独立核验真实收款后审批；本轮没有真实支付。
- 收款二维码因本机 Windows xattr 下载失败仍未配置。`BILLING_RECHARGE_QR_URL` 为空时 UI 禁止提交充值。运营者须核验收款目标后自行配置二维码和说明。
- 管理员需通过离线 bootstrap 创建全新账号及新密码；用户名本身不授予权限，已有同名账号会拒绝。见 [计费运维](billing-administration.md)。
- migrations 0023 / 0024 尚未应用生产。`BILLING_ENABLED` 默认关闭，启用前必须配置并审核实际价格与 token 上限，不能把测试价格当生产价格。
- 更新默认未配置来源，不会自动检查或自动安装。Web 更新有显式确认及敏感操作保护；native 仅保留接口，尚未包装 app 或提供原生安装器。见 [更新说明](app-update.md)。

## 本地验证入口

`npm run typecheck`、`npm run build` 分别检查类型和本地生产构建；build 不代表部署。

`npm run test:project-b` 运行计费 core / API / provider / provider compatibility、备份 volumes / archive / policy / security、更新 manifest 回归。备份项需要本地测试服务器，并在执行前设置 `TRANSIGHT_TEST_ORIGIN=http://127.0.0.1:5175`（PowerShell：`$env:TRANSIGHT_TEST_ORIGIN='http://127.0.0.1:5175'`）。Node 需满足 package engines；SQLite 测试使用 Node 内置 `node:sqlite`，无需 Python。

`npm run test:wallet-ui` 和 `npm run test:app-update-browser` 连接本地 `http://127.0.0.1:5175`，模拟接口验证 UI。它们依赖当前环境已有的 Playwright / Edge，未声明为可移植的 CI 浏览器环境。

补充 SQL 约束验证：Windows 可运行 `python scripts/test-billing-sql.py`（需要已安装 Python）；这不是 npm 聚合测试的依赖。

实际执行结果与遗留项见本文件后续“验证结果”；未执行的检查不视为通过。

## 验证结果

本 worker 实际执行：

- `npm run typecheck`：通过。
- `npm run test:billing` 的 core / API / provider 三项：通过；补入聚合命令的 `node scripts/test-provider-compat.mjs` 另行执行通过，覆盖离线缓存 fetch=0、预处理锁释放、计费启用时 search/embedding 阻止及关闭时兼容。
- `TRANSIGHT_TEST_ORIGIN=http://127.0.0.1:5175` 下 `npm run test:local-backup` 四项：通过（13 分卷、7 项恢复；ZIP / 文件夹往返及回滚；命名空间策略；v1/v2/v3 共 6 项敏感资料拒绝和 6 项会话往返）。
- `npm run test:app-update`：通过。
- `python scripts/test-billing-sql.py`：通过（原子预留、超支拒绝、结算幂等、账本不可变）。
- 第一次 `npm run test:project-b` 在计费通过后，备份默认连接 5173 而连接拒绝；设置上述环境变量后备份四项通过。没有将这次中断的聚合命令报告为整体通过。

钱包与更新浏览器测试由各自实现 worker 在 5175 模拟 API 下执行通过；本 worker 未重复运行。构建结果另记下方。以上都不构成真实支付、远程 D1 migration、原生包或生产部署验收。

初次 `npm run build` 已通过（vinext 五阶段成功；存在插件耗时和静态路由分类提示）。后续审查修正完成后还需最终构建确认。

未知 usage 的请求保留冻结以待核实，不能自行推断扣费或释放。本轮当时没有实现自动账单对账和审计释放 UI（第二轮已补人工审计流程），因此该路径仍需运营者的安全对账流程，本轮不是生产上线验收。

请求幂等目前限定于同一 attempt 的预留与结算；客户端重发可能创建新的调用及费用，不代表跨重发的业务幂等。未知用量原因与更新时间已记录，但无自动对账；第二轮已补人工审计释放入口。

最终源代码稳定后再次执行 `npm run typecheck`、`npm run test:billing`（含四项）与 `npm run build`，全部通过。最终构建五阶段完成；仅有 vinext 部分路由静态分类能力提示。第二次缓存命中已覆盖恢复 BYOK 身份情形，测试确认 fetch=0。
