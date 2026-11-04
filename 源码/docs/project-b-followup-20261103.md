# 项目 B 后续交接（2026-11-03，第二轮）

本轮增加未知用量冻结的人工核对后端和管理员 UI。仅在工作副本实施、隔离测试库及模拟接口验证；没有运行真实用户数据库 migration，没有部署、调用真实 AI / 支付 API、修改用户书库或导入云余额。

## 人工证据流程

管理员在 `/admin` 查看已结束且标记 `usage_unknown:` 的 pending 冻结；运行中的正常预留不能处理。核对账号、请求、模型、冻结额、失败原因及原价格快照。

- 供应商证据确认确实未计费：填写证据或账单参考号与原因，明确确认后释放冻结。
- 证据确认已计费：填写真实 cache-hit / cache-miss / output tokens、response ID、实际模型，先按原价格快照预览服务器计算金额，再明确确认结算。
- 无可靠证据、模型不符、超出原 token 上限或冻结额时保留 pending。不得以估算 tokens、超时、客户端本地统计或二维码代替账单事实。

操作记录和审计不可变，数据库事务/触发器协调余额、冻结、账本和状态；相同操作的重试复用幂等键，改动负载需新操作，冲突不能重复扣费或重复释放。晚到供应商结果与并发管理员操作仍须遵守终态。没有自动供应商账单对账。本轮之前“无人工释放端点/UI”的说明已由本流程替代。

## 二维码现状与最少接入步骤

官方 Library 图片下载流程仍被 Windows `os.setxattr` 不支持阻断，当前环境也无 WSL。本轮未下载、未查看、未接入该原图，不应将模拟 UI 图视为真实收款配置。

用户需从 Library 下载原收款图，核验收款目标后保存为 `public/payment-qr.jpg`。实际服务器配置名称是 `BILLING_RECHARGE_QR_URL`（不是 `BILLING_QR_URL`）；将其设为 `/payment-qr.jpg`，并按需设置 `BILLING_RECHARGE_INSTRUCTIONS`。正式发布前确认页面能显示正确图片。二维码只提供收款指引，充值申请仍只是 pending，管理员必须独立核实真实收款再批准。

## 最小部署前步骤（尚未执行）

1. 备份原数据库，确认可恢复；先暂停 AI 请求和管理员写入。
2. 在原库的本地副本依次验证 0023、0024、0025，检查实际迁移历史，只应用尚未应用的迁移，不能盲目重复执行。核对现有账户、余额、冻结、账本及审计；运行回归后再由运营者安排生产迁移。本轮只在隔离测试数据库验证。
3. 已有明确管理员角色时无需重复 bootstrap；否则在安全受控流程中用全新密码创建管理员。离线脚本仅接受显式本地 SQLite 文件，不自动选择或连接生产。
4. 核实实际供应商价格、单位、token 上限及版本后配置 `BILLING_PRICES_JSON`，不使用虚构或测试价格。确认 QR、收款目标和人工核对职责；`BILLING_ENABLED` 只在准备完成后设为精确字符串 `true`。
5. 恢复写入前进行本地与受控上线检查。`.dev.vars`、`.openai/hosting.json` 是本轮测试配置/绑定，不得直接同步生产。native 仍仅接口，无原生安装包。

0025 仅新增 reconciliation operation 表及相关审计/状态触发器；复用 0023/0024 的钱包、账本结算机制。必须与匹配版本代码一起验证，不等同于生产迁移已完成。

## 验证记录

最终稳定源代码的实际执行结果如下。浏览器脚本仅连接本地 `127.0.0.1:5175`，并模拟 API；不证明真实付款或供应商账单正确。

最终源码稳定后本 worker 实际执行，全部通过：

- `npm run typecheck`。
- `npm run test:billing` 五脚本：core（含 SQLite / secure bootstrap）；API（含 0025 unknown筛选、角色/CSRF、快照预览、原子释放/结算、并发/晚到供应商/幂等冲突、用量/金额上限）；provider计费生命周期；离线/恢复BYOK双缓存与开关兼容；SSE读取器生命周期（取消完成后解锁再settle/unknown、DONE/EOF、坏JSON/usage、缺usage、消费端取消、真实errored ReadableStream的read/cancel双拒绝仍解锁且unknown恰一次）。
- `npm run build` 五阶段本地生产构建成功，仅有 vinext 静态路由分类能力提示。审查新增 cleanup-reject 修正后已重新完整执行上述三项，最终产物包含该修正。
- 递归检查最终 `dist` 未发现 `.dev.vars*` 或 `.env*`；`app-build.json` 与 `offline-assets.json` 已生成。

UI worker 报告实际运行 `test-billing-reconciliation-ui.mjs` 与类型检查通过：证据/确认门槛、失败保留冻结及稳定重试键、预览结算刷新、provider并发终结后旧表单消失、未勾选直接dispatch submit零POST。主线程已查看截图布局；证据 `tmp/wallet-ui/reconciliation-preview.png`。本 worker 没有在服务器停止后重复浏览器测试。

本轮没有把这些本地测试当作真实支付或真实账单验证。QR依然未下载、查看或接入，0025未应用运行中的用户数据库，生产迁移和部署均未执行。

最终本地构建标识：730a3ddb5f5f5b64，版本0.1.0。
