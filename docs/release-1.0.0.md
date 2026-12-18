# Kiro Chat Translator 1.0.0

2026 年 12 月 18 日，发布者为 YuanhaoLiu。两个商店使用同一扩展 ID `YuanhaoLiu.kiro-chat-translator`。

## 安装与复核

- [Open VSX](https://open-vsx.org/extension/YuanhaoLiu/kiro-chat-translator) 是本次测试中 Kiro Linux 桌面版默认使用的扩展源。执行 `kiro --install-extension YuanhaoLiu.kiro-chat-translator` 可从商店安装。
- [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=YuanhaoLiu.kiro-chat-translator) 提供相同的 VSIX。
- 离线安装时，选择命令面板中的 **Extensions: Install from VSIX...**，再执行 **Kiro Translate: 离线自检**。

两家商店均已收到 1.0.0。从各自公开的下载接口匿名取得两个安装包，分别校验 ZIP、全部 42 个文件与原始安装包。三者均为 39,515,282 字节，SHA-256 一致。

```text
95d911b870ea407e15d8e5f1f1a3698b20ce165ebcec47940848b7ee969b0c7f
```

## 1.0.0 验证

| 安装来源 | 实际验证结果 |
| --- | --- |
| 原始 VSIX | Kiro 1.7.54 Linux x64 命令行安装，列出版本 1.0.0，46 项测试通过 |
| Open VSX | 独立空白配置直接用 ID 安装，通过 Kiro 的签名验证。扩展列表显示 1.0.0，46 项测试通过。单独使用下载的 VSIX 安装也已通过相同测试 |
| Visual Studio Marketplace | 匿名下载后经 OpenSSH 回环传输。禁用新建网络连接，使用 Kiro CLI 安装，通过 7 项测试。另在本机模式下，通过现有 SSH 通道进行 19 次文件操作，完成两次读取与离线自检 |

1.0.0 与 0.2.0 的运行代码、模型和渲染资源逐文件一致。本次更新扩展清单、版本、安装说明与许可。独立 QEMU Linux 虚拟机及模拟右侧视图的测试属于 0.2.0，详见 [验证记录](validation.md)。以上测试使用合成会话，VS Code API 和 Windows 路径通过模拟覆盖，尚未在已登录的 Windows Kiro 原生聊天窗口中联调。

运行源码测试使用 Node 24，执行 `npm ci`、`npm test`。运行 SSH 测试前，请阅读 [SSH 测试说明](../test/ssh/README.md)。构建指令见 [README](../README.md)。本项目许可与第三方声明分别见 LICENSE.txt、dist/NOTICE.txt 与 offline/NOTICE.txt。
