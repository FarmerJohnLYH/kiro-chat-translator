# Kiro Chat Translator 1.7.3

点击回复下方的「文/A」，原文保留在上方，译文按顺序向下展开。鼠标停在译文上时，滚轮也只滚动聊天区。翻译中再点可停止并收起，完成后可直接收起或展开。默认译为简体中文。设置中搜索 `kiroTranslate.targetLanguage` 切换目标语言，`kiroTranslate.buttonPosition` 调整左右位置。

**1.7.3**　Kiro 更新后，已允许自动适配的用户无需等翻译扩展发新版。即使脚本指纹变化，只要能唯一定位消息读取函数、回复操作栏和通信入口，扩展就会先备份原文件，再启用翻译。按通知点击「重新加载」即可试用。

**如果聊天或翻译异常**　点击通知的「回退本版」，或重载后点击状态栏的「回退 Kiro 翻译」。也可以按 `F1` 搜索「回退 Kiro 翻译适配」。回退恢复当前聊天组件的原始脚本，按提示重载后生效。当前版本不再自动适配，聊天组件下次更新时会重新尝试。要在同一版重试，请运行「启用原消息翻译按钮」。要长期停用并恢复原文件，请运行「还原聊天扩展文件」。

**从旧版升级**　看到适配完成提示后点「重新加载」。已打开的聊天窗口可能还在运行旧按钮。若译文仍挤在小框里，在聊天扩展所在窗口按 `F1` 运行「Kiro Translate · 启用原消息翻译按钮」，选择对应应用并按提示重新加载。已允许自动适配的受支持版本会自动检查和更新脚本。[查看修复前后对比与测试说明](docs/release-1.7.1.md)

## 一键安装第三方模型

默认的快速英中和多语翻译随扩展安装，断网也能用。想尝试本地大模型，建议先试 **Qwen3 4B**。可查看[各系统安装、启动和翻译的实测耗时](docs/release-1.7.0.md)。

1. 按 `F1`，运行 **Kiro Translate · 选择翻译模型**。也可以点「聊天翻译」顶部的模型名，或在设置中搜索 `kiroTranslate.translationProfile`。
2. 选择 **Qwen3 4B** 或 **Qwen3 8B**。扩展会检查 Ollama 和本地模型。已有且可用时直接试译。缺少组件时，确认提示中的安装位置和下载量，点 **一键安装**。
3. 通知和右下角状态栏会显示进度。扩展校验文件、导入模型，并用固定英文短句试译。出现 **已切换至 Qwen3** 后即可翻译新的英文回复，无需重启。

<details>
<summary>查看模型选择、安装和重试按钮的实测截图</summary>

下图来自 Linux code-server。SSH 和本地窗口会显示各自的安装位置。

![选择翻译模型](docs/assets/model-picker.png)

![一键安装通知](docs/assets/model-install.png)

点「稍后」后，从右下角重新打开安装提示。

![从状态栏重试](docs/assets/model-later.png)

可用内存不足时，先释放内存后重试，或直接选择其他模型。

![内存不足提示](docs/assets/memory-warning.png)

</details>

| 英译中模型 | 模型权重 | Windows x64 全新安装下载量 | Linux x64 全新安装下载量 | 建议可用磁盘 | 冷启动可用内存下限 |
|---|---:|---:|---:|---:|---:|
| Qwen3 4B | 2.62 GB | 4.41 GB | 4.35 GB | 9 GB | 3.5 GiB |
| Qwen3 8B | 5.23 GB | 7.01 GB | 6.95 GB | 17 GB | 6 GiB |

