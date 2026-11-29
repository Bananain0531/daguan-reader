# 大观阅读器源码目录

本目录包含大观阅读器（Windows x64 原生桌面版）的完整前端界面、本地存储与 AI 辅助模块，以及基于 Tauri v2 + Rust 的原生壳与本地文件/凭据服务（位于 `native-app/`）。

- `app/`、`components/`、`lib/`、`hooks/`、`workers/`：三模式阅读器界面、本地磁盘记录引擎、混合检索、PDF 对照与 AI 客户端。
- `native-app/`：Vite 构建配置、Tauri 桌面窗口及 Rust 原生文件服务（`file-service`）、本地客户端桥接与凭据服务（`provider-service`）。
- `docs/portable-archive-v1.md`：本机 ZIP 资料包格式规范。

开发与打包说明请参见仓库根目录的 [README.md](../README.md)。
