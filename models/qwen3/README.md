# Qwen3 已验证模型 · Kiro Chat Translator

**1.7.0 起可以直接在扩展中安装。** 在可信工作区按 `F1`，运行「选择翻译模型」，选择 Qwen3 后点「一键安装」。已有本地模型会先试译。扩展自行下载时使用本目录清单校验权重，安装期间可继续使用内置翻译。详见[一键安装说明](../../README.md#一键安装第三方模型)和[跨平台安装与翻译实测](../../docs/release-1.7.0.md)。

## 手动导入与旧版本

优先追求速度请保留默认的 `fast`。想试用本机大模型，建议先试 4B。下载下面任意一个导入包即可，脚本会从本仓库下载对应权重、校验并导入。默认翻译和多语回退都不依赖这些可选模型。

| 下载 | 权重下载量 | 建议可用磁盘 | 扩展设置 |
|---|---:|---:|---|
| [Qwen3 4B 导入包](https://github.com/FarmerJohnLYH/kiro-chat-translator/releases/download/offline-qwen3-v1/qwen3-4b-installer.zip) | 2.62 GB | 9 GB | `qwen4` |
| [Qwen3 8B 导入包](https://github.com/FarmerJohnLYH/kiro-chat-translator/releases/download/offline-qwen3-v1/qwen3-8b-installer.zip) | 5.23 GB | 17 GB | `qwen8` |

1. 在运行翻译扩展的机器上安装并启动 [Ollama](https://ollama.com/download)。如果扩展安装在 SSH 远端，就在那台 Linux 机器上操作。
2. 完整解压 ZIP。Windows 双击 `Import.cmd`。macOS 和 Linux 在解压目录执行 `bash Import.command`。脚本不会覆盖已有的不同权重。
3. 等导入成功后，在 Kiro 或 VS Code 设置中搜索 `kiroTranslate.translationProfile`，选择表中的值。点击英文回复下方的翻译图标即可使用。

ZIP 只含导入工具和校验清单。网络隔离环境可在联网机器上先下载相应分片。

## 断网导入

先准备好可在目标机器上运行的 Ollama。本地模型服务使用 `127.0.0.1:11434`。如果使用 SSH，翻译扩展与模型服务应当在同一台主机上。

在联网机器下载选定模型的 ZIP 以及该行的全部分片。把文件带到目标机器，解压 ZIP，把分片放到与 `Import.cmd`、`Import.command` 同一个目录。保留文件原名，按上面的第二步执行。所有分片在本地时，脚本不访问 GitHub。缺少分片时，脚本默认尝试下载，可以设置环境变量 `KT_OFFLINE=1` 强制禁止下载。

| 版本 | 全部分片 | 校验清单 |
|---|---|---|
| 4B | [分片 1](https://github.com/FarmerJohnLYH/kiro-chat-translator/releases/download/offline-qwen3-v1/qwen3-4b-q4_k_m.gguf.part001) · [分片 2](https://github.com/FarmerJohnLYH/kiro-chat-translator/releases/download/offline-qwen3-v1/qwen3-4b-q4_k_m.gguf.part002) | [SHA-256](qwen3-4b-manifest.json) |
| 8B | [分片 1](https://github.com/FarmerJohnLYH/kiro-chat-translator/releases/download/offline-qwen3-v1/qwen3-8b-q4_k_m.gguf.part001) · [分片 2](https://github.com/FarmerJohnLYH/kiro-chat-translator/releases/download/offline-qwen3-v1/qwen3-8b-q4_k_m.gguf.part002) · [分片 3](https://github.com/FarmerJohnLYH/kiro-chat-translator/releases/download/offline-qwen3-v1/qwen3-8b-q4_k_m.gguf.part003) | [SHA-256](qwen3-8b-manifest.json) |

GitHub 对每个发布附件[要求小于 2 GiB](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases)。这里按原始字节拆分，合并后与上游 GGUF 的 SHA-256 完全相同。不要直接把单个分片导入 Ollama。

## 确认使用了哪个模型

- 导入成功后运行 `ollama list`，查看 `qwen3:4b` 或 `qwen3:8b`。翻译一条新英文回复后执行 `ollama ps`，检查刚刚运行的模型。短语和已缓存译文可能不会触发推理。
- 如果提示同名冲突，安装器会保留原有模型并退出。可先了解原有模型的用途，再决定是否自行备份或更名。
- 选择 Qwen 后，英文原文会发给本机 Ollama。开启预译时会在点击前发送。内存不足或本地服务不可用时，扩展可能自动回退到内置英中模型，悬停翻译按钮可查看提示。选择 `fast` 即可恢复默认。
- 如果导入时校验失败，请对照清单核对分片名和文件大小，重新下载出错的分片。网络受限时用上面的离线步骤。

## 测试结果

[公开下载实测](https://github.com/FarmerJohnLYH/kiro-chat-translator/actions/runs/50482009278)覆盖四个全新环境。每次只预取导入包和独立校验清单，在空模型目录运行导入脚本。脚本从本仓库公开发布页自动取得权重分片，完成合并、校验和创建模型。再次执行会识别同一份权重并保留已有配置。最后用扩展的本机接口运行四组真实翻译。

| 操作系统 | 模型 | 自动下载、首次导入、重复导入 | 实译 | 九句代码评审首段 / 全文 |
|---|---|---|---|---|
| Windows x64 | 4B | 通过 | 4/4 | 0.86 s / 18.03 s |
| Windows x64 | 8B | 通过 | 4/4 | 0.72 s / 40.48 s |
| Linux x64 | 4B | 通过 | 4/4 | 1.15 s / 23.14 s |
| Linux x64 | 8B | 通过 | 4/4 | 0.76 s / 19.69 s |

以上为导入后复测的单次结果。各测试机的处理器与负载不同。4/4 表示这四个样例均满足流式输出和指定语义检查。更长的文本、其他术语及不同运行环境可能出现不同结果。

在全新 Windows 环境下载 4B 分片、全新 Linux 环境下载 8B 分片，分别用安装器离线导入、重复导入及调用实际模型。两套测试都已通过。[查看导入记录](https://github.com/FarmerJohnLYH/kiro-chat-translator/actions/runs/50481675505)。macOS 已通过模拟导入回归，未实测完整模型。

### 扩展 1.6.1 正式推理进程

另一次测试使用 [Ollama 0.40.24](https://github.com/ollama/ollama/releases/tag/v0.40.24) 在两台 4 vCPU、约 16 GB 内存的 Linux x64 测试机运行。4B 测试机使用 AMD EPYC 9V74，8B 使用 Intel Xeon Platinum 8573C。每个模型先跑接口，再跑从 Open VSX 1.6.1 原件中提取的推理进程。验证模型标识、分段流式输出及关键语义。遇到内置回退或截断即判失败。

时间单位为秒，每格依次为首次出现中文和全文结束。下面列的是已加载模型的推理进程耗时，未计 IDE 绘制。机器不同，单次样例结果不代表统一跑分，也不能证明 8B 一定更准。

| 1.6.1 推理进程 | Qwen3 4B | Qwen3 8B |
|---|---:|---:|
| 失败与跳过的用例 | 0.93 / 2.02 | 1.13 / 4.76 |
| 网络中断的否定句 | 0.73 / 1.46 | 1.00 / 3.52 |
| 16 kHz 单声道与 48 kHz 立体声 | 1.04 / 2.38 | 1.19 / 5.95 |
| 九句代码评审 | 0.76 / 16.17 | 1.04 / 43.10 |

模型首次装载会更久。举例来说，第一次调用 4B 测试短句，首段包含模型加载耗时，约 4.82 秒。长文追求实时显示时优先用内置快速档。

[4B 逐句报告](qwen3-4b-tests.json) · [8B 逐句报告](qwen3-8b-tests.json) · [真实推理工作流](https://github.com/FarmerJohnLYH/kiro-chat-translator/actions/runs/50481209311) · [导入工具跨平台回归](https://github.com/FarmerJohnLYH/kiro-chat-translator/actions/runs/50481441534)

<details>
<summary>失败项计数 · 展开对照</summary>

**英文原文**

The test suite finished with two failures and one skipped test.

**qwen3:4b**

测试套件完成，有两项失败和一个跳过测试。

**qwen3:8b**

测试套件结束时有两个失败和一个跳过的测试。

</details>

<details>
<summary>否定句 · 展开对照</summary>

**英文原文**

The log contains no evidence of a network outage.

**qwen3:4b**

日志中没有网络中断的证据。

**qwen3:8b**

日志中没有网络中断的证据。

</details>

<details>
<summary>音频采样率 · 展开对照</summary>

**英文原文**

The device supports mono audio at 16 kHz and stereo audio at 48 kHz.

**qwen3:4b**

该设备支持16 kHz单声道音频和48 kHz立体声音频。

**qwen3:8b**

该设备支持16 kHz单声道音频和48 kHz立体声音频。

</details>

<details>
<summary>长回答 · 展开对照</summary>

**英文原文**

The test failed because the process exited before writing its output. I changed the test to wait for the final message instead of using a fixed delay. The change does not affect the production code. To verify the fix, I ran the test twenty times on Linux and Windows. All twenty runs passed on Linux. Two runs failed on Windows when the temporary directory contained spaces. I recommend keeping the original timeout until we understand the remaining failures. Do not merge this change into the release branch yet. The next step is to collect the complete command line and compare the arguments passed to the child process.

**qwen3:4b**

测试失败，因为进程在写出输出之前就退出了。 我将测试改为等待最后一条消息，而不是使用固定延迟。 该更改不影响生产代码。 为验证修复效果，我在Linux和Windows上各运行了二十次测试。 所有二十次运行都在Linux上通过。 在临时目录包含空格时，两个运行在Windows上失败。 我建议在我们理解剩余失败之前保持原来的超时。 不要将此更改合并到发布分支中。 下一步是收集完整的命令行并比较传递给子进程的参数。

**qwen3:8b**

测试失败是因为进程在写入输出之前已经退出。 我把测试改为等待最终消息，而不是使用固定延迟。 该更改不会影响生产代码。 为了验证修复效果，我在Linux和Windows系统上各运行了测试二十次。 所有二十次运行在Linux上都通过了。 两个运行在Windows系统上失败，当临时目录包含空格时。 我建议在我们了解剩余故障之前保持原始超时设置。 不要将此更改合并到发布分支中。 下一步是收集完整的命令行，并比较传递给子进程的参数。

</details>


## 来源和许可

原模型由 Qwen Team 发布，权重、模板、默认参数和许可证来自 Ollama 模型库的 [Qwen3 4B Q4_K_M](https://ollama.com/library/qwen3:4b-q4_K_M) 和 [Qwen3 8B Q4_K_M](https://ollama.com/library/qwen3:8b-q4_K_M)。工具把两个明确指定的量化版本分别导入为扩展支持的本地名称。上游未指定量化方式的同名标签可能指向不同权重。

模型按 [Apache License 2.0](../../scripts/qwen/LICENSE.txt) 分发。另见[来源声明](../../scripts/qwen/ATTRIBUTION.txt)、[上游文件校验清单](../../scripts/qwen/pins.json)、[导入工具源码](../../scripts/qwen/importer)和[验证脚本](../../scripts/qwen/verify-ollama.cjs)。
