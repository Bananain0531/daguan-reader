# Transight Open

Transight Open 是本机阅读器。Windows x64 首次打开时选择资料保存文件夹，Android 首次打开时建立应用内资料库。英语、中文和科研阅读模式支持本机导入、笔记、高亮、收藏及阅读进度保存。阅读、搜索、换肤和资料备份可离线使用。

在桌面书架侧栏或手机「设置」中打开「配置 AI 接口」，填写自己的 DeepSeek API Key 后，可使用查词、翻译和论文问答。三种阅读模式共用这份配置。应用直接向 DeepSeek 发送完成该任务所需的内容。Windows 使用凭据管理器，Android 使用 Android Keystore 加密保存 Key。换设备时在目标设备填写 Key。预处理开始前可查看预计用量和人民币费用，实际费用由供应商收取。

1.0.3 的英语与中文阅读共用固定单页画面，按窗口、字号和行距分页；点击底部「上一页 / 下一页」替换当前页正文，不纵向排列所有页面。长段落可以跨页。跨页选段可先拖选起始文字，点「跨页选择」，再翻页点击或拖选终点；也可以先点跨页选择再选起点。选文可划线、写笔记或交给 AI 助读，工具栏可添加书签，笔记显示在右侧。中文 AI 分为「字词释义」和「内容梳理」，内容梳理使用与英文助读一致的模块布局，提供全书梳理、本章梳理、阅读提问和深度解读。已有深度预处理结果继续使用，无需因为版式升级重新处理。

三个模式的纸页上方提供「左右拖动」把手和「居中」按钮；拖动把手移动纸页，拖动正文仍然选择文字。把手聚焦后可用左右方向键微调、Home 居中；翻页和本次运行内切换模式保留位置。纸页占满宽度时可移动空间有限，PDF 可缩小后调整位置，放大后的页面可通过把手移动查看两端。科研跨页选择与上一页、页码、下一页一起放在底部。

科研全文翻译将中文译本与英文原件并排显示，按同一 PDF 保留分页、图表、公式和原文布局。1.0.6 两边可独立翻页、缩放与滚动，拖动分隔线可调整宽度。每侧有独立缩放工具和底部横向滚动条，翻译详情收在精简工具栏的「翻译选项」。左侧可折叠，展开保留译本的位置并复用缓存。译文过长时可点击「全文」查看，尚未翻译或未定位的段落会明确标记。关闭全文翻译会暂停任务。在 `native-app` 运行 `npm run preview:research` 可查看合成论文的网页预览。

通过「更多 → 本机资料与备份」导出或导入新版 ZIP 资料包。换设备时带上一个资料包，再填写 API Key。旧账号版的资料包不兼容，原始书籍可重新导入。资料包协议见 [portable-archive-v1.md](docs/portable-archive-v1.md)。

Windows 需要 WebView2 Runtime。安装程序使用独立的 Transight Open 名称与应用标识，可与原账号版并存。Android APK 包含 ARM64 和 x86_64，平台验收范围见 [1.0.6 安装包](../交接文档/14-1.0.6安装包与安卓验收.md)。

使用 Node.js 22.13 或以上、Rust 及 Tauri 的 Windows 构建工具。在本目录和 `native-app` 分别运行 `npm ci`。回到仓库根目录后运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\开发工具\开发.ps1 -Task Check
powershell -NoProfile -ExecutionPolicy Bypass -File .\开发工具\开发.ps1 -Task NativeDev
powershell -NoProfile -ExecutionPolicy Bypass -File .\开发工具\开发.ps1 -Task Installer
```

`Dev` 仅提供本机浏览器预览，系统凭据和文件对话框需要原生程序。日常验证可使用合成样本和 `npm run test:local-ai`、`npm run test:local-backup`。这些测试不会消耗真实 API 额度。

使用许可及第三方声明见 [LICENSE](LICENSE) 和 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
