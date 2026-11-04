# Transight 阿里云入口部署准备

当前状态：仅完成可部署代码包，尚未发布到阿里云，也未购买域名或创建收费资源。

## 内容与架构

代码包包含现有前端资源和一个零依赖 Node.js 服务。前端静态资源由阿里云直接提供；首页、登录页以及 `/api/` 请求通过固定上游转发到现有 Cloudflare 应用。账号、书籍、收藏和 DeepSeek 密钥继续保存在原后端，部署包不包含用户数据、密码、API 密钥或转发密钥。

词语和句子解析的 NDJSON 响应按原始字节流转发，保留“先显示意思，再补齐解析”的行为。登录的多个 Set-Cookie 头分别转发。动态页面和 API 均禁止公共缓存。

## 发布前需要确定

- 一个用户拥有并可配置 DNS 的域名，以及 HTTPS 证书。
- 阿里云托管产品、地域和经用户确认的费用方案。当前账号有一台杭州地区试用 ECS；不能在未检查已有应用前直接覆盖部署。
- 中国内地部署的域名备案；香港和海外地域不需要中国内地 ICP 备案。
- 从选定阿里云服务器访问现有 Cloudflare 后端的实际连通性。不能只根据本机联网结果宣称国内访问已解决。

阿里云 OSS 默认 Bucket 地址会使 HTML 下载而不是直接显示。函数计算默认公网域名仅供测试，不能作为正式站点地址；不要将默认域名当作 Netlify 免费生产域名的替代品。

## 运行配置

需要 Node.js 22.13 或更新版本。启动命令：`node server.mjs`。默认监听 `0.0.0.0:9000`，可由 `PORT` 环境变量修改。公网入口必须通过受信 HTTPS 终止服务连接此端口，不能让用户在普通 HTTP 上登录。

服务器环境变量：

| 名称 | 内容 |
| --- | --- |
| TRANSIGHT_BACKEND_ORIGIN | 现有 Cloudflare 应用的精确 HTTPS origin |
| TRANSIGHT_PUBLIC_ORIGIN | 阿里云正式入口的精确 HTTPS origin，不含路径 |
| TRANSIGHT_PROXY_SECRET | 两端一致的至少 32 字符服务器私密转发密钥 |

Cloudflare 端需要同步设置 `AUTH_PROXY_ORIGIN` 和 `AUTH_PROXY_SECRET`。现有实现仅支持一个额外转发来源，切换前必须确认如何处理旧 Netlify 入口。不要提前修改现有线上来源。

密钥只通过服务器环境配置注入，不写入代码包或前端文件。DeepSeek 密钥无需迁移到阿里云。

## 适配与验证

函数计算可使用支持 Node.js 22 或更新版本的自定义运行时上传 ZIP 包，启动命令 `node server.mjs`、端口 9000。ECS 则可使用独立目录和系统服务部署，避免覆盖已有应用。

上线前验证 HTTPS、账号登录与退出、现有数据读取、EPUB 分批导入以及 AI 首段响应。使用反向代理时必须关闭 AI 响应缓冲，并设置足够的超时时间；函数计算的实际访客 IP 受信映射也必须单独核对，不能直接信任浏览器自填的转发头。

公开资源包约数 MB，服务器仍会产生相应计算和流量用量。额度与费用以当前账号和所选产品页面为准，不作永久免费承诺。

## 官方资料

- [OSS 静态网站托管](https://help.aliyun.com/zh/oss/user-guide/hosting-static-websites)
- [创建 Web 函数](https://help.aliyun.com/zh/functioncompute/creating-a-web-function)
- [配置自定义域名](https://help.aliyun.com/zh/functioncompute/configure-custom-domain-names)
- [默认公网域名仅供测试](https://help.aliyun.com/zh/functioncompute/the-default-public-network-domain-name-of-function-compute-is-not-allowed-in-the-production-environment)
