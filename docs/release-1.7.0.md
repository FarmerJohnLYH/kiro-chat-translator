# 1.7.0 一键安装与离线翻译验收

[使用方法和界面截图](../README.md#一键安装第三方模型) · [受测代码](https://github.com/FarmerJohnLYH/kiro-chat-translator/tree/981a39e2968c18486eca73b5c96209bdc5b3e3e1) · [下载与推理日志](https://github.com/FarmerJohnLYH/kiro-chat-translator/actions/runs/50486375838)

## 从未安装 Ollama 到第一条译文

每个测试环境使用独立的空目录。通过设置变更选择 Qwen3，模拟点击一次安装按钮，检查下载进度、实际导入结果和引擎切换。使用打包后的扩展、真实 GitHub 发布附件、Ollama 和 Q4_K_M 权重。VS Code 的通知、设置与视图接口由测试程序模拟。若发生内置翻译回退，该组测试即失败。

| 运行环境 | 模型 | 首装至切换 | 重启至就绪 | 首段译文 | 完整译文 |
|---|---|---:|---:|---:|---:|
| [Ubuntu 24.04 · SSH](https://github.com/FarmerJohnLYH/kiro-chat-translator/actions/runs/50486375838/job/155779217743) | 4B | 33 s | 7 s | 1515 ms | 3291 ms |
| [Ubuntu 24.04 · SSH](https://github.com/FarmerJohnLYH/kiro-chat-translator/actions/runs/50486375838/job/155779217988) | 8B | 65 s | 6 s | 1058 ms | 3109 ms |
| [Windows Server 2025](https://github.com/FarmerJohnLYH/kiro-chat-translator/actions/runs/50486375838/job/155779217994) | 4B | 36 s | 3 s | 512 ms | 1544 ms |
| [Windows Server 2025](https://github.com/FarmerJohnLYH/kiro-chat-translator/actions/runs/50486375838/job/155779217896) | 8B | 63 s | 8 s | 1449 ms | 3900 ms |
| [macOS 15 · Intel](https://github.com/FarmerJohnLYH/kiro-chat-translator/actions/runs/50486375838/job/155779217970) | 4B | 118 s | 27 s | 6083 ms | 16814 ms |
| [macOS 15 · Intel](https://github.com/FarmerJohnLYH/kiro-chat-translator/actions/runs/50486375838/job/155779217971) | 8B | 241 s | 38 s | 6798 ms | 15136 ms |

首装耗时含下载、解压、校验、导入和固定短句试译。重启耗时从全新扩展进程启动开始，重新启动 Ollama 并试译。计时取整至秒。最后两列是安装成功后，调用扩展处理下方短消息的实测值，含代码和公式保留检查。每格为单次观测。托管机的 CPU、磁盘和网络各不相同，不能用不同机器上的这组单次耗时推断 4B 和 8B 的速度排名。

> The device supports mono audio at 16 kHz and stereo audio at 48 kHz.
>
> `sample_rate` $x^2$

Linux 由真实 OpenSSH 回环连接启动。第二次启动在只保留回环网卡的网络命名空间进行。其余系统的复用测试检查扩展发出的外部 HTTP 请求数。成功组的重启均为 0 次。以上机器均为 x64。ARM64 的下载地址和校验值已固定，7 GiB 的 Apple Silicon 测试机曾触发内存保护，未完成 ARM64 端到端推理验收。

用于检查测试状态和数量的另一条固定消息为 “The test suite finished with two failures and one skipped test.”。4B 返回“测试套件完成，有两项失败和一个跳过测试。”，8B 返回“测试套件结束时有两个失败和一个跳过的测试。”。两者都保留了失败与跳过的数量，中文表达仍有改进空间。这两条短句不足以评估所有技术文本的翻译质量。

## 交互与失败恢复

- 在 Linux code-server 的真实编辑器界面按 F1 选择模型。内存不足时验证了提示、重试和改选，选择 4B 后验证「一键安装」「稍后」及右下角重新打开提示。这里没有下载权重，完整下载由上面的托管测试单独验证。
- 115 项自动化测试通过，其中 98 项在禁网下复跑通过。其余测试使用回环 HTTP 服务，模拟 Ollama 的别名冲突、导入中断和丢失响应。使用分片校验、总哈希和本地模型检查，避免重复下载或误切换。
- 测试期间曾在同时压缩两个 VSIX 时遇到多语进程终止。分开执行后，普通和断网回归均通过。低内存保护会尽量回退，操作系统仍可能终止进程。
- 用 SSH 在隔离 Linux 环境运行 Kiro Server 1.7.54，安装完整 VSIX 后断网运行 107 条内置翻译，与 1.6.1 的渲染结果逐条相同。85 条短样本的中位数为 42 ms，P95 为 104 ms，最大 377 ms。长样本首段 28 ms、全文 3.28 s。Kiro 远端聊天文件另测了备份、重连、还原和不兼容版本保护。此处使用隔离环境中的回环 SSH，未验证跨机器网络或独立虚拟机的原生图形界面。

## 商店发行包

| 版本 | 字节数 | 上传文件 SHA-256 |
|---|---:|---|
| Marketplace 完整版 1.7.0 | 514,307,124 | `17b622a56531f70f9fe2b2c88199bedba71ea5600b37215df91bb136bf12f1b9` |
| Open VSX 主扩展 1.7.0 | 261,433,129 | `8bae5375177bf0164511f1d2ec49031ab6869fa9dcd2403020499e9aaefa3af2` |

两个版本的扩展入口、翻译进程和按钮脚本逐字节相同。Open VSX 主包通过商店依赖安装编码器，并省去两个 Windows CPU 推理不用的 DirectML 库。可选的 Qwen3 模型均在用户确认后按需下载。

### Open VSX 实装

在隔离环境中通过 OpenSSH 启动 Kiro Server 1.7.54，使用全新用户目录，仅执行 `kiro-server --install-extension YuanhaoLiu.kiro-chat-translator`。客户端直接取到 1.7.0，并自动安装多语编码器 1.0.0。下载及安装共 184.47 秒。两个包均通过签名和 SHA-256 验证，主扩展 65 个文件与发行包一致，核对时排除了客户端写入的安装元数据。

断开外部网络，复用 Kiro 自带的 Node.js 24.22.1 和从商店安装的文件运行 107 条内置翻译，没有缺失、回退或基线差异。85 条短样本的中位数为 44 ms，P95 为 104 ms，最大 431 ms。5,001 字符的长样本首段 27 ms，全文 3,279 ms，共 58 次更新。这是内置快速英中的结果，未启用可选 Qwen。

### Visual Studio Marketplace 实装

北京时间 2026 年 12 月 19 日 21:00，匿名扩展查询已返回 1.7.0。全新 VS Code Server 环境按扩展 ID 安装，未指定版本。微软签名验证通过，公开下载包与上表完整版的大小、SHA-256 一致。68 个安装文件全部匹配，核对时排除了客户端写入的安装元数据。完整包包含英中和多语模型，不依赖额外的编码器扩展。

- 禁网后验证了英文、日文、代码、公式、长文流式输出和预译重放。另用 code-server 1.151.0 的真实扩展宿主加载商店安装文件，长文首段 34 ms、全文 3,645 ms、58 次更新。另一条命中预译的回复用时 1 ms。日文冷启动用了 9,059 ms。
- 在隔离测试网页视图里，预译完成后点击翻译按钮，214 ms 后看到完整结果。检查了代码、数学公式、无纵向滚动条以及收起和重新展开。此处使用测试消息组件，未连接真实的 Kiro、Codex 或 Claude 账户。
- 模型选择器列出三种内置模式和两种第三方模型。宿主仅有 2.6 GiB 可用内存时，选择 4B 后提示释放内存或改选模型，继续使用内置翻译。释放内存后重新打开选择器，扩展检测到缺少 Ollama 和 4B，显示「一键安装」「稍后」以及预计下载量和磁盘空间。选择「稍后」未触发下载。

## 复测

在仓库的 Actions 中选择 **Verify one-click Ollama setup**，选取系统和模型大小后运行。每个组合需要约 2.82 到 7.01 GB 的外部下载。下载测试独立触发，常规 npm test 不会自动下载 Qwen。
