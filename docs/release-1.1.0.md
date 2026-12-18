# Kiro Chat Translator 1.1.0

新增按参考质量排列的模型选择器、当前回复重译、工程样例测评和在线与本地服务适配。原有的 offline 和 compatible 设置仍可用，默认不联网。模型名、部署参数、参考分数及适用范围见 [模型指南](models.md)。

## 验证记录

- 在 Node 24 下通过 66 项测试。在 Linux x64 上用 Kiro 1.7.54 CLI 安装 VSIX 后，用其 Electron 运行同一套测试。首次并行运行有一个宿主测试进程意外退出，未报告具体断言。之后串行和并行复跑均通过 66 项。
- 用 OpenSSH 回环传送 VSIX，安装和运行过程中禁用新建网络连接。10 项测试与 UI 端通过既有 SSH 读取文件的补充测试通过。独立 Linux 虚拟机的早期结果见 [原始验证记录](validation.md)。本次未在 Windows 真机或用户实际虚拟机上联调。
- 用本机 VS Code Web 模拟 Kiro 聊天界面，验证从模型按钮打开列表、首组顺序、按 Esc 保留原文和译文。自动化测试覆盖换模型重译、只发送固定测评样例、拒绝授权、格式保护和服务出错。
- 内置 Mozilla 模型做了真实推理。其余服务使用模拟响应检查协议，Ollama 另有真实回环 HTTP 测试，服务器返回固定值。未使用付费密钥或运行外部大模型。公开分数不能视作本次实测。
- 安装包 SHA-256 为 `97fed676b92919be60f3d2552759a36c7c07b41a7ce479ea4e0533be3fd36e3c`。

## 内置模型样例

下表为同一套工程回归题在术语优化后的实际结果。改进了滤波器、回声消除和连接超时等词的译法。初次 7 句通过，调优后 10 句通过。这些样例参与了开发，分数不能用于证明通用翻译能力领先。

| 样例 | 实际输出 |
| --- | --- |
| The ADC samples the signal at 48 kHz. | ADC在48 kHz处对信号进行采样。 |
| Each frame contains 320 samples and lasts 20 ms. | 每帧包含320个样本，持续20毫秒。 |
| The filter reduces noise without increasing latency. | 滤波器在不增加延迟的情况下降低噪音。 |
| Do not disable echo cancellation during a call. | 通话期间请勿禁用回声消除。 |
| The gain drops from 12 dB to 3 dB. | 增益从12分贝下降到3分贝。 |
| The FFT converts a signal from the time domain to the frequency domain. | FFT 将来自时间域的信号转换为频域。 |
| The SSH client connects to the server on port 2222. | SSH 客户端连接到端口 2222 的服务器。 |
| Release the mutex before calling the callback. | 在调用回调之前释放互斥锁。 |
| The buffer is allocated on the heap, not on the stack. | 缓冲区在堆上分配，而不是在堆栈上。 |
| If the connection times out, retry the request twice. | 如果连接超时，请重试两次请求。 |
