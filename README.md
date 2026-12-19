# Kiro Chat Translator 1.5.4

原消息下方点击「文/A」，译文边生成边显示。翻译中再点可停止并收起，完成后可直接收起或展开。更新后如提示已适配，请重载窗口。默认译为简体中文。设置中搜索 `kiroTranslate.targetLanguage` 切换目标语言，`kiroTranslate.buttonPosition` 调整左右位置。

Open VSX 安装主扩展时会自动安装 M2M100 418M Offline Encoder 依赖。请保留该组件。无需另行下载或导入模型。只使用随包安装的 M2M100 418M 量化模型。聊天扩展激活且内存充足时会自动预加载，空闲 15 分钟后释放。冷启动和长文仍可能较慢，无需账号、密钥或网络。英文按句翻译，并对部分技术术语使用本地词典。逐段识别语言，代码与数学表达式不参与翻译。短句、混合语种、专业术语可能误译。部分无法翻译的片段会保留原文。

安装后重载窗口。首次检测到新的聊天扩展时会询问是否允许自动适配。自动适配已验证的 Kiro for VS Code 1.7.61、Codex 26.51215.41732、Claude Code 2.1.353，三者分别备份。自动适配会备份并修改本地聊天脚本，可能触发完整性提示。旧版已适配且备份匹配时会更新按钮。首次适配后下次打开窗口生效。设置中搜索 autoEnable 可分别关闭。长译文随对话自然展开，不使用独立的纵向滚动条。卸载前请运行「还原聊天扩展文件」。未验证的版本或只读环境可能无法适配。

自动适配失败时，右下角状态栏显示「⚠ 点击适配」。悬停查看原因，点击后确认备份与适配。多项失败时先选择扩展。成功后入口自动消失。

Remote SSH 请将扩展装到与聊天扩展相同的宿主。离线引擎在安装端运行，需要足够的运行内存。包含 Linux、Windows、macOS 的 x64 和 arm64 运行库。

## Build

Node.js 24 and Python 3 with onnx==1.17.0. Run `npm ci --ignore-scripts`, `node scripts/fetch-offline.js`, `npm run build`, `npm test`, then `npm run package`.

MIT. Third-party notices are included in offline/NOTICE.txt and dist/NOTICE.txt.
