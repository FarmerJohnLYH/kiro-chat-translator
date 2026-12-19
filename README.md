# Kiro Chat Translator 1.6.1

原消息下方点击「文/A」，译文边生成边显示。翻译中再点可停止并收起，完成后可直接收起或展开。更新后如提示已适配，请重载窗口。默认译为简体中文。设置中搜索 `kiroTranslate.targetLanguage` 切换目标语言，`kiroTranslate.buttonPosition` 调整左右位置。

## 可选的第三方英中模型

优先追求速度请保留默认的 `fast`。想试用本机大模型，建议先试 4B。下载下面任意一个导入包即可，脚本会从本仓库下载对应权重、校验并导入。默认翻译和多语回退都不依赖这些可选模型。

| 下载 | 权重下载量 | 建议可用磁盘 | 扩展设置 |
|---|---:|---:|---|
| [Qwen3 4B 导入包](https://github.com/FarmerJohnLYH/kiro-chat-translator/releases/download/offline-qwen3-v1/qwen3-4b-installer.zip) | 2.62 GB | 9 GB | `qwen4` |
| [Qwen3 8B 导入包](https://github.com/FarmerJohnLYH/kiro-chat-translator/releases/download/offline-qwen3-v1/qwen3-8b-installer.zip) | 5.23 GB | 17 GB | `qwen8` |

1. 在运行翻译扩展的机器上安装并启动 [Ollama](https://ollama.com/download)。如果扩展安装在 SSH 远端，就在那台 Linux 机器上操作。
2. 完整解压 ZIP。Windows 双击 `Import.cmd`。macOS 和 Linux 在解压目录执行 `bash Import.command`。脚本不会覆盖已有的不同权重。
3. 等导入成功后，在 Kiro 或 VS Code 设置中搜索 `kiroTranslate.translationProfile`，选择表中的值。点击英文回复下方的翻译图标即可使用。

ZIP 只含导入工具和校验清单。网络隔离环境可在联网机器上先下载相应分片。详见[离线安装、实测译文与耗时](models/qwen3/README.md)及 [GitHub 模型发布页](https://github.com/FarmerJohnLYH/kiro-chat-translator/releases/tag/offline-qwen3-v1)。

## 长回复与离线模型

受信任工作区中，最新英文回复的操作栏出现在视口附近、内容稳定 350 毫秒后，扩展会尝试在后台翻译。限 240–32768 个字符的英文为主的回复，默认目标为简体中文。点击前不展示译文。点击后立即显示已完成的内容，后续按句追加，完整缓存命中直接显示全文。切换目标语言或修改正文后，旧译文不会覆盖新请求。可在设置中关闭 `kiroTranslate.pretranslate`。

同时只保留一个预译任务。手动翻译优先，允许中断后台推理。完整预译结果仅在内存保留最多 5 分钟，翻译子进程最多缓存 512 条片段，空闲 15 分钟后释放。模型冷启动、内存不足、窗口失焦、聊天操作栏尚未加载或内容仍在变化时，点击可能需要等待。

`kiroTranslate.translationProfile` 的默认值为 `fast`，无需选择或配置。

| 选项 | 英文译为简体中文 | 其他方向 |
|---|---|---|
| fast | 内置 Bergamot，单路解码 | 内置 M2M100 |
| beam3 | 内置 Bergamot，三路候选搜索，部分句子更自然，耗时较高 | 内置 M2M100 |
| m2m | 内置 M2M100 418M | 内置 M2M100 |
| qwen4、qwen8 | 可选，本地 Ollama 中已有的 qwen3:4b 或 qwen3:8b | 内置 M2M100 |

默认不访问网络，不需要密钥。只有用户在全局设置明确选择 Qwen 时，英中翻译才会把分句正文发送至扩展宿主的 `127.0.0.1:11434`，预译开启时包括点击前的正文。请仅使用可信的本地 Ollama 服务。不会自动下载 Qwen 权重。服务不可用时退回内置翻译，可在译完后悬停图标查看提示。

当扩展宿主可用内存不足时，暂停后台预译，英文译中文会优先切回轻量模型。其他方向没有可替代模型时显示内存提示。

完整 VSIX 包含两套本地权重，常用英文路径无需加载多语模型。拆分发行版通过商店依赖取得 M2M100 编码器，请保留该依赖。代码和数学表达式不参与翻译。语言识别、专业术语、数字、否定句仍可能出错，重要结论需核对原文。

安装后重载窗口。首次检测到新的聊天扩展时会询问是否允许自动适配。已核验 Kiro IDE 1.7.54 的 Linux x64 桌面与远端脚本、Kiro for VS Code 1.7.61、Codex 26.51215.41732、Claude Code 2.1.353。每个扩展分别备份。升级翻译扩展后会复核已获授权的适配。自动适配会备份并修改本地聊天脚本，可能触发完整性提示。旧版已适配且备份匹配时会更新按钮。首次适配后下次打开窗口生效。设置中搜索 autoEnable 可分别关闭。长译文随对话自然展开，不使用独立的纵向滚动条。卸载前请运行「还原聊天扩展文件」。未验证的版本或只读环境可能无法适配。

自动适配失败时，右下角状态栏显示「⚠ 点击适配」。悬停查看原因，点击后确认备份与适配。多项失败时先选择扩展。成功后入口自动消失。

Remote SSH 请将扩展装到与聊天扩展相同的宿主。离线引擎在安装端运行，需要足够的运行内存。包含 Linux、Windows、macOS 的 x64 和 arm64 运行库。

## 商店安装与大小限制

Marketplace 版在主包中提供全部默认模型。Open VSX 上传时曾因压缩包超过 256 MiB 被拒。将 M2M100 编码器作为同一发布者的商店依赖后，主包仍约 267 MiB。移除当前 CPU 推理不用的两个 Windows DirectML 库后，主包约 249 MiB。安装主扩展时由客户端自动安装 `YuanhaoLiu.m2m100-418m-encoder`，无需手动选模型或连接 GitHub。安装完成后可断网使用。只拷贝 Open VSX 的主包到隔离机器会缺少编码器，完全离线部署请使用完整 VSIX。发布时需核对压缩包大小，并用空配置从商店安装后断网验证英中和多语翻译。

[Open VSX](https://open-vsx.org/extension/YuanhaoLiu/kiro-chat-translator) · [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=YuanhaoLiu.kiro-chat-translator)

## Build

Node.js 24 and Python 3 with onnx==1.17.0. Run `npm ci --ignore-scripts`, `node scripts/fetch-offline.js`, `npm run build`, `npm test`, then `npm run package`.

## 许可

本项目的代码和原创图标采用 [MIT 许可证](LICENSE.txt)。Mozilla 翻译模型及 Bergamot 组件适用 MPL-2.0。见 [来源和声明](models/enzh/NOTICE.txt)、[MPL 2.0](models/enzh/MPL-2.0.txt) 以及安装包中的 `offline/NOTICE.txt` 和 `dist/NOTICE.txt`。本扩展独立开发，与 Kiro 官方无隶属关系。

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
