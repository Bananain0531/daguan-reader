# Transight Open 原生应用

此目录是 Windows 和 Android 的 Tauri 2 壳。阅读器通过 Vite 打包。原生功能包括本机资料库、文件对话框、关闭保存保护、DeepSeek 官方 API 直连和手动检查更新。

构建、安装和测试说明见 [项目 README](../README.md) 和 [运行构建与验证](../../交接文档/02-运行构建与验证.md)。打包请使用仓库根目录的开发工具，确保 WebView2 Loader 和许可证随安装包交付。 `npm run dev` 仅为本机界面预览。

应用通过「关于大观阅读器 → 检查更新」读取公开 HTTPS 地址上的静态 JSON 清单。清单字段为 `version`、`windows` 和 `android`，版本使用 `主版本.次版本.补丁版本`，安装包地址可以相对于清单。点「下载安装包」后，系统浏览器打开当前平台的下载链接。地址保存在当前设备。正式构建也可用 `VITE_UPDATE_MANIFEST_URL` 预设地址。

原生文件和凭据测试使用合成资料和专用测试目标。验证报告见 [Windows 验收记录](../../交接文档/07-Windows验收记录.md)。

1.0.2 的统一分页、英文阅读笔记及中文 AI 双模式说明见 [本轮验收](../../交接文档/09-统一分页与阅读笔记验收.md)。本目录提供 test:pages、test:english-notes、test:chinese-pages 合成界面测试。
