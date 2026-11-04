# 本机账户库迁移审阅计划（已执行并验证）

执行状态：用户批准后已按本计划完成真实本机库 `0023–0026` 迁移，状态 `committed_verified`；详见 `local-account-migration-execution-20261104.json`。私有可验证备份与最小收据留存本机 `private-backups`，不得同步源码、上传 Library 或公开。首轮仅在空备份目录 ACL 模块加载阶段停止、无数据库连接或 SQL；修复经复审及 root 明确批准后第二次执行成功。管理员未创建、服务未启动、收费配置未修改。以下保留原审阅步骤及隔离演练依据；不得再次应用四份 SQL。

目标是默认 `npm dev` 静态映射的本机数据库：
`E:\B项目\english-reader-demo\.wrangler\state\v3\d1\miniflare-D1DatabaseObject\faaf2b0445ab934c3aac48ddf0cdfade8f9bac050be98993748742cdd2cb05fb.sqlite`。
此映射不证明线上服务或任何正在运行的进程使用此库。

映射依据：原目录 `.openai/hosting.json` 的 `d1` 绑定为 `DB`，执行 profile 为 `portable`，`vite.config.ts` 使用本机 placeholder D1 ID；所安装 Cloudflare Vite 插件默认持久化到项目 `.wrangler/state/v3`。按所安装 Miniflare 的 `miniflare-D1DatabaseObject` 命名算法与该 ID 计算出的文件名，严格对应上述 SQLite 文件。

隔离演练依据见 `local-account-migration-rehearsal-20261104.json`。真实数据库未通过 SQLite 打开，文件 stat/hash 与空 WAL 状态在演练前后保持一致。随机 TEMP 副本及自身 sidecar 已销毁，报告不保存用户行、密码、账本或数据库副本。

## 已确认的必要迁移

原账户表存在，原库没有任何 `billing_*` schema 对象。依序需要：

1. `0023_billing.sql`
2. `0024_billing_admin.sql`
3. `0025_billing_reconciliation.sql`
4. `0026_billing_recharge_fee.sql`

最终 0026 SHA256：`9F5D40E848A23E5364DCA9ED69B8585DBA77DBEAE3CF022446CBA4716762163B`。

已补齐结构指纹基线，详见演练 JSON 的 `schemaFingerprintEvidence`：

- 前置 schema SHA256：`c836e8b21183b7e2c4c9cf62d8c10f87b0401b74792ffbf039800ab208b53dce`
- 四份 SQL 后置 schema SHA256：`7143ec0782e02572c64fe47dfec23e192dbbea66c39d1cd716b2674d05436eb4`
- 算法 `sqlite-schema-exact-json-array-sha256-v1`：从 `sqlite_schema` 选择 `name NOT GLOB 'sqlite_*'` 的 `type,name,tbl_name,sql`，依这四列逐一 `COLLATE BINARY` 升序排序；每行表示为四元素数组，SQL NULL 保留为 JSON null，整体用无额外参数的 `JSON.stringify` 序列化。无空白/大小写/SQL 词法正规化，原样保留所有存储字符串；对无 BOM、无末尾换行的 UTF-8 JSON 字节计算 SHA256，输出小写十六进制。此为完整非内部 schema 指纹，不是管理员工具自身的局部正规化指纹。

指纹补证仍仅使用稳定只读文件复制的私有临时副本；原文件 stat/hash/空 WAL 不变，四份 SQL 哈希与已审版本一致；副本及其附属文件已删除。

副本演练四文件均成功；原有每张表的行数保全；前后 quick_check 与 foreign_key_check 通过；充值/预留快照结构及当前管理员只读预检通过。未创建管理员。

## 真正执行前的计划

1. 获取真实数据库写入/迁移授权；确认仍是上述本机目标及已审阅 SQL 哈希。
2. 停止使用该数据库的本机服务，确认写入静止。重新检查 WAL 状态、结构与文件身份。
3. 在限定的私有本机位置创建可验证、可恢复的数据库备份；保留足够恢复信息，不输出业务内容。
4. 本次不创建 `d1_migrations` 表，不补造 `0000–0022` 历史记录。执行门槛限定为按上述精确算法计算的原 schema 前置指纹与存档值一致、上述目标文件身份不变，以及演练证据中四份 SQL 的 SHA256 全部一致。若前置检查发现任何 `billing_*` 结构已存在，仅核验并停止，不重放 SQL、不自动修复部分结构。此次独立执行收据不代表历史迁移记录；今后仍禁止直接对整个 drizzle 目录盲目执行迁移。
5. 用明确限定四文件的本机迁移操作执行单一受控事务。在 `BEGIN IMMEDIATE` 前启用外键；取得事务后，在同一连接重验前置 schema 指纹及必要条件，再依序执行四份 SQL，并在同一事务内检查完整性、外键、原有各表行数保全及预期最终 schema；全部通过才 `COMMIT`。提交前任一步失败则回滚。不改写或推断旧迁移历史。
6. 提交后另开只读连接执行管理员预检；如失败，准确标记为“已提交后检查失败”并停止，不宣称已回滚。全部通过且事务已提交后，在目标数据库之外的私有本机位置写本次迁移收据，仅含本次四份 SQL 的 SHA256、已验证备份路径、迁移前后 schema 指纹与成功状态；不写用户行、密码或账本内容。提交结果不确定或收据写入失败时，报告实际状态并停止，禁止因缺失收据重复执行迁移。
7. 管理员创建仍是独立操作：必须采用工具本地交互终端的目标确认与隐藏密码输入；不复用聊天密码，不自动创建、不重置账号、不启用收费。

隔离演练当时未执行真实迁移；其后真实迁移已按顶部执行记录成功提交并验证。管理员初始化及真实服务登录仍未执行。上述验证不能证明网络、AI 提供商、原生编译或设备接入已可用。
