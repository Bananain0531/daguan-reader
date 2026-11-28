# 本地 AI 连接实现与验收边界

2026-11-27，Windows x64 源码预览。

DeepSeek 保留既有原生 BYOK、Flash 模型、凭据位置、旧资料及缓存。新增 ChatGPT、Kimi Code 登录连接，以及豆包的火山方舟 API Key 入口。Claude 与扣子不在本轮实现范围。

## 官方接入路径

- ChatGPT：调用用户安装的官方 `codex app-server`，通过 `initialize`、`account/read`、`account/login/start`、`account/logout`、`model/list`、`thread/start` 与 `turn/start` 通信。浏览器登录 URL 由官方进程提供，读取模型列表的实际推理档位。来源：[官方 app-server 文档](https://learn.chatgpt.com/docs/app-server)、[OpenAI CLI npm 入口](https://github.com/openai/codex/blob/main/codex-cli/package.json)。官方说明本地/开源应用可继续使用 app-server 认证；托管或商业服务需另行使用对应支持的接入方式。本实现没有托管认证服务。
- Kimi Code：使用当前官方 Node/独立可执行版的 `kimi login` 设备授权流程，接收官方输出的 URL 与验证码；生成调用走 `kimi acp`，模型与思考档位来自 `session/new` / `session/set_config_option`。`logout` 由官方 CLI 处理。来源：[CLI 命令](https://www.kimi.com/code/docs/en/kimi-code-cli/reference/kimi-command.html)、[ACP 协议实现](https://github.com/MoonshotAI/kimi-code/blob/main/packages/acp-server/src/server.ts)、[登录流程实现](https://github.com/MoonshotAI/kimi-code/blob/main/apps/kimi-code/src/cli/sub/login-flow.ts)。旧 Python kimi-cli 不属于该适配目标；失败时需更新官方客户端。
- 豆包：采用火山方舟兼容 Chat Completions 的 HTTPS 接口和用户自己的 Key/模型 ID。本次没有将豆包消费端网页登录包装成模型 API，也没有自动导入浏览器 Cookie。官方资料：[豆包账号与火山账号关系](https://docs.volcengine.com/docs/account-related/understand-doubao-account?lang=zh)。

Windows 完整预览随包提供固定版本 Kimi Code 2.8.1，位于主程序旁的 `runtime/kimi/bin/kimi.exe`。原生桥接优先使用该相邻路径（不查当前工作目录），没有便携版本时继续查已安装 CLI。单文件 SHA256 与官方发布 manifest 一致，Kimi MIT 及内嵌 Node 24.15.0 的完整许可通知随包保存。没有运行官方安装脚本、修改全局 PATH 或迁移用户旧 CLI。Windows Git Bash 从已有安装检测，仅通过子进程环境传入；本机已有 `D:\Git\bin\bash.exe`。

未携带且未安装 CLI 时，界面打开官方安装说明，不自动下载安装，不代替用户登录。账号认证不会触发测试生成；“验证连接”由用户另行点击，并说明将使用该账户额度。

## 原生边界与资料兼容

所有生成请求经过 Tauri 原生 IPC。API Key 仍使用系统凭据管理器；不同接口用独立 profile，DeepSeek 原目标名保持不变。官方 CLI 的登录目录在 `%LOCALAPPDATA%/<应用标识>/reader-agents/<codex或kimi>`，不读取或修改用户既有 CLI 登录，不进入资料库 ZIP。

生成在临时空目录运行。Codex 使用只读沙箱和关闭的 shell/browser/apps 等能力；Kimi 项目级主 agent 固定 `tools: []` / `subagents: []`，该 allowlist 由官方运行时执行前再次约束。反向文件、终端与工具 RPC 一律拒绝。应用不接收 OAuth token，不携带第三方 client_id，不伪装官方 HTTP 客户端。

流式事件转为既有 SSE JSON 消费接口；仅官方明确成功结束后发送 `[DONE]`。错误、中断及取消不伪造完整回答。取消、关闭面板或请求超时会结束子进程。通知可先于 JSON-RPC 应答到达，已排队保留。

连接、模型、图片能力及思考选择进入缓存版本。默认 DeepSeek 保留历史版本键，旧 Flash 图文证据继续复用。其他供应商账本记录自身供应商和模型，未知用量/价格保持未知，不套用 DeepSeek 价格。

## 参考代码与许可

实际审阅本地 NeoRead 副本的 `apps/agent/src/connections.ts`、`runtime.ts` 与依赖清单。NeoRead 通过 Pi 的 OAuth/runtime 接入服务；本项目独立实现官方 CLI 协议桥接，没有复制该实现。该副本仓库根没有 LICENSE；局部 UI 与模型资产许可不代表整个项目可再分发。参考仓库：[cynicalight/NeoRead](https://github.com/cynicalight/NeoRead)。

## 已完成检查

- `cargo test -p transight-provider-service --offline`：16 项，包括官方协议形状的 fake-stdio 流式生成、应答前通知、取消无成功终态、厂商登录链接白名单、凭据隔离、便携运行时与自定义 Git Bash 路径定位、原有 DeepSeek 回归。
- `cargo check -p transight-native --offline` 与 TypeScript 检查。
- `node scripts/test-local-deepseek.mjs`：既有阅读/缓存/防剧透回归；新增 ChatGPT/Kimi/豆包原生 JSON 流、模型/思考参数、缓存隔离及未知费用记录，禁止所有网络。
- `node native-app/scripts/test-agent-connections-ui.mjs`（在 native-app 中运行 `node scripts/test-agent-connections-ui.mjs`）：模拟登录、取消、退出、安装链接、模型/思考选择，桌面与手机/深色布局；拒绝外部请求。截图在 `.build-cache/reader-next-20261127/ai-ui`。
- 已安装官方 Codex 的隔离空目录 `initialize` + `account/read(refreshToken:false)` 实测成功，返回未登录；没有读取真实身份。
- 官方 Kimi Code 2.8.1 的 `--version` 及隔离空目录 ACP `initialize` + `session/new` 实测成功，返回 `-32000 Authentication required`。只确认协议握手和未登录状态，没有发起登录或 `session/prompt`。

本轮没有真实账号登录或付费模型调用，也不声称这些已验收。Android 不支持新增 CLI 连接，原 DeepSeek 能力继续保留。

## 浏览器 ChatGPT 预览（2026-11-27 补充）

当前 1442 预览通过显式启用的同源 Vite middleware 调用本机 Rust provider helper，使用与独立 Windows 预览一致的应用身份 `com.transight.reader.preview20261127`。ChatGPT 仍由官方 `codex app-server` 完成登录、模型目录和生成；浏览器不接触 OAuth token，API Key 保存仍只允许原生窗口。该桥仅开放 ChatGPT，不改变其他连接。

启动入口：`native-app/scripts/start-chatgpt-preview.ps1`。它设置 `TRANSIGHT_PREVIEW_CHATGPT=1`，只监听 `127.0.0.1:1442`。helper 在 `.build-cache/chatgpt-preview-20261127/reader-preview-agent.exe`；源码为 `provider-service/src/bin/preview-agent.rs`，可由该 crate 的 `preview-agent` binary 离线构建。普通开发与 production build 不启用此桥。

接口只接受固定 Host、同源 Origin、自定义头与进程级随机令牌；只允许状态、登录、登出、生成、取消。断连或退出会取消对应请求，不开放文件、终端、其他供应商、密钥导出或任意 URL。后端错误只返回短码，不记录正文和登录令牌。正常网络背压不会误触发取消。

新增检查：Rust 入口 3 项、真实 helper 无登录协议 5 项、Node 安全与串流 25 项、真实前端到合成 provider 的 8 项集成检查均通过；原连接面板回归、TypeScript、production build 通过。当前真实进程已返回 `installed:true, authenticated:false`。这些检查不代表真实账号已授权或实际论文生成成功；授权和真实处理结果需另行确认。

后续真实验证已完成：当前预览成功经过官方 ChatGPT 登录、返回模型目录并选用 GPT-6.2-Sol，用户指定的 `论文.pdf` 完成 10 页图文预处理与全文概览，页面确认读取 10/10 页。全文逐段翻译未在本轮执行。真实运行同时修复读取器先释放、provider 终态后到导致的流重复关闭；ChatGPT 预处理界面也不再套用 DeepSeek 的余额和人民币价格。
