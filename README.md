# 大观阅读器 (Daguan Reader)

离线优先的 Windows 本机阅读器，支持英语书籍、中文书籍与科研 PDF 论文阅读。支持本地关键词与 `multilingual-e5-small` 语义混合检索、笔记与高亮批注、多款书房皮肤与自然白噪音，以及自带模型接口（DeepSeek / 豆包火山方舟 / OpenAI 兼容接口 / 本地 ChatGPT & Kimi 智能体桥接）的 AI 助读与全文双语对照翻译。

## 安装包下载（Windows x64）

请前往本仓库的 [**Releases**](../../releases) 页面下载最新 Windows x64 安装包：`大观阅读器_3.0.0_x64-setup.exe`（安装包已内置全部离线模型与运行时，下载安装即可使用）。

## 主要特性

- **三座书架与统一阅读体验**：英语、中文与科研 PDF 三模式共享书架视图（卡片 / 表格）、多款主题皮肤、阅读纸张与笔记管理。
- **本地混合语义索引**：中英文书籍导入后在本地后台建立关键词与 `Xenova/multilingual-e5-small`（q8 ONNX）向量索引，正文向量化完全在本地运行。
- **科研 PDF 四视图对读**：支持原文、对照、双语重排、译文四种视图，图表与公式智能裁切保留，段落悬停与聚焦对齐。
- **灵活的 AI 连接（BYOK & 本地智能体）**：支持在本地安全配置 DeepSeek、豆包或自定义 OpenAI 兼容接口（通过 Windows 凭据管理器加密保存），或连接本地 ChatGPT (Codex) / Kimi Code 客户端；翻译模型与各书架问答/预处理模型可独立设置。
- **本机资料与跨设备备份**：所有书籍、进度、高亮、笔记和缓存均保存在用户选择的本机文件夹中，支持通过标准 ZIP 资料包导出、导入与合并。

## 从源码构建（Windows x64）

环境要求：Node.js 22.13+、Rust 工具链（Tauri v2 Windows 构建环境）。

1. 安装依赖并准备本地开源向量模型（`Xenova/multilingual-e5-small` 与 WASM 运行时）：

```powershell
cd 源码
npm ci
npm run embeddings:prepare
cd native-app
npm ci
```

2. 回到仓库根目录运行开发或打包命令：

```powershell
# 启动开发预览
powershell -NoProfile -ExecutionPolicy Bypass -File .\开发工具\开发.ps1 -Task Dev

# 类型检查
powershell -NoProfile -ExecutionPolicy Bypass -File .\开发工具\开发.ps1 -Task Check

# 构建 Windows x64 安装包
powershell -NoProfile -ExecutionPolicy Bypass -File .\开发工具\开发.ps1 -Task Installer
```

## 开源协议与第三方声明

- 协议文本见 [LICENSE](LICENSE)
- 第三方组件与模型许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)
