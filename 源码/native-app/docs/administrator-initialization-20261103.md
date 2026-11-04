# 原账户管理员安全初始化

此工具创建的是原 Better Auth 用户、凭据、`billing_admin_roles` 与审计记录，不是 App 设备锁，不另建账号库或钱包。当前只实现并验证本机运维工具，未创建真实管理员。

## 可执行入口

在原阅读器项目目录运行只读预检：

```powershell
node scripts/bootstrap-billing-admin.mjs --check --local-db "实际本机账号服务数据库的绝对路径.sqlite"
```

确认确为受信服务使用的现有数据库后，由用户在本机交互终端运行：

```powershell
node scripts/bootstrap-billing-admin.mjs --local-db "实际本机账号服务数据库的绝对路径.sqlite"
```

路径是占位说明，不是自动选择的目标。不能把 App 的阅读存储、临时测试库、任意 `.wrangler` 文件或离线副本直接冒充实际账号服务。

## 工具行为

1. 只读检查显式现有本机文件、原账号/计费完整结构与索引/触发器指纹、完整性、保留用户名及已有角色。拒绝网络地址、链接/硬链接、备用数据流、已知演练路径、缺少迁移、外来结构与重复初始化。
2. 显示真实路径及确认码。用户必须输入工具当次显示的 `CREATE 3116776691 确认码`；结构匹配不能替代对服务目标的人工确认。
3. 隐藏输入新密码两次，10–128 个 UTF-16 代码单元（与原 Better Auth 及注册表单一致；常见汉字/ASCII 计 1，补充平面字符如 emoji 计 2）。密码不接受命令参数、环境变量、重定向输入或网页提交，不写源码、文档、日志或临时文件。
4. 用原 Better Auth 密码哈希；打开写连接前重新只读检查文件身份/结构，在写事务内再次检查资格，再原子创建 user/credential/role/audit。已有同名账号不会被提权、覆盖或重置；已有管理员时停止重复初始化。

工具不自动迁移、备份或部署，不提供公开/远程 bootstrap 端点。若目标是远程 D1，必须另行确认受控服务运维流程；此本机工具没有因此获得远程写权限。真实服务地址、数据库绑定、角色预置和恢复方案仍须在获授权的环境中确认。

## 实际测试

`node scripts/test-billing-admin-bootstrap.mjs` 已用全新合成临时 SQLite 通过 10 组回归，包括只读预检、错误目标、密码规则、原资料/结构保全、重复/并发初始化、故障回滚和 Better Auth 哈希兼容。结构指纹另验证引号内 SQL 字面量的关键字/多空格改变必须被拒绝，只有引号外的等价排版可规范化；原计费 core 与原账户服务夹具兼容复验也通过。

没有在用户真实数据库上执行初始化，也没有收集用户真实密码。实际输入密码的步骤必须等明确服务目标及授权范围后由用户完成。

密码规则核对：原 `lib/auth.ts` 保持 `minPasswordLength: 10, maxPasswordLength: 128`；已安装 Better Auth 1.7.7 的 `dist/utils/password.mjs` 使用 JavaScript `password.length`。原注册表单 `components/account-screen.tsx` 的密码及确认字段为 `minLength={10}`、`maxLength={128}`，登录字段仅有 `maxLength={128}`。CLI 按相同 UTF-16 长度校验，仍拒绝空字符。合成边界测试覆盖 9/10/128/129、emoji 计数及两次输入不一致；未使用真实密码或真实数据库。
