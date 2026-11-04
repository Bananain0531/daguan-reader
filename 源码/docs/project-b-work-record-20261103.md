# B 项目可见工作记录与核实（2026-11-03）

## 记录范围

本记录整理独立任务 01a1a103-15ce-701e-abf1-7ea36c7830f7 的可见交接材料、两轮同步清单和当前代码文件。任务来源称 Astra 规划、Sol 实现；本次没有取得或迁移该独立任务的完整原始对话，不把记录整理表述为历史对话迁入。

核实目标：E:\B项目\english-reader-demo。
已交付工作副本：C:\Users\aige\Documents\Codex\2026-11-03\task\project-b。

## 已有开发与交接

1. 本地资料备份/恢复：分卷、ZIP/文件夹归档、恢复回滚与命名空间策略；认证、API 连接、钱包、账本及管理员角色不作为可迁移阅读资料。
2. 钱包与 DeepSeek/供应商计费：服务端身份、价格快照、最坏用量预留、实际 usage 结算；无可靠 usage 时保留冻结，离线缓存与 BYOK 兼容。
3. 人工充值审核与管理员后台：充值申请仅 pending，管理员独立核实真实收款后处理；角色按用户 ID 查库，操作具有事务、幂等及不可变审计约束。
4. 第二轮补充：仅针对已结束且 usage_unknown 的冻结提供人工证据核对；确认未收费后释放，或依据真实供应商 tokens/response ID/模型按原价格快照预览并结算。没有自动供应商账单对账。
5. 版本更新：设置页入口、清单校验、显式检查/确认及敏感操作保护；未配置来源不自动检查/安装。native 仅接口，没有原生安装包。
6. 0023/0024/0025 为相应计费、管理员和人工核对迁移文件；文件存在不等于用户数据库已应用。

第一轮记录：docs/project-b-handoff-20261103.md。
第二轮当前状态：docs/project-b-followup-20261103.md；它替代第一轮“尚无人工核对 UI”的旧说明。
运维细节：docs/billing.md、docs/billing-administration.md、docs/app-update.md。

## 本次实际核实与变更

读取上述交接文档及项目目录、Git 状态。未发现所检查的 E 盘根目录、B项目、项目根目录、docs、scripts 层级有 AGENTS.md。Git 工作区已有大量修改和未跟踪文件，本次未清理、提交或覆盖它们。

读取原任务 project-b-sync-manifest.json 与 project-b-sync-manifest-round2.json，第二轮条目覆盖同路径第一轮期望值，合并 66 个唯一路径。逐文件 SHA256 核实：66/66 匹配，0 缺失，0 不同。机器可读证据：当前任务目录 delivery-manifest-verification.json。本结论覆盖这 66 个交付路径，不代表整个项目目录、所有依赖或运行环境与工作副本完全相同。

两份目标原先均不存在，已用 File.Copy(overwrite=false) 安全复制并复核 SHA256，没有覆盖已有文件：

- docs/billing-migration-verification-20261103.md：4E4401CCE02A590E226AD1A3DD1090850D5D3B20BA44A07C5336FB13842FB759
- scripts/test-billing-migration-recovery.mjs：CA0C3B7E840BA06FF338D3F1C842DF164D9FAD4D57BFFA4489F7BB519E596DC7

脚本原样保留：只接受无参数运行，硬校验原工作副本路径 project-b，拒绝 tmp junction/symlink，只在独立临时目录创建合成 SQLite。本次复制到 E 盘后不能直接在那里运行；本次没有移除路径保护、没有运行该脚本、没有复制其合成数据库。

## 已有测试证据与边界

以下为已读取交接文档记录的此前结果，本次未重新运行类型检查、构建或浏览器/计费测试：

- 第一轮：typecheck、计费 core/API/provider/compat、备份四组、更新 manifest、SQL 约束检查通过；钱包及更新浏览器由实现 worker 使用模拟 API 验证。首次聚合测试曾因默认端口连接失败中断，后设置 5175 运行备份通过，不能把中断的聚合测试称为整体通过。
- 第二轮：最终 typecheck、五脚本 test:billing 与五阶段 build 通过，包含 SSE cleanup-reject 修正；最终 dist 检查未发现 .dev.vars/.env，生成 app-build/offline-assets 清单。浏览器人工核对 UI 为 worker 报告通过，交接作者查看截图且未在服务器停止后重复运行。记录构建标识 730a3ddb5f5f5b64，版本 0.1.0；本次未把 E 盘当前构建产物重新认证为该版本。
- 本次读取原隔离目录 tmp/billing-migration-recovery-CRvIwm/report.json：status=PASS，Node v24.18.0/SQLite 3.53.1、WAL、backup 99页；基线与恢复逻辑 SHA256 同为 cd8bfe79c443ecec6eb294879fb9d8455172b4ddf9c8a77d6f90847efe04b55d。报告记载 0023–0025 保留旧表/字段、6次故障回滚、完整性/外键、合成计费并存及新路径恢复通过。
- 隔离验证只证明合成服务端 SQLite 表的数据保全，不覆盖真实账户、真实用户数据、浏览器 IndexedDB/OPFS 或 R2 外部文件，也不是远程 D1 migration runner 验证或生产迁移许可。报告中的 API/云平台政策引用是原报告内容，本次未联网重新核验。

## 剩余事项

1. 真实收款二维码仍待核验和配置。此前 Library 下载受 Windows os.setxattr 阻断；没有下载、查看或接入原图。运营者核实收款目标后配置 BILLING_RECHARGE_QR_URL 及说明，不能把二维码或客户端声明当作到账证据。
2. 正式价格、单位、版本与 token 上限需核对实际供应商信息并审核 BILLING_PRICES_JSON；本次没有检查/展示 .dev.vars 或密钥，未启用真实计费。BILLING_ENABLED 只有精确 true 才启用，不能把测试价格用于生产。
3. 管理员安全配置/角色与新密码需在受控流程核实。离线 bootstrap 仅用于明确选择的本地 SQLite、新账号及安全交互；本次未运行，用户名本身不授予权限。
4. 真实数据库需先制定并验证可恢复备份、核对实际迁移历史，再在经授权的副本验证缺失的 0023–0025；D1、FTS 与 R2/浏览器资料需各自恢复策略。本次未连接、迁移或恢复用户数据库。
5. 上线前仍需实际环境验收、收款职责、未知用量人工核对流程；分页尚未实现（现有读取数量受限），自动供应商账单对账仍未实现。
6. 更新来源/允许域、真实发布清单与兼容性待运营配置；native 打包/安装器待后续工作。

本任务只做读取、哈希核对和文档/脚本归档：没有部署、启动服务、真实收费、真实 AI/支付调用、管理员创建或数据库迁移。没有待处理的文件冲突。