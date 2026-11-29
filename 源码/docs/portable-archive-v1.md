# Transight Open 资料包 v1

Windows 和 Android 原生应用各导出一个 `Transight-Open-*.zip`。文件包含书籍和 PDF 的原始内容，以及阅读记录、批注、词句收藏、词典、主题、已保存的 AI 成果和本地用量账本。模型设置可随包迁移，目标设备重新填写 API Key。用户可以将资料包恢复为新资料库，或合并进当前资料库。合并遇到相同书籍或文献时，用户可保留本机进度或采用资料包进度。

## ZIP64 结构

所有整数按小端编码。使用单盘 ZIP64、UTF-8 名称、STORE 模式、CRC-32 和带签名的 24 字节 ZIP64 数据描述符。按本地文件头顺序排列中央目录。条目使用 ZIP64 扩展中的 64 位长度和偏移，ZIP64 结束记录和定位记录后接无注释的普通结束记录。读取器接受该格式的 ZIP64 子集。其他工具可以读取资料包，重新压缩后不能保证仍可导入 Transight。[ZIP 格式规范](https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT)

条目路径由应用生成并区分大小写。

- `records/<索引>.json` 存放结构记录。独立二进制记录用同索引的 `.bin`。
- `attachments/<索引>.bin` 存放结构记录引用的附件。
- `manifest.json` 采用 UTF-8 JSON，含 `format: "transight-local-open"`、`formatVersion: 1`、`schemaVersion: 1`、`textOffsets: "utf16"`、毫秒时间戳 `createdAt`、`records` 和 `attachments`。索引从 0 开始。
- `manifest.sha256` 是清单字节的 64 个小写十六进制字符。

记录描述符包含 `key`、`entry` 和 `binary`。其中 `entry` 和附件描述符包含 `name`、字节数 `size`、`sha256` 和可选 MIME `type`。每个附件索引恰好引用一次。记录键是数据命名空间，由导入器的白名单校验，不作为路径使用。所有文件的 SHA-256 都要通过校验后才提交资料库。

结构记录的 JSON 值可以是 `null`、布尔值、有限数值或字符串。对象、数组和特殊值用显式标签表示。

| 标签 | 其他字段 | 值 |
| --- | --- | --- |
| `object` | `entries` | 字段名和值组成的二元组列表，字段名不可重复 |
| `array` | `items` | 结构记录的值列表 |
| `undefined` | 无 | 缺省字段 |
| `date` | `value` | ISO 日期字符串 |
| `blob` | `index` | MIME 类型来自附件描述符的字节流 |
| `bytes` | `index` | 字节数组 |
| `buffer` | `index` | 二进制缓冲区 |
| `text` | `index` | UTF-8 JSON 字符串附件 |

## 位置和容量

文字范围以 UTF-16 码元计数，从第 0 章和第 0 段开始。中英文批注保留内容版本和引用原文；书签定位到章、段和字符偏移。英文批注使用 english:annotations:<bookId> 记录，与中文一致保存高亮颜色、笔记和起止原文锚点。英文阅读位置以 paragraph/offset 为准，page/pageCount 仅为当次排版信息，重新布局后会更新。英文词句收藏保留书籍 ID、起止偏移、上下文和释义。PDF ID 由完整原文件 SHA-256 派生。页码从 1 开始，高亮和图像位置使用页面归一化矩形。读者设置与内容锚点可迁移，接收设备按自己的窗口尺寸和缩放重新布局。

当前 Windows 文件桥的单包上限为 32 GiB，ZIP64 目录最多 250,000 个条目和 64 MiB，资料清单最多 64 MiB，单条 JSON 最多 16 MiB。当前应用读取原生文件时使用临时文件空间。合并时先逐条校验，再按记录写入磁盘暂存，最后一次性发布。原始书籍及二进制附件按流处理。单条内容记录仍按其体积占用内存。

包含英文批注的新资料包请使用 Transight Open 1.0.2 或更新版本导入；1.0.2 仍可导入 1.0.0/1.0.1 无服务器版的资料包。字词释义与中文内容梳理缓存使用已有 assist:result: 前缀随包携带，API Key 不随包导出。

新版只识别自身的格式和版本。遇到其他格式、缺少原文件或损坏的包，会在提交之前报错。Windows 和 Android 使用同一容器和数据定义。

## 测试样本

`scripts/fixtures/transight-open-v1.zip` 是可重复生成的合成样本，包含 21 条记录。英语书架有《Sample》，单词本有单词 Book 和释义“书”。中文书架有正文“读书测试。”和绿色标注“读书”，笔记为“本地笔记”。科研书架有一页《Synthetic》PDF、粉色高亮和笔记。样本还包含本地词典、OCR、翻译、阅读草稿、皮肤设置和一条用量未知的历史尝试。

在源码目录运行以下测试。

```powershell
node scripts/test-local-backup-policy.mjs
node scripts/test-local-backup-archive.mjs
node scripts/test-local-backup-zip64.mjs --large
```

运行 `node scripts/test-local-backup-archive.mjs --fixture` 重新生成该样本。大包测试写入超过 4 GiB 的临时 ZIP64 文件，并通过 Windows 文件范围读取和 Edge 文件切片检查偏移。端到端原生对话框测试使用自己的隔离资料目录。
