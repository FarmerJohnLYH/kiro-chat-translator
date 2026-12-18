# Kiro 回复翻译调研与实现选择

调研日期为 2026 年 12 月 18 日。目标是在 Kiro IDE 右栏直接读中文，在保留原文的同时保护公式、链接和代码。以下产品功能来自各自的公开文档，未安装它们做横向跑分。

| 插件 | 已有能力 | 本项目的选择 |
| --- | --- | --- |
| [Translate Anywhere](https://marketplace.visualstudio.com/items?itemName=MusingZone.vscode-translate-anywhere) | 覆盖 VS Code Chat 和其他 Webview，可译段落或整页。原位增强会改动工作台和共享 Webview 文件 | 使用原生视图菜单和 Kiro 同一容器，便于离线安装与卸载 |
| [Read Markdown Translator](https://github.com/non4me/kiro-md-translator-plugin) | 面向 Kiro 的 Markdown 文件预览和双语对照 | 将输入替换成助手已保存的回复，免去导出文件的步骤 |
| [Immersive Translate Plugin for VS Code](https://marketplace.visualstudio.com/items?itemName=vithrive.immersive-translate-plugin-for-vscode) | 翻译 Markdown 和 LaTeX 文件，保护公式、命令和版式 | 保留原始 Markdown 结构，单独渲染 TeX，正文与代码隔离 |

## 为什么是同栏译文

[VS Code 扩展能力边界](https://code.visualstudio.com/api/extension-capabilities/overview#restrictions)限制扩展直接操作 IDE 界面 DOM。[Webview 指南](https://code.visualstudio.com/api/extension-guides/webview)说明如何为视图添加菜单。[Kiro 右栏](https://kiro.dev/docs/ide/chat/)包含多个会话标签，[会话导出](https://kiro.dev/docs/ide/chat/chat-export/)包含原始元数据和逐条事件。

在 [Kiro 稳定版 Linux x64](https://prod.download.desktop.kiro.dev/stable/metadata-linux-x64-stable.json) 1.7.54 中核对了内置 kiro.kiroAgent 1.1.1534 的清单。原生聊天容器为 chat，主视图为 kiroAgent.chatView，编辑器对话视图为 kiro.views.agentChat。扩展在 view/title 增加入口。读者首次点击后才激活翻译视图，因而不会预先占用聊天高度。译文属于单独的 Webview，不改写原始聊天气泡，不请求调试端口，也不修改安装目录。

## 离线与远端

参考 [Kiro Remote SSH](https://kiro.dev/docs/ide/remote-development/ssh/) 与 [Extension Host](https://code.visualstudio.com/api/advanced-topics/extension-host)。同时安装时优先让工作区端读会话、跑模型。只在桌面安装时，使用 workspace.fs 和原有远端 URI 读取同一工作区的记录，不在 Linux 端开第二个服务。会话查找优先使用已保存的焦点字段，不能判断且有多个候选时由使用者选择。

本地会话的磁盘位置、工作区哈希和焦点字段均由本次安装包核查得出，属于版本相关的实现细节。只有读取已经保存的回复与翻译自身可以离线完成。用户首次安装 Kiro 自身、建立 SSH 工作区、登录或请求新回复的网络需求由 Kiro 决定。

[Firefox Translations](https://github.com/mozilla/translations) 的英译简中模型与 WebAssembly 推理引擎随包提供。试过不同解码宽度后保留单路径解码，结合原文做技术词纠错。具体来源、校验与第三方许可可查 offline/NOTICE.txt、offline/assets.json 和 dist/NOTICE.txt。
