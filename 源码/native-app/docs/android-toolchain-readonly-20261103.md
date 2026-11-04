# Android 工具链只读核查（2026-11-03）

本轮没有下载、安装或更新 Android 工具，没有接受 SDK/NDK 许可，没有改用户/系统环境变量，也没有连接设备。

## 本机实查

| 项目 | 结果 |
|---|---|
| Tauri CLI | 当前子工程锁定安装版本 2.12.4 |
| 应用标识 / 最低系统 | `com.transight.reader.app` / `minSdkVersion: 24` |
| SDK / Android Studio | 常用路径均未发现；`adb`、SDK 管理工具、`gradle` 不在 PATH |
| 环境 | `ANDROID_HOME`、`ANDROID_SDK_ROOT`、`NDK_HOME` 未设置 |
| 默认 Java | PATH 指向 Oracle Java 8 启动器，`JAVA_HOME` 指向 JDK 8 路径；本轮版本命令在沙箱中未完成，已只结束本任务该探测进程，不据此声称具体更新号 |
| 可用候选 JDK | IntelliJ 自带 JBR 的 `release` 文件确认 17.0.7；未把它写入全局环境，尚未证明与待生成 Gradle 版本兼容 |
| Rust target | 隔离工具链仅安装 `x86_64-pc-windows-gnu`；没有 Android target |
| 现有实际初始化结果 | 前一阶段修复 Java 保留字标识后，`tauri android init --ci --skip-targets-install` 明确失败于 `Android SDK not found`；没有 APK |

## 官方来源与当前可见版本

- Android Studio 官方下载页当前列出 **Rabbit 2 / 2026.2.2**；Windows 命令行工具为 `commandlinetools-win-15859902_latest.zip`，压缩包约 **155.7 MB**，官方 SHA256 为 `90ae805d20434428bffcb699c290860f19bb5f66a67e6b330067e3de801fb04a`。这里只读取版本/校验值，没有下载包。[官方 Android Studio / Tools 下载页](https://developer.android.com/studio)
- NDK 官方页当前 LTS 为 **r30 / 30.0.16248370**，Windows 压缩包 **727,980,788 bytes**。这只是官方当前版本，不表示已选定为本项目兼容版本；须在生成工程时按 Gradle/Tauri 要求固定。[官方 NDK 下载页](https://developer.android.com/ndk/downloads)
- Tauri Android 前置条件包含 SDK Platform、Platform-Tools、Build-Tools、Command-line Tools、side-by-side NDK，以及相应 Rust Android targets。[Tauri Android 前置条件](https://v2.tauri.app/start/prerequisites/#android)
- JDK 应与实际 Android Gradle Plugin 要求匹配；不能因系统能运行 Java 8 就认为可构建当前安卓工程。[Android JDK 选择说明](https://developer.android.com/build/jdks)

## 需要但尚未执行的步骤

1. 用户批准后，选择官方 Android Studio 集成环境或官方命令行工具安装方式，并由用户处理相应许可。官方工具文档目前介绍 `android sdk`，同时保留 `sdkmanager` 的包管理说明；不要直接执行来源不明的一键安装脚本。[官方 SDK 管理工具说明](https://developer.android.com/tools/sdkmanager)
2. 生成项目后锁定 `compileSdk`、Build-Tools、NDK、Gradle/AGP 与 JDK 的兼容组合。当前没有生成 Android 工程，不能把官方最新版本直接冒充已测试组合。
3. 配置所选 SDK/NDK/JDK 的开发环境，补齐 `aarch64-linux-android`；其他 ABI 按目标设备和发行计划决定。编译用的 SDK/NDK 不等于设备最低系统要求。
4. 实际构建 APK，再验证 Android WebView、TLS/会话、流取消、文件导入、资料持久化和断网启动。模拟器镜像仅在采用模拟器验收时需要；当前没有真机/模拟器结果。

命令行工具和 NDK 的压缩包大小不代表完整安装占用，还需 SDK 平台、构建工具、展开文件及构建缓存。当前明确阻碍为缺少 SDK/NDK 和 Android target；不把手机宽度界面测试或 Windows Rust 编译当作 Android 构建通过。
