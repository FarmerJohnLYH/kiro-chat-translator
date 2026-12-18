# SSH 与断网回归测试

在 Linux 普通用户下执行，需要 Python 3、OpenSSH 客户端与服务端、libseccomp.so.2 和已经解压的 Kiro Linux 桌面包。第三个参数是同时包含 bin/kiro 和 kiro 的目录。仅测试你信任的扩展包，测试需要执行插件代码。

```bash
python3 run.py /path/to/kiro-chat-translator-1.0.0.vsix /path/to/test/host.test.js /path/to/Kiro
```

脚本在当前用户的主目录下生成临时私有目录，启动仅监听 127.0.0.1 高位端口的非特权 sshd。客户端和服务端使用临时密钥与独立配置。测试结束后关闭服务，清除临时密钥、模拟会话和临时安装。

- 传输阶段通过真实 SSH 上传 VSIX，比对收发的 SHA-256。
- 远端安装进程启动前启用 Linux seccomp，禁止新建 socket 和 connect，限制继承到 Node Worker。探针要求返回 EPERM。
- 在临时中文 HOME 下用真实 Kiro CLI 安装，再用 Kiro 自带的 Node 运行已安装模块。检查自动发现的会话、公式、表格、代码、离线字体和自检命令。
- 对 0.2.0 及以上版本，额外测试本机翻译。会话读取由模拟的 workspace.fs 接口经真实 SSH 只读管道完成。工作区 URI 故意使用 Linux 正斜杠 path 和 Windows 反斜杠 fsPath。两次翻译只需选择一次目录。

这里使用同一台 Linux 上的 SSH 回环连接。会话数据、VS Code API、Windows 路径均为模拟，未启动图形界面。此项验证不能独立证明 Windows 真机和单独虚拟机的整个 GUI 流程。
