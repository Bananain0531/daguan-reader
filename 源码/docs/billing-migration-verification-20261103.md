# 计费迁移与备份恢复验证（2026-11-03）

## 结论及范围

在全新隔离的持久化合成 SQLite 数据库上，0023、0024、0025 逐步迁移、旧数据逐字段保留、六次故障事务回滚、在线 WAL backup、关闭连接后恢复到新路径全部通过。没有打开、复制或写入 E 原项目运行数据库、工作副本的现有 Wrangler 运行数据库或任何远程 D1。没有生产迁移、部署或真实用户资料验证；这些结果不构成生产迁移批准。

验证仅覆盖服务器 SQLite/D1 对应的表数据，不覆盖浏览器 IndexedDB、OPFS、R2 和其他外置原文件。因此这里的数据库备份不是“用户全部书籍资料”的完整备份。

## 从源码确认的数据库类型

- `db/index.ts` 从 `cloudflare:workers` 获取 `env.DB`，调用 `drizzle-orm/d1` 的 `drizzle(env.DB, {schema})`：应用后端使用 Cloudflare D1 binding。
- `drizzle.config.ts` 明确 `dialect: "sqlite"`、schema 为 `db/schema.ts`，迁移目录为 `drizzle`。
- `.openai/hosting.json` 绑定名是 D1 `DB` 和 R2 `BUCKET`。`vite.config.ts` 配置 Cloudflare Vite 本地 D1 binding（placeholder database ID）；package `start` 使用 Wrangler `--local --persist-to .wrangler/state`。
- Better Auth 的账户、凭据、会话、验证等表出现在 0006/0007 及 `db/schema.ts`。本轮不查询真实目标身份、部署状态或运行库内容；源码架构确认不等同于探测过线上数据库。

## 可复用脚本与路径保护

