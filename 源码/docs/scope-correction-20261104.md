# 原界面源码纠偏记录（2026-11-04）

本次采用 Astra ultra 纠偏方案，由 Sol 实施和验证。此前将原半成品适配为原生壳时，额外加入欢迎首页、模式卡片、重复阅读顶栏和全局 native 主题，超出了保留原界面的适配范围，造成入口和外观偏离。此次已移除这些新增界面，启动、登录后及钱包返回直接进入原书架；中文与科研模式继续复用原组件，设置与更新放回原“更多”菜单的 native 条件入口。

## 改动数量口径

前三轮适配累计替换原项目已有路径23个（不含 native-app）：19个生产源码/运维脚本、1个配置、3个既有测试；另新增非 native-app 路径7个：3个生产源码、1个测试、3份进度文档。R3 的163是候选交付文件数（74新增、37替换、52未变），不是163个原业务文件被改写。此处23+7为前三轮历史统计，不含本记录及此次新增验证证据。

## 本次变更与验证

UI纠偏同步4个文件：`native-app/src/App.tsx`、`native-app/src/native.css`、`components/reader-app-header.tsx`、`native-app/scripts/test-native-ui.mjs`。另一位 Sol 同步管理员初始化相关3个文件：`scripts/bootstrap-billing-admin.mjs`、`scripts/test-billing-admin-bootstrap.mjs`、`native-app/docs/administrator-initialization-20261103.md`，使初始化密码长度规则与原认证配置一致。

这7个文件均在原目录当前SHA与基线一致时才替换，并将旧内容备份到 `native-app/compatibility-originals/scope-correction-20261104/`，同步后核验SHA。原 `components/reader.tsx`、`components/chinese-reader.tsx`、`components/research-reader.tsx`、`app/globals.css` 四个核心文件SHA仍与最初原件一致。

最终 `npm run typecheck` 通过；合成账户服务下的UI回归28项通过，覆盖原书架、三模式、账户钱包、服务端403、更新入口及流式/取消，真实API网络请求0次；管理员初始化合成测试10组通过，未打开真实数据库或创建真实管理员。验证记录见 `../native-app/docs/verification/scope-correction-20261104/` 下的三份JSON。

## 当前边界

已有源码实现包括本地资料/笔记/AI缓存与ZIP迁移、复用原服务账户账本及实际usage计费路径、二维码人工核验、权限控制、保存屏障、原生文件桥接和签名版本检查。合成回归通过不等于正式服务已上线：真实账户服务、正式价格/密钥、管理员预置和发布源仍需正式配置与真实联调，真实收费和真实管理员未启用。版本更新目前为验签检查与打开发布页，不包含完整自动下载安装。

此次只修正源码，不打包EXE/APK，不更新旧R3 EXE或桌面链接，不修改真实数据库。仅127.0.0.1源码预览保留运行：`http://127.0.0.1:1420/`，执行会话 `63586`；该会话仅表示此次操作期间的进程记录，不保证跨会话永久运行。
