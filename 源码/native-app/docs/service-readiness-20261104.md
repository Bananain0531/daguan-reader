# 原账户服务接入预检

新增工具只检查显式提供的 JSON 配置格式，不读取现有 `.env`、`.dev.vars`、进程环境变量或数据库，不联网、不部署、不收费、不创建管理员，不生成或覆盖服务配置。原 UI、Better Auth、`DB` 绑定与原账本保持原有实现。

从原阅读器源码目录执行：

```powershell
node scripts/service-readiness.mjs
node scripts/service-readiness.mjs --config "C:\明确选择的目录\service-config.json"
node scripts/test-service-readiness.mjs
```

无参数返回帮助和退出码 2；有效配置返回 0；缺失或非法配置返回 1。输出只包含检查字段、原因代码和未验证事项，不回显密钥或配置内容。配置文件限制为普通文件、最多 64 KiB，拒绝原型相关键。JSON 不应含重复键（JSON 解析采用最后一个值）；数组及非普通顶层对象被拒绝。

`reader-source/scripts/service-config.example.json` 是供运维人员另存并手动填写的模板。模板中密钥、服务源、充值说明为空；计费明确关闭，价格数组为空，没有虚构正式价格。二维码字段引用已存在的公开图片 `/payment-qr-a84373c7d7055e0c.jpg`；工具没有读取图片之外的用户资产或敏感配置。该模板混合了服务端与原生编译配置，只用于检查，不应直接公开、提交含真实密钥的副本，或整份传入前端构建。

检查使用原 `lib/billing/money.ts` 的 `validatePrice`，验证价格版本、模型、整数单位、换算、token 上限、溢出与重复模型。启用计费要求原 provider 模型具备唯一对应价格、服务端 key 与公开二维码/人工审核说明。空价格和 `BILLING_ENABLED=false` 表示尚未开启收费。通过只表示配置形状有效，不能证明供应商正式报价或业务费率已经核准。

正式 `AUTH_ORIGIN` 与原生编译时 `TRANSIGHT_ACCOUNT_ORIGIN` 必须是相同的精确 HTTPS origin，不带路径、凭据、查询或片段，拒绝 localhost 与示例域。仅合成开发环境可追加 `--development` 允许显式 `http://127.0.0.1:端口`；这不授予真实服务接入权限。`AUTH_PROXY_ORIGIN` 若填写，必须同时具有合法私钥配置。可选更新配置若填写任一项，要求 `TRANSIGHT_UPDATE_MANIFEST_URL`、32 字节 Base64 Ed25519 公钥和可信发布 origin 成套；预检不会检查更新或发布更新。

预检没有 apply 模式，`--apply` 会被拒绝。现有 `prepare-cloudflare.mjs --check` 是另一套使用合成目标的配置生成检查，会写入 `.sites-runtime/cloudflare-dry-run`，不等同本工具的纯只读检查。现有不带 `--check` 的生成流程会接触私密配置；本轮仅在全新合成临时目录测试该流程，没有运行实际生成或部署。

## 原服务配置传递缺口修复

原 `prepare-cloudflare.mjs` 仅传认证/模型/存储/限流配置，而 `build-reader.mjs` 会从发布输出剥离本地 `.dev.vars` / `.env`。因此不能依靠本地环境文件把计费配置带入正式 Worker。已在原生成器接入 `billing-deployment-config.mjs`，仅把明确配置的公开计费字段传入原前台及后台 Worker 的 `vars`，不添加新账本。

现有 `.sites-runtime/cloudflare/target.json` 的可选 `billing` 结构如下（安全示例，不是实际目标；没有默认正式价格）：

```json
{
  "billing": {
    "enabled": "false",
    "prices": [],
    "rechargeQrUrl": "/payment-qr-a84373c7d7055e0c.jpg",
    "rechargeInstructions": ""
  }
}
```

省略 `billing` 时输出明确的 `BILLING_ENABLED=false` 和空价格。启用必须手工提供经核准的原 `Price` 数组、当前 `deepseek-flash` 模型价格与人工审核说明。配置生成按原 `validatePrice` 验证并只复制价格白名单字段；不会把未知对象属性、provider key 或私密目标字段展开到 `vars`。本轮没有自动设置真实价格、启用收费、改私密目标或运行线上流程。

开发联调沿用原阅读器 `npm run account:setup`（仅由用户在选定本地开发环境执行，用于创建缺失认证配置，不要拿它重置正式 secret），按原 `ai:setup` 流程在本机补全服务端 key，并在同一开发服务的 `.dev.vars` 明确设置上述 `BILLING_*` 环境字段。原 `npm run dev` 使用 5173 端口；原生账户源需编译时显式设为该实际开发 origin，并使用开发构建的 loopback 例外。浏览器1420预览本身不证明原生登录和真实服务连通。本轮没有执行这些配置写入或联调真实服务。

新增 `node scripts/test-billing-deployment-config.mjs` 在新建临时目录内准备假 dist、假目标和假 key，分别测试原生成器 `--check` 与不带参数生成；真实目录的私密文件未被读取。正式配置落地、部署、资源绑定与启用收费仍属独立操作。

## 管理员沿用原安全流程

详见 [管理员安全初始化](administrator-initialization-20261103.md)。顺序为：用户确认实际 `AUTH_ORIGIN` 后端与目标本地 SQLite 的关系 → 显式指定真实目标执行 `bootstrap-billing-admin.mjs --check --local-db <绝对路径>` → 阅读只读结构/健康检查 → 在本机交互终端完整输入目标确认字符串 → 隐藏输入两次初始密码 → 原 Better Auth 哈希 → 事务创建原用户、credential、`billing_admin_roles` 与 audit。

本轮未执行任何真实或合成管理员 bootstrap。配置里的 `databaseBinding=DB` 只声明原绑定名称；工具不会打开数据库验证迁移、账户、管理员或余额，也无法自动证明某文件属于实际服务。远程 D1 不在本地 bootstrap 的能力范围内，不能把本地测试数据库当成已上线后端。

报告始终保留 `operationallyVerified=false`，并列出数据库身份及迁移、原管理员角色、provider 连通与 usage、原生编译源、部署和真机验证等未证实事项。不得将合成测试通过写成“实际服务已就绪”。
