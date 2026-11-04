# 启动与资料入口源码验证（2026-11-04）

当前源码采用：登录页（可明确选择游客）→资料入口→资料库激活后挂载原阅读器。资料页只有“导入迁移文件”“选择资料文件夹”两个主入口。游客不生成业务账号，也不获得钱包或管理员权限；账户权限仍由后端决定。

原三个 Reader 与 globals.css 不修改。Reader 的稳定 key 改为已选择资料库 ID，账户轮询刷新不再按 account.id 强制重建阅读器。原 AccountScreen 保留布局，只为 native 传入本地文件夹存储说明和登录 busy 通知，web 默认文字和行为不改。

已有正常文件夹授权可恢复；旧版本 IDB/OPFS 只检测并提示保留，不静默当作 folder-ready，不新增第三个 legacy 入口。选择文件夹的次级确认可要求“将本机已有资料复制到这里，保留原件”，交由原生 folder adapter 复制到独立新库、校验并激活。取消、错误、损坏 ZIP 或旧身份的过期异步结果不得进入 ready。

账号导航、退出及切库须经过共享保存屏障。保存仍在等待、明确失败、抛出错误或挂载屏障发生变化时，继续保留原页面。资料盘断开且保存无法完成时保留已挂载阅读器及待保存内容，提示重新连接，不悄悄切换空 OPFS。

本轮已验证：

- startup-state：7 项纯状态测试。
- account-transition：5 项使用实际共享保存屏障及合成异步回调的测试。
- startup-ui：6 条实际源码/原登录表单/Edge 流程；登录请求经明确模拟 IPC 转发到原 Better Auth、账户和 billing 路由，数据库为临时内存 SQLite。覆盖真实密码校验的成功和失败、游客两入口、取消系统 picker 的模拟返回、坏 ZIP 不激活、旧 profile 记录保留和迁入确认。
- qr-csp：实际 Edge 执行生产 CSP；本地 mock 固定后台图片成功，其他 HTTPS 来源图片在发送请求前被阻止；没有放宽 connect-src/script-src。

结果 JSON 与登录页、双入口截图在 `test-results/startup-state`、`account-transition`、`startup-ui`、`qr-csp`。上述测试不证明真实后台已发布、不证明真实用户能登录，也不替代原生系统文件夹 picker、磁盘持久化及重启的正向验收。新后台当前固定来源为 `https://transight-app-api.transight-reader-bf889fbe.workers.dev`，尚需部署和真实端到端验证。0.1.1 安装包保持原样，本轮尚未生成新安装包。