- **安装位置**跟随翻译扩展。SSH 窗口显示「SSH 远端」时，下载、推理和磁盘占用均在远端。显示「本机」时使用本机资源。
- **下载中仍可翻译**。点通知里的取消按钮，或点右下角进度再取消。稍后点状态栏「启用 Qwen3」或运行「检测或安装第三方翻译模型」即可重试。中断后尽量续传，服务器不支持时重新下载当前分片。内存不足时继续用内置翻译。
- **复用已有安装**。优先连接当前扩展宿主的 Ollama，支持已有的本地 Qwen3 4B / 8B GGUF。不会主动替换其他同名模型。找不到可用程序时，从 Ollama 官方 GitHub Release 下载固定版本，在扩展私有目录中解压，无需管理员权限。便携版以 CPU 推理为主，默认不安装 CUDA、ROCm 或 Vulkan 组件。
- **本地运行**。扩展启动的服务仅监听 `127.0.0.1:11434`，启用 Qwen 后可随扩展重启。关闭扩展时只停止本次由它启动的服务。模型存放在该用户的 Ollama 模型目录，改回内置翻译不会删除已下载模型。
- **系统与网络**。支持 Windows、Linux、macOS 的 x64 和 ARM64 安装包。需要系统 tar，旧版 Linux 扩展宿主还需 zstd。首次下载需要安装位置可访问 GitHub 及其发布附件域名。完全隔离的机器可用[离线导入包与分片](https://github.com/FarmerJohnLYH/kiro-chat-translator/blob/main/models/qwen3/README.md#断网导入)。

## 长回复与离线模型

受信任工作区中，最新英文回复的操作栏出现在视口附近、内容稳定 350 毫秒后，扩展会尝试在后台翻译。限 240–32768 个字符的英文为主的回复，默认目标为简体中文。点击前不展示译文。点击后立即显示已完成的内容，后续按句追加，完整缓存命中直接显示全文。切换目标语言或修改正文后，旧译文不会覆盖新请求。可在设置中关闭 `kiroTranslate.pretranslate`。

同时只保留一个预译任务。手动翻译优先，允许中断后台推理。完整预译结果仅在内存保留最多 5 分钟，翻译子进程最多缓存 512 条片段，空闲 15 分钟后释放。模型冷启动、内存不足、窗口失焦、聊天操作栏尚未加载或内容仍在变化时，点击可能需要等待。

`kiroTranslate.translationProfile` 的默认值为 `fast`，无需选择或配置。

| 选项 | 英文译为简体中文 | 其他方向 |
|---|---|---|
| fast | 内置 Bergamot，单路解码 | 内置 M2M100 |
| beam3 | 内置 Bergamot，三路候选搜索，部分句子更自然，耗时较高 | 内置 M2M100 |
| m2m | 内置 M2M100 418M | 内置 M2M100 |
| qwen4、qwen8 | 可选，按需安装或复用本地 qwen3:4b 或 qwen3:8b | 内置 M2M100 |

默认不访问网络，不需要密钥。只有用户在全局设置明确选择 Qwen 时，英中翻译才会把分句正文发送至扩展宿主的 `127.0.0.1:11434`，预译开启时包括点击前的正文。请仅使用可信的本地 Ollama 服务。只有在可信工作区点击「一键安装」后，扩展才会从 GitHub 下载缺失的程序或权重。下载安装不发送聊天内容。服务不可用时退回内置翻译，可在译完后悬停图标查看提示。

当扩展宿主可用内存不足时，暂停后台预译，英文译中文会优先切回轻量模型。其他方向没有可替代模型时显示内存提示。

完整 VSIX 包含两套本地权重，常用英文路径无需加载多语模型。拆分发行版通过商店依赖取得 M2M100 编码器，请保留该依赖。代码和数学表达式不参与翻译。语言识别、专业术语、数字、否定句仍可能出错，重要结论需核对原文。

安装后重载窗口。首次检测到新的聊天扩展时会询问是否允许自动适配。自动适配仅在受信任的工作区进行，会备份并修改安装端的聊天脚本，可能触发完整性提示。升级翻译扩展后会复核已授权的适配，旧版已适配且备份匹配时会更新按钮。在设置中搜索 `autoEnable` 可分别关闭。卸载前请运行「还原聊天扩展文件」。

Kiro IDE 和 Kiro for VS Code 可以按脚本结构兼容适配。结构无法匹配或存在多个候选位置时不会写入。回退前还会核对当前脚本和备份，遇到外部修改时不会覆盖文件。Kiro IDE 的提示中显示的是内置聊天组件版本，可能和 IDE 版本不同。Codex 和 Claude Code 仍只自动适配已核验的脚本。

自动适配失败时，右下角状态栏显示「⚠ 点击适配」。悬停查看原因，点击后确认备份与适配。多项失败时先选择扩展。成功后入口自动消失。

Remote SSH 请将扩展装到与聊天扩展相同的宿主。离线引擎在安装端运行，需要足够的运行内存。包含 Linux、Windows、macOS 的 x64 和 arm64 运行库。

## 商店安装与大小限制

Marketplace 版在主包中提供全部默认模型。Open VSX 上传时曾因压缩包超过 256 MiB 被拒。将 M2M100 编码器作为同一发布者的商店依赖后，主包仍约 267 MiB。移除当前 CPU 推理不用的两个 Windows DirectML 库后，主包约 249 MiB。安装主扩展时由客户端自动安装 `YuanhaoLiu.m2m100-418m-encoder`，无需手动选模型或连接 GitHub。安装完成后可断网使用。只拷贝 Open VSX 的主包到隔离机器会缺少编码器，完全离线部署请使用完整 VSIX。发布时需核对压缩包大小，并用空配置从商店安装后断网验证英中和多语翻译。

[Open VSX](https://open-vsx.org/extension/YuanhaoLiu/kiro-chat-translator) · [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=YuanhaoLiu.kiro-chat-translator)

## Build

Node.js 24 and Python 3 with onnx==1.17.0. Run `npm ci --ignore-scripts`, `node scripts/fetch-offline.js`, `npm run build`, `npm test`, then `npm run package`.

## 许可

本项目的代码和原创图标采用 [MIT 许可证](LICENSE.txt)。Mozilla 翻译模型及 Bergamot 组件适用 MPL-2.0。见 [来源和声明](models/enzh/NOTICE.txt)、[MPL 2.0](models/enzh/MPL-2.0.txt) 以及安装包中的 `offline/NOTICE.txt` 和 `dist/NOTICE.txt`。可选的 Qwen3 权重与模板沿用上游 Apache 2.0 许可，来源及许可见 `dist/NOTICE.txt`。便携版 Ollama 来自[官方发布页](https://github.com/ollama/ollama/releases/tag/v0.40.24)。本扩展独立开发，与 Kiro 官方无隶属关系。

## Open VSX 踩坑记录

### 464 MiB 的离线翻译扩展怎样做到一次安装

**Open VSX 1.5.3 只需安装 [Kiro Chat Translator](https://open-vsx.org/extension/YuanhaoLiu/kiro-chat-translator)。** 支持自动安装依赖的客户端会一并安装 [M2M100 418M Offline Encoder](https://open-vsx.org/extension/YuanhaoLiu/m2m100-418m-encoder)。扩展列表中出现两项是正常现象，请保留编码器。安装完成后，首次翻译也不需要访问 GitHub 或 Hugging Face。

以下是 1.5.3 的历史记录。当前版本的安装方式、包体大小和验证记录见上文。

### 为什么会超限

2026-12-19 发布时，`ovsx` 查询到本扩展的单个 VSIX 上限为 256 MiB（268,435,456 字节）。包含 M2M100 418M 量化模型和各平台运行库的完整包为 486,638,985 字节，发布工具在上传前就拒绝了它。排查时应看压缩后的 VSIX 大小和当前扩展的额度。

[Open VSX 支持为命名空间或扩展单独调整额度](https://github.com/EclipseFdn/open-vsx.org/issues/7864)。例如 Codex 申请过 1 GiB 额度，也按平台发布。实测 Codex 26.51215.41732 的 Windows x64 包约 452 MiB，Linux x64 包约 440 MiB。本项目的模型权重跨平台共用，仅编码器和解码器压缩后就约 399 MiB，按操作系统拆包仍会超限。

1.5.2 一度把 Open VSX 主包缩到约 63 MiB，但首次使用需要下载或导入模型。在隔离网络和 SSH 环境里，这会导致扩展装好了却无法翻译。

### 1.5.3 的解决办法

| 商店组件 | VSIX 大小 | 内容 |
| --- | ---: | --- |
| `YuanhaoLiu.kiro-chat-translator` 1.5.3 | 240.7 MiB | 翻译界面、推理运行库、分词器、解码器独有的权重 |
| `YuanhaoLiu.m2m100-418m-encoder` 1.0.0 | 223.5 MiB | 完整的量化 ONNX 编码器，包含与解码器共用的权重 |

先发布编码器并确认可以匿名下载，再在主扩展的 `package.json` 中声明 [extensionDependencies](https://code.visualstudio.com/api/references/extension-manifest)，最后发布主扩展。

```json
{
  "extensionDependencies": ["YuanhaoLiu.m2m100-418m-encoder"]
}
```

推理时从编码器读取两者共用的 112 MiB 权重，在内存中还原完整解码器并核对 SHA-256。总下载量仍约 464 MiB，保留原模型精度。首次安装需要能访问 Open VSX。完全断网部署时须预先备齐两个 VSIX，先装编码器再装主扩展。Remote SSH 下请确认两个组件都在运行翻译扩展的同一宿主上。

### 发布后如何验收

1. 检查[主包元数据](https://open-vsx.org/api/YuanhaoLiu/kiro-chat-translator/1.5.3)中的 `dependencies`，并从商店匿名下载两个包，对照发布原件核验 SHA-256。
2. 用空的用户目录和扩展目录，只安装主扩展。检查安装日志是否自动拉取编码器，随后验证本地真实翻译。
3. 同时检查客户端实际装到的版本。此次发布后，公开 API 已返回 1.5.3，但部分客户端查询仍命中 1.5.2。响应标有 `max-age=600`，也观察到超过 600 秒的旧响应。发布命令成功不能证明所有客户端已更新。

本次在隔离的 Linux Code Server 中，指定主 VSIX 后自动从 Open VSX 安装了编码器。两个包的下载校验均通过，使用已安装文件运行的 31 项回归测试全部通过。按商店 ID 在空目录中直接安装时，复测仍拿到 1.5.2。若遇到此情况，可从 [Open VSX 下载 1.5.3 主 VSIX](https://open-vsx.org/api/YuanhaoLiu/kiro-chat-translator/1.5.3/file/YuanhaoLiu.kiro-chat-translator-1.5.3.vsix)，在联网且支持依赖解析的客户端安装，编码器会自动拉取。
