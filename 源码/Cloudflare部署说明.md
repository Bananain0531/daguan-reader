# Transight 独立 Cloudflare 部署

此部署使用 Cloudflare Workers 免费计划运行网页和服务端，D1 保存账号、书籍目录、解析后的正文、检索索引、阅读位置和收藏。无需启用 R2。原始 EPUB/PDF 文件目前不会保留。每个登录账号只能读取自己的数据。

## 当前准备

- 已采用自设账号和密码；注册无需邮箱，目前不提供找回密码。
- 已加入线上 AI 调用限额：每个账号每天 800 次、全站每天 8,000 次、每个账号每分钟 20 次；所有已注册账号均可使用。
- 正文和索引按账号分块存入 D1，单块低于 2 MB。每人最多 20 本导入书籍、50 MB 正文与索引；全站正文与索引上限 300 MB，预留数据库空间给账号、收藏和缓存。
- 部署工具和私有配置位于 `.sites-runtime`，源码下载及 Git 均排除此目录和本地密钥。
- 独立部署的数据库与原本地数据库分开；本地账号、书籍和收藏不会自动上传或删除。

## 开通与费用

登录并授权官方 Wrangler 后，使用已有的专用 D1 数据库。当前账号已在控制台确认使用 Workers Free 计划。D1 无需开通付费订阅即可使用；当前方案没有 R2 绑定，也没有开通 R2 订阅。

D1 免费额度为每天读 500 万行、写 10 万行，单库最多 500 MB、账号总量 5 GB（最多 10 个数据库）。这里使用一个数据库，不能直接把账号总量当作单库容量。超过免费读写额度会返回错误，存储满后不能新增数据；不会自动按超额用量收费。恶意请求仍可能耗尽免费额度导致暂时不可用。

Workers 免费计划对每次请求的 CPU 时间有限制；真实注册、登录和阅读需要上线后验证。密码采用现有安全哈希参数，不会为适配免费额度而降低强度。升级付费计划须由账号持有人另行决定。

DeepSeek 接口独立计费；免费存储不代表 AI 也免费。每日请求限额仅控制次数，不是固定费用上限。

参考：[D1 费用及超额处理](https://developers.cloudflare.com/d1/platform/pricing/)、[D1 容量限制](https://developers.cloudflare.com/d1/platform/limits/)、[Workers 限制](https://developers.cloudflare.com/workers/platform/limits/)。

## 独立配置与发布

1. 创建 Transight 专用 D1 数据库，不复用其他项目的数据。
2. 获取该账号的 workers.dev 子域名；确定完整 HTTPS 站点地址。
3. 在忽略的 `.sites-runtime/cloudflare/target.json` 中记录 `accountId`、`databaseId`、`databaseName`、`workerName`、`origin`。`origin` 是完整 HTTPS 来源，不带路径或尾部斜线。
4. 运行 `npm run build`，再运行 `npm run cloudflare:prepare`。脚本生成独立 `wrangler.json` 和私有 `secrets.json`。会读取本地 DeepSeek 密钥并生成独立线上 `AUTH_SECRET`，不会打印密钥；再次运行会保留该线上会话密钥。
5. 对新数据库执行全部数据库迁移；更新旧数据库时只运行 Wrangler 判定尚未应用的迁移。
6. 使用独立配置发布，同时通过 `--secrets-file` 注入服务器密钥。严禁发布 `.dev.vars`、授权凭据、私有运行目录或用户本地数据库。
7. 验证注册、登录、退出、两个账号数据隔离、上传书籍、阅读位置、收藏以及 DeepSeek 实时解析。

命令示例（先将 `wrangler` 替换为已安装的官方 Wrangler 调用路径）：

```text
wrangler d1 migrations apply DB --remote --config .sites-runtime/cloudflare/wrangler.json
wrangler deploy --config .sites-runtime/cloudflare/wrangler.json --secrets-file .sites-runtime/cloudflare/secrets.json
```

源码原有 Sites 配置保持可用；独立配置不会修改原私人站点的身份体系。部署前可运行 `npm run cloudflare:check` 及 Wrangler `deploy --dry-run`；检查模式只使用占位资源，不上传密钥。

## 上线后的更新

修改代码、完成相应测试、重新构建，再用相同独立配置部署。保持数据库和 `AUTH_SECRET` 稳定；不要每次更新都创建新的数据库。涉及数据库结构时先备份再迁移，保留旧数据。发布失败不代表用户数据需要清空。

AI 每日额度在 UTC 零点重置，即北京时间早上 08:00。缓存结果不占额度；自动补充收藏意思、测试连接、长书总结的分段调用和重试都计入实际请求次数。已预约额度后失败或取消的请求仍计数。该限额用于限制调用频率，并不能保证固定的费用上限；模型和文本长度仍影响 DeepSeek 账单。

原本地书架继续使用已有的本地 R2 文件，不会因独立云端部署改存 D1 而删除或上传。若希望在本地测试 D1 模式，先备份 `.wrangler/state`，补齐未应用的 `0008`、`0009` 迁移，再在独立测试环境设置 `READER_STORAGE=d1`。切换该变量不会自动搬运原 R2 书籍；不能在有原数据的环境里直接切换后假设迁移已完成。
