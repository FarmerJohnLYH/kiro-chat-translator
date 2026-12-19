<img src="https://raw.githubusercontent.com/FarmerJohnLYH/kiro-chat-translator/main/media/icon.png" width="96" height="96" alt="Kiro Chat Translator">

# Kiro Chat Translator · 中文翻译

[Open VSX](https://open-vsx.org/extension/YuanhaoLiu/kiro-chat-translator) · [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=YuanhaoLiu.kiro-chat-translator) · [GitHub](https://github.com/FarmerJohnLYH/kiro-chat-translator)

> Open VSX 1.5.3 的安装方式见 [Open VSX 踩坑记录](#open-vsx-踩坑记录)。

在 Kiro 右侧聊天标题栏点击 **文 / A** 图标，当前会话最近一条回复的中文译文会在原聊天下方展开。默认使用内置离线英译简中模型，无需登录或密钥。

## VS Code 聊天扩展

在 **Codex** 或 **Claude Code** 的聊天侧栏或聊天编辑器标题栏点击翻译图标。也可在命令面板搜索「翻译 Codex 回复」或「翻译 Claude Code 回复」。仅有一条记录时直接翻译，多条时按时间倒序选择。**Kiro for VS Code** 与 Kiro IDE 共用下方入口。

仅匹配工作目录与打开的项目根目录一致的本地记录。读取 ~/.codex/sessions 或 ~/.claude/projects，支持 CODEX_HOME 和 CLAUDE_CONFIG_DIR。最多检查 500 个候选文件，每份读取末尾 2 MiB，最多显示 100 条。SSH 下请把翻译扩展安装在会话所在的远端工作区。云端、WSL 路径不匹配或无记录时，复制完整回复后运行「翻译剪贴板」。

## 安装与使用

1. 在 Kiro 扩展商店搜索 `YuanhaoLiu.kiro-chat-translator` 并安装。若要离线安装，按 Ctrl+Shift+P，macOS 按 Cmd+Shift+P，运行 `Extensions: Install from VSIX...`，选择安装包。
2. 等待 Kiro 回复结束。点击右侧聊天标题栏的翻译图标，或运行 **Kiro Translate: 翻译最新回复**。
3. 在 **中文 / 原文 / 对照** 之间切换。拖动分隔线调整高度，点击“中文翻译”折叠。点击历史图标或会话标题可选其他回复。

能辨认当前会话时可直接翻译。多条会话却无法确认当前标签时，插件会列出本项目的回复供选择。刚切换标签时，Kiro 的焦点记录可能稍有延迟，可核对译文上方的标题和时间。

若当前版本未提供会话记录、使用云端会话，或在其他 VS Code 环境中，可先用 Kiro 自带的复制按钮复制回复全文，再运行 **Kiro Translate: 翻译剪贴板中的 Markdown**。仅在执行此命令时读取剪贴板。复制网页里的选区可能丢失格式和公式源码。

## 换模型与效果排序

点击译文右上角的模型名，选择后重译当前回复。也可以在命令面板运行 **Kiro Translate: 选择翻译模型**，仅更改后续翻译。输入“在线”“本地”“内置”或模型名来筛选。

| 使用场景 | 选择 |
| --- | --- |
| 断网，未部署其他模型 | 默认的 **离线英译中**。随包提供 Mozilla Bergamot 英译简中模型 |
| 在本机或虚拟机上跑大模型 | **Qingqiu-MT 9B**、**Hy-MT3** 走本地兼容服务。**TranslateGemma**、**Gemma 4**、**Qwen** 走 Ollama。需先在扩展运行端备好权重并启动服务 |
| 可使用在线模型 | Gemini、DeepSeek、GPT、Qwen-MT、Google Cloud Translation、DeepL。选择时按提示设置该服务的 API 密钥 |
| 已部署其他模型 | 使用 **自选 Ollama** 或 **自选模型**。后者兼容原有 OpenAI 接口配置 |

默认顺序参考英译简中的公开评测。WMT26 组按人工评测分数从高到低排列。其他系列在各自组内比较，缺少可比分数的服务单独列出。[查看模型分数、接口和部署方法](https://github.com/FarmerJohnLYH/kiro-chat-translator/blob/main/docs/models.md)

<img src="https://raw.githubusercontent.com/FarmerJohnLYH/kiro-chat-translator/main/docs/assets/models.png" width="602" alt="模型列表按同一评测的得分排序">

要直接比较已配置的模型，运行 **Kiro Translate: 实测模型翻译效果**，勾选模型。插件仅翻译 10 句固定工程英文，在线测评需单独确认并可能产生费用。完成后列表优先按关键事实通过数从高到低排列。打开“输出 → Kiro 翻译测评”核对每句译文。可在模型列表末尾清除实测排序。

## 无公网环境与 SSH

VSIX 已包含英译简中模型、WASM 引擎、KaTeX 和全部字体。直接传输安装包即可，无需 npm、Python、GPU、API 密钥或首次下载。默认 Provider 为 offline。以下无额外依赖的说明适用于内置模型。安装后运行 **Kiro Translate: 离线自检**，它会用内置的音频技术示例验证模型、三处公式和行内代码。此命令不读取聊天，即使设置过在线模型也强制使用内置模型。

| 使用方式 | 翻译运行位置 | 会话读取方式 |
| --- | --- | --- |
| 本地 Kiro | 本机 | 自动匹配当前项目 |
| SSH 窗口中将 VSIX 安装到 Linux 工作区，推荐 | Linux 虚拟机 | 直接读取远端用户目录下的会话。无需另填路径 |
| SSH 窗口中仅本机安装 | 本机 | 首次输入 Linux 端会话目录的绝对路径，如 `/home/user/.kiro/sessions`。插件通过当前 SSH 连接读取，只为该工作区记住目录 |

在 SSH 工作区安装时，可以在扩展视图确认插件是否列在远端已安装区域。工作区与本机都装了时，优先使用工作区。若虚拟机可用内存很少，建议仅装在本机。自检标题会显示本机或远端工作区。需要换目录时运行 **Kiro Translate: 设置 SSH 会话目录**。本机模式不会另建 SSH 连接，不保存口令或私钥。该模式下，编辑器文件接口会读取整份所选会话日志，单文件限制为 16 MiB，单次合计限制为 24 MiB。超出时请改用远端安装或剪贴板。

以上操作以 Kiro 已安装、SSH 通道可以正常打开项目为前提。无公网时可以翻译磁盘里已有的回复或复制的 Markdown。插件不提供新的 Kiro 云端对话，也不代装 Kiro 的 SSH 服务端。

## 翻译和排版

插件优先整句处理含代码、数学变量与简单强调的英文，按中文语序重新放回原始格式。对标记错位、数字不一致或疑似丢失否定的整句结果，会按原始片段再译。复杂嵌套、长段落及中英混排可能保持原有片段顺序。可用“对照”核实变量和措辞。

保留 Markdown 标题、强调、列表、引用、表格、链接和代码。行内公式、独立公式和 math 围栏用随包提供的 KaTeX 字体渲染，支持 `$…$`、`$$…$$`、`\(…\)`、`\[…\]`。不支持的命令会显示 TeX。复制按钮输出纯文本，公式保留 TeX。出于隐私考虑，图片只显示替代文本，原始 HTML 以文本显示。

## 翻译服务与隐私

- 默认仅在扩展宿主内离线翻译，不上传消息。内置模型专用于英文，术语和孤立短语可能不够自然。模型按需加载，空闲约 60 秒后回收。
- 在常规设置中搜索 `kiroTranslate`。如需其他语言，可将 Provider 改为 `compatible`，填写已可用的 OpenAI 兼容服务基础地址和模型名。可使用本机服务，例如 `http://127.0.0.1:11434/v1`。插件不会下载或启动自选模型。
- 接口需要密钥时，用命令 **Kiro Translate: 设置或清除翻译 API 密钥**。密钥按接口地址保存在 VS Code SecretStorage 中。翻译服务地址和模型仅取用户配置。每个窗口首次向指定模型发送聊天正文时需确认。提交的正文仍可能涉及内部信息，请使用获准的服务。
- 离线与自选服务之间不会自动切换。插件跳过标准 Markdown 代码、公式与链接地址，普通段落中未标记的命令、路径或机密信息仍可能出现在正文里。
- 自选服务的回环地址始终指扩展运行的机器。若需要完全断网运行，保留默认离线模式即可。

## 兼容范围

针对 Kiro IDE 1.7.54 的常规右侧聊天视图和本地会话格式开发。译文属于聊天容器中的独立视图，保留原消息。无需修改 IDE 文件。没有 Kiro 容器时命令可用独立阅读页。

按需只读本项目的 `~/.kiro/sessions/<工作区哈希>/sess_*/session.json` 与 `messages.jsonl`。可通过 Sessions Root 指定 sessions 目录。当前标签使用工作区数据库中 Kiro 的焦点字段辅助判断。适配依赖 Kiro 内部存储格式，升级后可能变化。以最近的会话为主，单会话最多列出 24 轮，超长记录仅读尾部，单条正文上限约 26 万字符。

## 开发

推荐使用 Node.js 24。仓库包含英译中模型、运行时和字体的构建配置。构建会检查离线资源的 SHA-256。若文件缺失，可用 `node scripts/fetch-offline.js` 从固定来源校验并补齐。

```sh
npm ci
npm run build
npm test
npm run package
```

## Open VSX 踩坑记录

### 464 MiB 的离线翻译扩展怎样做到一次安装

**Open VSX 1.5.3 只需安装 [Kiro Chat Translator](https://open-vsx.org/extension/YuanhaoLiu/kiro-chat-translator)。** 支持自动安装依赖的客户端会一并安装 [M2M100 418M Offline Encoder](https://open-vsx.org/extension/YuanhaoLiu/m2m100-418m-encoder)。扩展列表中出现两项是正常现象，请保留编码器。安装完成后，首次翻译也不需要访问 GitHub 或 Hugging Face。

这节记录 Open VSX 1.5.3 的发布实践。仓库其余章节描述较早版本，模型和安装方式有所不同。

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

## 许可

本项目的原创代码与图标采用 [MIT 许可证](https://github.com/FarmerJohnLYH/kiro-chat-translator/blob/main/LICENSE.txt)。第三方组件保留各自许可。Mozilla 翻译模型与 Bergamot 运行时的来源、MPL 2.0 及其他声明见 [offline/NOTICE.txt](https://github.com/FarmerJohnLYH/kiro-chat-translator/blob/main/offline/NOTICE.txt)。构建时生成的 `dist/NOTICE.txt` 包含 JavaScript 依赖与 KaTeX 字体的许可信息，并随安装包分发。

独立开发的扩展，与 Kiro 官方无隶属关系。
