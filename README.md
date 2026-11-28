# 大观阅读器 (Daguan Reader)

离线优先的本机阅读器，支持英语书籍、中文书籍与科研 PDF 论文阅读。支持本地关键词与 `multilingual-e5-small` 语义混合检索、笔记与高亮批注、多款书房皮肤与自然白噪音，以及自带模型接口（DeepSeek / 豆包火山方舟 / 本地 ChatGPT & Kimi 智能体桥接）的 AI 助读与全文双语对照翻译。

## 安装包下载

请前往本仓库的 [**Releases**](../../releases) 页面下载最新 Windows x64 安装包（`大观阅读器_3.0.0_x64-setup.exe`）及 Android 安装包（`大观阅读器_3.0.0_android.apk`）。

## 主要特性

- **三座书架与统一阅读体验**：英语、中文与科研 PDF 三模式共享书架视图（卡片 / 表格）、皮肤系统、阅读纸张与笔记管理。
- **本地混合语义索引**：中英文书籍导入后在本地后台建立关键词与 `Xenova/multilingual-e5-small`（q8 ONNX）向量索引，正文向量化完全在本地运行。
- **科研 PDF 四视图对读**：支持原文、对照、双语重排、译文四种视图，图表与公式智能裁切保留，段落悬停与聚焦对齐。
- **灵活的 AI 连接（BYOK & 智能体）**：支持在本地安全配置 DeepSeek、豆包等 API Key（通过 Windows 凭据管理器 / Android Keystore 保存），或连接本地 ChatGPT / Kimi Code 智能体；翻译模型与各书架问答/预处理模型可独立设置。
- **本机资料与跨设备备份**：所有书籍、进度、高亮、笔记和缓存均保存在本机，支持通过标准 ZIP 资料包跨设备导出、导入与合并。

## 本地开发与构建

详细说明见 [`源码/README.md`](源码/README.md)。

```powershell
# 启动开发预览
powershell -NoProfile -ExecutionPolicy Bypass -File .\开发工具\开发.ps1 -Task Dev

# 类型检查
powershell -NoProfile -ExecutionPolicy Bypass -File .\开发工具\开发.ps1 -Task Check

# 构建 Windows x64 安装包
powershell -NoProfile -ExecutionPolicy Bypass -File .\开发工具\开发.ps1 -Task Installer
```

## 许可

详见 [`源码/LICENSE`](源码/LICENSE) 与 [`源码/THIRD_PARTY_NOTICES.md`](源码/THIRD_PARTY_NOTICES.md)。
