# 1.7.3 · Kiro 升级后的兼容适配与回退

在 Kiro for VS Code 1.7.76 上，1.7.2 能找到聊天通信入口、消息读取函数和操作栏，却因为整份脚本的指纹发生变化，显示「版本未验证，已跳过，不会覆盖原脚本」。用 1.7.2 和已授权的测试配置复现了这一提示。

1.7.3 在 Kiro IDE 和 Kiro for VS Code 中沿用用户的自动适配选择。受信任工作区内，新的脚本指纹可以走兼容模式。所有插入点都必须能唯一定位，备份和清单写入后会读回校验。脚本只读、结构不匹配或原有备份与脚本不符时，扩展会保留失败原因。Codex 和 Claude Code 仍按原来的指纹名单自动适配。

| 操作 | 效果 |
| --- | --- |
| 通知中选「重新加载」 | 重新打开聊天后试用翻译按钮 |
| 通知中选「回退本版」 | 恢复该聊天组件的原始文件，暂停这个组件版本的自动适配 |
| 状态栏「回退 Kiro 翻译」或命令「回退 Kiro 翻译适配（仅当前版本）」 | 重载后仍可回退，确认前显示目标扩展和版本 |
| 「启用原消息翻译按钮」 | 手动重试当前版本，成功后取消本版暂停 |
| 「还原聊天扩展文件」 | 恢复原文件并长期停用该应用的自动适配 |

回退前会核对当前目标、备份清单、脚本和备份的内容。旧通知不能回退已经更新的组件。暂停记录按聊天扩展标识与组件版本保存，单独更新翻译插件不会取消暂停。

## 回归记录

- 运行 `npm test`，提供三套真实脚本作为 `KT_FIXTURES`。130 项通过，零跳过。包含 15 项独立的 Kiro 兼容适配测试。另运行历史升级和多扩展隔离脚本，确认 Codex 26.51215.41732 与 Claude Code 2.1.353 的既有行为。
- Kiro for VS Code 1.7.76 的 Linux x64、Windows x64、macOS arm64 脚本，以及 Kiro IDE 1.7.76 Linux x64 内置组件 1.1.1565，均在隔离副本上验证了自动备份、重启、回退和同版暂停。另测 Kiro for VS Code 1.7.61 的已核验路径。五套原版会话组件在 Linux 无头 Chromium 中验证了翻译按钮、流式排版及多轮回复，使用模拟的会话和译文事件。
- 在 Linux 的 VS Code OSS 1.151.0 远程扩展宿主中，复现 1.7.2 报错后复用原配置升级到 1.7.3。测试使用真实 Kiro 脚本和不启动在线服务的测试入口。验证了离线翻译、窗口重启后的状态栏回退和通知直接回退。用相同脚本模拟下一版本，确认重新自动适配。两种回退均恢复两份脚本的原始 SHA-256。
- 使用 Linux 回环 OpenSSH 传输完整 VSIX，收发 SHA-256 一致。禁用新建网络连接后用 Kiro 1.7.76 命令行安装并加载包内入口。沿用仓库的 SSH 测试框架，模拟 VS Code API 和无独立编码器扩展的环境，补测 Kiro 1.7.76 两份脚本的备份、回退与同版暂停。9 项测试通过。另用模拟 Windows 路径经 SSH 读取会话两次，目录仅需选择一次。
- 未在原生 Windows、macOS、跨机器 SSH 或已登录的 Kiro 云端会话中进行端到端测试。

本次测试的完整离线包为 514,310,847 字节，SHA-256 为 `d0d32c588ab363a910b5a5798e4274b91c7191748d30ac4ff5575dd3efa7ef5e`。完整包内含编码器，复用经过核对的 Marketplace 1.7.2 模型和运行库。此值仅对应本次构建。

## 复测

`KT_FIXTURES` 下分别放置 `kiro/extension`、`anthropic/extension` 和 `openai/extension`，使用 1.7.61、2.1.353 和 26.51215.41732 的已核验包。另将 `KT_KIRO_AGENT` 指向要检查的 Kiro 聊天扩展目录，`CHROMIUM` 指向 Chromium 可执行文件。历史升级用例需要 Git 历史，界面用例需要 Python Playwright。

```sh
node --test test/kiro-compat.test.js
npm test
node test/inline/upgrade.cjs
node test/inline/adapters.cjs
node test/inline/kiro-adapter.cjs
python test/inline/kiro-view.py
```

## 2026 年 12 月 23 日商店实装记录

两家商店均按扩展 ID `YuanhaoLiu.kiro-chat-translator` 全新安装，未指定版本。另用已装 1.7.2 的独立配置执行 `--update-extensions`，核对实际启用的版本。以下为 Linux x64 上的单次观测，下载耗时会受网络和缓存影响。

| 入口 | 客户端 | 全新安装 | 从 1.7.2 更新 | 两次安装结果 |
| --- | --- | ---: | ---: | --- |
| [Open VSX](https://open-vsx.org/extension/YuanhaoLiu/kiro-chat-translator) | Kiro 1.7.76 | 101 秒 | 102 秒 | 1.7.3，首装自动拉取编码器 1.0.0，升级复用原编码器 |
| [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=YuanhaoLiu.kiro-chat-translator) | VS Code Server 1.151.1 | 83 秒 | 62 秒 | 1.7.3，完整包内置编码器 |

两个客户端都通过了商店签名检查。实装文件与发布包一致，校验清单时排除了编辑器自行写入的安装元数据。Marketplace 完整包的 SHA-256 见上文。Open VSX 主包为 261,432,982 字节，SHA-256 为 `c42f1053a4f8b3727c20257c9d479d13ed1816bfa06ec49e7e143c73a9d128a5`。两版的扩展入口、通信桥、按钮与离线翻译进程逐字节一致。

四套实装环境都在禁止新建网络连接后验证了英译中、日译中、24 段流式输出、代码和公式保留。另从每个已安装目录加载扩展入口，在模拟的 SSH 扩展宿主 API 下适配真实 Kiro for VS Code 1.7.76 脚本副本，重启后回退，再次启动时确认两份脚本与原件完全一致。本次更新测试使用客户端更新命令，未等待后台定时更新。