执行 `node scripts/test-billing-migration-recovery.mjs`。当前环境 Node v24.18.0，SQLite 3.53.1，`node:sqlite.backup` 实际可用。此脚本需要支持该 API 的 Node（backup 自 v22.16.0/v23.8.0 提供，较 package 最低 Node 版本更高）；无第三方依赖、不自动下载工具。[Node SQLite backup API](https://nodejs.org/api/sqlite.html#sqlitebackupsourceDb-path-options)

脚本不接受参数，不接受任意 source/target DB；硬校验真实项目根为本次授权 project-b，拒绝 tmp symlink/junction，创建唯一 `tmp/billing-migration-recovery-*` 目录。所有数据库打开、backup 目的地和产物写入都经隔离根校验；没有网络调用、Wrangler 调用、ATTACH 或裸文件数据库复制。

本次最终运行目录：

`C:\Users\aige\Documents\Codex\2026-11-03\task\project-b\tmp\billing-migration-recovery-CRvIwm`

文件均保留在上述目录：`baseline.sqlite`、`pre-billing-backup.sqlite`、`migrated.sqlite`、`restored-baseline.sqlite`；`baseline-snapshot.json`、`0023/0024/0025-snapshot.json`、`coexistence-snapshot.json`、`restored-snapshot.json`；`report.json` 和完整检查输出 `stdout.jsonl`。早期成功演练目录 `billing-migration-recovery-1JEWYk` 也保留；最终报告以 CRvIwm 为准。

## 合成资料及精确快照

先应用目录内所有编号 <=0022 的现有 SQL（共22文件；目录没有0013，不虚构补建），再为32张应用表各写两条合成记录，覆盖两位 owner。包括：

- auth users/accounts/sessions/verifications/rate_limits/legacy_claims；密码、session token、encrypted key 都是明确合成哨兵，不是实际凭据，也不声称验证了登录能力。
- library_books 原书条目、进度和 deleted；reading_text_objects/parts 的 Unicode 正文、换行、emoji、NUL；favorites、word_reviews、notes 的 JSON 定位；settings/cutoffs/summary、AI cache/jobs/chunks/index/public works、profiles/connections、阅读偏好。
- Chinese books/preferences；research papers/annotations 的 revision、deleted、reset 等值；research PDF files/uploads/chunks 的 generation、hash、字节与 base64。

原 schema 的 PDF 数据列是 `data_base64 TEXT`，不是 BLOB；脚本验证解码字节完全相同，SHA256 为 `8ca9cfdc858803df6ea2d65eb19301d5ca58de76971f5294cc54d68c49c040a4`。真正 BLOB 来自已有 FTS5 shadow 表，脚本未杜撰应用 BLOB 列。

基线含38张表，全部非空，共76行、8个真实 BLOB 单元。32张普通应用表各2行；FTS虚拟表2行，FTS config/data/docsize/idx 分别1/4/2/2行，sqlite_sequence 1行。逐表明细在 report.json 的 rowsByTable 中。

快照包含 sqlite_schema 的表/索引/触发器 SQL、每表 table_xinfo 与 foreign_key_list，以及全部行、全部列的值和类型。整数用 BigInt 字符串保留精度，BLOB 转 hex；排序后计算逻辑 SHA256，逐字段 deepEqual，而非只比行数。源、备份、每步旧表和恢复库的共同哈希：

`cd8bfe79c443ecec6eb294879fb9d8455172b4ddf9c8a77d6f90847efe04b55d`

物理文件哈希另列 report.json；源/backup物理哈希可因数据库头/日志布局不同，保留判据是完整逻辑 schema/typed cells 相等。备份与恢复文件物理哈希本次也一致：`9ec62fda7d64893187ac8ee6433b3c7aad34fefe087b313f3e388971fb92b48e`。

## 实际检查结果

| 检查 | 实际结果 |
|---|---|
| 持久化基线 | Node24.18.0 / SQLite3.53.1；journal_mode=wal；foreign_keys=1 |
| WAL在线backup | autocheckpoint=0，source连接保持打开且提交已完成；WAL=1,363,752字节，主文件仅4,096字节，逻辑库405,504字节；backup API复制99页，完整逻辑快照相等 |
| 0023 | 6张新表、1索引、7触发器存在；38张旧表schema/全部字段完全不变 |
| 0024 | 1张新表、4触发器存在；38张旧表schema/全部字段完全不变 |
| 0025 | 1张新表、3触发器存在；38张旧表schema/全部字段完全不变 |
| 故障回滚 | 每个迁移在第一条DDL后及全部DDL后各注入缺表错误，显式BEGIN IMMEDIATE/ROLLBACK，共6次；每次完整schema与数据等于该步之前，无半迁移 |
| 完整性 | 基线、backup、6次rollback、3次migration、新旧共存、restore均foreign_key_check为空、integrity_check=ok；每个连接启用FK |
| 新旧功能同库 | 合成管理员credit1000，两个预留各100；人工settle50与release后balance950/reserved0，ledger2行/audit3行；非管理员拒绝、终态重复处理拒绝、ledger/audit/reconciliation/operation删除拒绝；旧表仍逐字段不变 |
| 旧读写/检索 | library progress更新到88后读回再rollback，旧快照恢复；PDF base64解码字节相同；FTS查询preservation命中2行 |
| 完整迁移后规模 | 46表、45非空、88行；billing_topups在本演练未填，充值API已在先前专项验证，本报告不以其替代本次保留/恢复实证 |
| 恢复 | 关闭所有演练DB连接后，重新只读打开backup，以backup API恢复到新的restored-baseline.sqlite；38表/76行/8 BLOB及完整schema/数据哈希等于基线，无billing_*对象 |

`stdout.jsonl` 最后恢复检查包含上述共同 SHA256；程序退出0并输出 `PASS synthetic migration preservation and recovery`。本轮只新增测试脚本和报告，未修改应用实现；没有额外生产构建的必要。

## 备份方案的适用条件

对可由本地 SQLite API 打开的文件，优先使用 online backup API，并检查完成状态、外键与完整性，再在新路径演练恢复。它通过SQLite读取一致快照，可覆盖已提交的WAL页。本次明确在源未关闭、主文件尚缺已提交页时验证成功。若选停写快照，应停止所有写入者并关闭连接、确认checkpoint成功及完整性后再安排受控文件快照；不能只复制活跃WAL模式主文件，也不能把跨时刻各自复制的DB/WAL文件称为一致备份。[SQLite backup](https://www.sqlite.org/backup.html)、[WAL机制](https://www.sqlite.org/wal.html)

数据库一致性不等于跨D1/R2/浏览器资料的一致性。完整产品恢复还需另外制定外部对象、IndexedDB/OPFS的导出与对应版本保留，本轮没有验证这些部分。

## 生产D1的已查证方案（仅文档，未执行）

D1 production storage 支持 Time Travel，始终启用；官方目前说明 Paid历史最多30天、Free最多7天。应由运营者确认实际存储类型、计划、可用bookmark与恢复窗口，迁移前记录bookmark。恢复会回退该时点之后的写入，不是本地SQLite文件的原位还原，也不能当作已经完成的恢复演练；官方当前说明Time Travel不能clone/fork到另一个DB。[Cloudflare Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)

D1可由Wrangler导出SQL供离线保留/验证，恢复导入要求SQL而非原始SQLite backup二进制。**官方明确export不支持含virtual table的数据库**，而本项目0012创建FTS5。因此不能声称普通全库export一定能备份本项目；不为导出去删运行库FTS。上线前需另外审核适合实际库的备份/FTS可重建策略，并验证完整性。导出也会阻塞其他请求。[Cloudflare import/export及限制](https://developers.cloudflare.com/d1/best-practices/import-export-data/)

D1 migration runner 使用自己的迁移记录（通常d1_migrations），不能把Drizzle journal或本脚本成功当作真实环境迁移历史。0023–0025不是幂等DDL，必须先核对目标与已应用记录，再安排缺失步骤；本脚本验证的是显式SQLite事务，不声称执行过D1 migration runner或证明线上事务边界。[Cloudflare migrations](https://developers.cloudflare.com/d1/reference/migrations/)

没有运行任何Cloudflare info/export/time-travel/execute或数据库网络请求。本轮没有待申请的运行库权限；真实环境差异、实际用户资料和生产恢复仍未验证。
