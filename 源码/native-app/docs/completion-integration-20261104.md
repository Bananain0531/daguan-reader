# 源码完成轮集成记录（2026-11-04）

本轮只完成源码与本地验证，保留原工程 UI。没有打包 EXE/APK、部署服务、安装 SDK、配置真实收费、读取真实密码、连接真实数据库或运行管理员 bootstrap。没有更新旧 R3 EXE、快捷方式；历史 R3 验收不计为本轮验证。

## 基线与同步约束

本轮启动时按源码、docs、config、scripts过滤生成 SHA256 基线：reader-source 643 个文件、native-app 121 个文件、E 盘交付目录 851 个文件。排除了 node_modules、构建产物、用户数据、环境文件、数据库、私钥及历史兼容备份。权威清单为工作区 `phase5-original-baseline.json`。源码工作区与交付目录在启动时已有 native 更新模块差异，不能据此判定 E 盘并发变化。

最终同步前，每个既有 E 文件必须仍等于该清单内 SHA；先将旧内容保存到 `native-app/compatibility-originals/completion-20261104/`，再复制并校验。任何不符项不得覆盖。新增路径仅在目标不存在时创建。最终同步结果以机器清单为准。

`components/reader.tsx`、`components/chinese-reader.tsx`、`components/research-reader.tsx`、`app/globals.css` 四项源码 SHA 与 E 盘本轮启动基线一致；最终同步后重新核验。其余本轮修改通过逐项交付清单描述，不能将“保留原 UI”扩张为所有源码字节均未改变。

## 测试入口

- 原工程 `service:check`：仅显式配置文件的格式/就绪条件预检；缺省配置故意退出 2，不构成正式服务运行验证。
- 原工程 `test:service-readiness`：合成配置验证。
- native `test:source-local-data-portability`：新浏览器 profile 的本地资料迁移流程。
- native `test:update-ui`：更新界面本地流程。
- native `test:release-signing`：临时测试密钥的离线签名验证。
- native `release:sign`：源码提供的清单签名工具，本轮没有使用真实私钥或生成正式发布签名。

最终文件数量和同步后 SHA 以最终同步清单为准。实际本地浏览器、TCP、文件 IO 与模拟 provider/安装 adapter 将分别标注，不能笼统视为静态检查或真实发行验收。

## 已确认模块结果

本地资料迁移：8 项通过，退出码 0，API 请求 0，页面错误为空。测试使用实际源码原菜单导出、HTML 文件选择恢复、两个隔离 persistent Edge profile 的进程重启、真实 IndexedDB/OPFS 文件、笔记、标注、预处理数据；覆盖损坏 ZIP 保护、凭据排除、任务暂停和 B 修改笔记后回迁 A。测试强制 `showSaveFilePicker` 不可用以验证 download fallback，并未验收操作系统保存对话框。

服务就绪预检：11 项合成配置测试通过。部署配置传递：8 项合成测试通过；只在全新 OS 临时假项目运行 generator check/apply，使用假环境配置、假密钥和假目标，没有在真实工程运行 generator。就绪结果的 `operationallyVerified` 恒为 false；格式通过不表示真实 provider、收费、管理员或生产配置可用。

更新链路：Rust 离线 localhost/mock 测试结果见归档的最终机器证据，`cargo check --offline` 通过；测试覆盖本地 TCP/文件 IO 及模拟安装 adapter，没有实际执行安装器。Android 仅提供源码，没有安装 SDK、编译 Android 或进行设备验证。签名工具 19 项合成测试通过，使用临时测试密钥。更新 UI 8 项通过，使用独立随机端口 Vite 和 Edge，native 调用为 mock，没有真实 native 下载或安装。Edge 本地网络规则阻断 HMR websocket，但源码加载和 8 项断言通过。

发行兼容：新客户端可读旧 notice-only schema1；旧 `deny_unknown_fields` 客户端不能读取含 `downloadUrl`/`installerType` 的扩展清单。正式发行需保留旧 endpoint，或安排首次手动迁移。本轮未发布。离线签名 CLI 使用 `--input --private-key --output`，输入 `artifactFiles` 按 platform 指定本地包路径；工具流式计算 SHA/size，使用 wx 创建输出，不联网、不执行包。没有配置真实私钥。

本轮统一检查：原工程及 native 两包 `npm run typecheck` 均退出 0。重新运行原 native UI 合成 IPC 回归 28 项通过，API 网络尝试 0、页面错误为空；使用自建随机本地端口服务和 Edge，新运行结束后关闭自建服务，没有将历史 R3 报告算入本轮。

可审计的小型结果 JSON 与必要截图集中在 `docs/verification/completion-20261104/`；未复制浏览器 profiles、合成 ZIP、环境文件或任何私钥。

安装由用户确认后交给操作系统处理；系统最终决定许可、取消及结果，不代表静默自动安装。

补充基线：同步前单独补采 E 盘 Cargo.lock（不是起始 C 状态），SHA 与 phase3/phase4 既有交付记录一致；Android .kt/.kts/.xml 无既存 E 源码目标。本轮未将 src-tauri/gen 或 target 运行产物加入交付。

最终验证计数：原 native UI 28、更新 UI 8、离线签名 19、配置就绪 11、部署配置传递 8、本地资料迁移 8、Rust update-service 19、Windows 固定启动计划纯单测 1，均通过。Rust check 与两包 typecheck 均通过。计数对应不同层级，不代表端到端真实发行测试；没有运行真实安装或 UAC。最终代码已由独立源码审查通过。

本轮待同步精确清单共 55 路径：42 新增、13 替换（含源码、文档与小型验证证据），不是 55 项业务功能。同步完成状态及每文件源/目标 SHA、旧内容备份位置以工作区 `phase5-sync-result.json` 为证。没有更新 R3 EXE 或快捷方式。
