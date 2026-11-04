# Transight 的 Netlify 访问入口

当前 Netlify 入口为 https://transight-reading.netlify.app ，使用当前账号的免费团队发布。继续使用现有 Transight 账号登录即可，书籍、收藏和阅读进度仍存放在原 Cloudflare D1 中。新域名需要重新登录一次；原 transight-reader.netlify.app 不属于当前团队，不再作为本次更新入口。

已配置 AI 的环境会默认使用 DeepSeek，手机或新浏览器无需先进行连接测试。分析方式仍可手动切换为内置演示；演示没有对应解析时，可在提示处切换回 AI。

## 服务分工

- Netlify：提供公开访问地址和前端资源，转发页面与接口请求。
- 现有 Cloudflare Worker：继续处理账号、书架、收藏、内容索引与 AI 调用。
- 现有 D1：继续保存数据，无需迁移用户的书籍或更换账号。
- DeepSeek：继续使用 Cloudflare 中的密钥与现有每日调用限制。

## 已确认的数据流转

用户浏览器 → Netlify → Cloudflare。登录账号和密码、会话 Cookie、上传的解析正文、收藏及 AI 查询内容，会经过 Netlify 的服务器。长期数据仍保存在 D1。

两端已配置专用服务器转发密钥，识别受信任入口并正确执行访客限流。仅允许确切的网站来源；前端不包含该密钥或 DeepSeek 密钥，私人页面和接口响应不缓存。

用户已明确确认上述数据流转和服务器转发密钥方案。只允许配置的确切 HTTPS 来源，不允许其他 Netlify 网站借用账号接口。

## 发布与验证

1. 使用 Netlify Free 套餐。发布会消耗免费积分，当前余量以后台显示为准。
2. 完成请求来源、Cookie 和访客限流适配。
3. 词语和短语、句子查询透传后端 NDJSON 数据流，先显示词义，再补齐最终解析；不等待整份回答完成后才显示。保留缓存命中时的普通 JSON、真实错误状态以及取消行为。总结、导入和收藏继续使用带心跳的 JSON 封装，等待期间发送少量 JSON 空白，最后返回结果与后端状态码。已在隔离测试中验证 27 秒延迟响应、首段透传、缓存、错误与取消。转发到后端时使用普通文本响应，避免浏览器提供的压缩格式导致解析失败。
4. 线上已验证登录退出、账户隔离、书籍与收藏持久化、跨地址读取同一书架和来源校验。
5. 生产站点已公开；阅读器书架和数据仍需要应用账号登录。
6. 用户关闭代理后，分别测试手机 Wi-Fi 与流量的实际可访问性；不能预先保证国内网络可达。

Netlify 免费额度用完会暂停服务；DeepSeek 仍单独消耗 API 余额。此次不购买域名、不升级付费套餐、不启用 R2。

## 后续更新

修改阅读器后，先构建项目，然后运行 `npm run netlify:prepare` 和 `npm run cloudflare:prepare`。先更新 Cloudflare 后端，再发布已经构建好的前端和 Edge Function。两端使用同一份源代码，保持静态文件与服务器版本一致。

从项目根目录运行官方 Netlify CLI 时，显式指定发布目录，防止工具按上级项目识别目录而遗漏 Edge Function：

```powershell
netlify deploy --cwd .sites-runtime/netlify-release --dir public --no-build --prod --site affc8460-65f8-45d5-bb26-5956985be08f
```

发布前检查 `.sites-runtime/netlify-release/.netlify/edge-functions-dist/manifest.json` 包含 `/api/*` 的 `reader-api` 路由。若未打包网关，短请求可能能用，但慢请求仍会走普通转发。

Netlify 的网站 ID、实际域名、发布记录与转发密钥保存在忽略目录 `.sites-runtime/netlify`。私有配置不应加入 Git，也不应上传到前端目录。不要替换已有 `AUTH_SECRET`，否则会影响现有登录状态。
