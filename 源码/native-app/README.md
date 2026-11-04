# Transight 0.2.0 候选源码

启动顺序为登录页（可选择游客）→资料入口→原阅读界面。资料页仅有“导入迁移文件”和“选择资料文件夹”；旧版本机资料保留，迁入新文件夹需要明确复制确认。账号用于 AI 服务与余额，书籍、笔记和进度保存在所选资料文件夹。

此候选已编译固定 HTTPS 后台与公开更新验签配置。后台尚需按最终审批计划发布及完成线上验收，配置已编译不代表服务已可用。更新私钥、真实数据库、密码、环境配置及 private-backups 不进入包。普通游客进入会在本机取消旧请求、轮换会话，不依赖网络退出，也不会创建业务账号或获得钱包权限。

当前 0.2.0 NSIS 是仅 C 盘的待审候选，未安装或交给用户替换旧 0.1.1。Windows 安装器未做操作系统代码签名；Ed25519 更新清单签名与 Windows 发布者签名是不同事项。缺少 WebView2 Runtime 的系统首次安装可能联网下载。

已完成原登录表单对合成 Better Auth/内存 SQLite 后台、启动状态/保存屏障、原生 Rust、folder renderer 协议、CSP 和安装器静态解包验证。真实系统文件夹选择器因 Computer Use 应用授权超时被阻挡，0 次 UI 操作，未算通过；不得使用 CDP/其他 UI 通道绕过。线上账户、真实收费、安装/卸载及 Android 尚未在本轮验收。

构建：npm run typecheck；显式 tauri build --target x86_64-pc-windows-gnu --bundles nsis，固定公开编译配置见候选 public-build-config.json。构建使用独立 Cargo target 与本机缓存 GNU 工具链。原三个 Reader 与 globals.css 保持不变；历史 0.1.1/R3 包及快捷方式不覆盖。
