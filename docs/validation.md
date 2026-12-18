# 0.2.0 验证记录

验证使用独立测试目录和合成会话。测试日期为 2026 年 12 月 18 日。

安装包 SHA-256 为 `8aed8e9444ebfa0ba91828918ccce9c701d1215b5cb6a7cbaf5ca6e76d67147b`，共 39,514,680 字节。

## 实际离线输出

把 sample.md 中的 Markdown 复制后执行“翻译剪贴板中的 Markdown”，可复查下列句子。这里的代码名、变量和强调样式来自原文。中文为本版本的实际译文，未人工润色。

| 输入 | 离线输出 |
| --- | --- |
| The microphone records audio at a sampling rate of 16 kHz. | 麦克风以16 kHz的采样率记录音频。 |
| Use `power()` to compute the **average power** of the input signal $x[n]$. | 使用`power()`计算输入信号$x[n]$的**平均功率**。 |
| The **time complexity** of `fft()` is $O(n\log n)$, where $n$ is the number of samples. | `fft()`的**时间复杂度**为$O(n\log n)$，其中$n$是样本数量。 |
| Do **not** call `release()` before `sync()` has completed. | 在`sync()`完成之前，**请勿**调用`release()`。 |
| The microphone's frequency response depends on the shape of the enclosure. | 麦克风的频率响应取决于外壳的形状。 |

对完整的 20 条含公式、代码或强调的工程句进行开发期抽查时，19 条可以按中文语序重新排版，有 1 条因布尔值 true 在整句结果中丢失而回退。这个数字描述结构校验，不能用来推断整体翻译准确率。独立短语、复杂嵌套、长句、技术缩写和多义词仍可能有误。关键结论应结合原文核对。

## 验证方法

- 在 Node 24.24.0 以及 Kiro 1.7.54 自带的 Electron Node 24.22.3 环境下各执行 46 项自动化测试，全部通过。通过 Kiro CLI 安装和列出 VSIX 后，宿主测试从安装目录载入打包的扩展入口。覆盖格式保护、异常模型输出、取消和并发、焦点识别、项目隔离、SSH 路径和自检。
- 通过 OpenSSH 回环传输 VSIX 并校验 SHA-256。安装和推理进程继承 seccomp 限制，新建 socket 的请求在主线程和 Worker 中均得到 EPERM。7 项断网测试通过，本机读取远端的额外验证也通过。可按 test/ssh/README.md 复跑。
- 使用官方 VS Code Web 1.151.0 和 Chromium，模拟 Kiro 注册的右侧聊天视图。点击标题栏、首次展开、原文和对照切换、选取历史、折叠后重开、复制等操作均通过。三处数学表达式与代码在切换过程中保持一致。此浏览器测试使用真实的渲染代码、预先由离线模型计算的译文和模拟会话。
- 工作区的 Kiro 桌面实例启动时受到 Unix 套接字限制，未完成登录后的原生窗口联调。Windows 的路径差异通过 URI 测试覆盖，未使用 Windows 实机。可选的自定义接口使用模拟响应验证，未发送真实用户对话。

## 隔离虚拟机

使用 QEMU 10.0.13 TCG 启动独立的 Linux x86-64 环境，Debian 6.12.117 内核、2 个虚拟 CPU、1,400 MiB 内存、Node 24.24.0。网络仅允许本机经 SSH 端口转发访问访客，访客无默认网关。未启用物理硬件加速，运行时间不代表真实虚拟机的性能。

- 远端模式通过 OpenSSH 以普通用户进入访客，载入解压自最终 VSIX 的扩展入口。在模拟宿主与会话上运行了 5 项测试，均通过。内容涵盖真实离线推理、数学公式与代码、会话选择、可选接口授权、自检和含否定词的技术句。
- 本机模式在宿主侧使用 Kiro 的 Node 运行扩展，禁用新建网络套接字。模拟 Windows 的工作区 URI 及 workspace.fs 接口，将 19 次文件操作通过已经建立的真实 SSH 通道发送给访客。两次翻译和本地自检成功，远端会话目录只询问一次。
- 下列日志摘录只反映模块和传输验证结果。Windows 图形客户端、用户的具体 VM 及登录后的 Kiro 原生聊天仍未进行联合实机测试。

### Kiro 运行时

~~~text
✔ Windows UI host uses remote POSIX paths and the existing SSH authority, with one remembered choice (21.737034ms)
✔ native SSH workspace host reads its own home even without a UI-side path (2.640758ms)
✔ mixed authorities, unknown project, symlinks and overly large files fail closed (11.927051ms)
✔ cancelled remote prompt does not read any file or cross into the local home (0.828893ms)
✔ moves code, KaTeX and emphasis as complete tokens and preserves the original tree (76.423123ms)
✔ missing, duplicate, additional, split and partial markers trigger a local retry (15.35519ms)
✔ rejects numerical errors, dropped negation and ambiguous emphasis (2.295264ms)
✔ fallback for complex markup never sends links, mixed-language protected content or raw TeX (24.976562ms)
✔ only retry a failed sentence and never leak markers into other text leaves (3.698001ms)
✔ retry model failures once, propagate cancellation and do not invoke the model for code alone (9.652097ms)
✔ real model restores protected tokens exactly across common engineering sentences (4714.145634ms)
✔ only HTTPS or explicit loopback, keys are scoped to the normalized URL (12.680181ms)
✔ compatible service receives only text leaves, keeps order across multiple requests (51.497832ms)
✔ malformed or incomplete model replies cannot replace the source (10.725569ms)
✔ real translation via latest → delayed Webview resolution → formula, code and table preservation (4466.233052ms)
✔ ambiguous latest needs a choice, exact editor id selects the right session, unrelated data untouched (71.501062ms)
✔ optional model must be accepted before any request and cannot be chosen by a repository (8.946006ms)
✔ offline self-test bypasses configured services, clipboard and project history (1487.251443ms)
✔ contextual translation keeps negation, exact names and formulas (1385.262141ms)
✔ translate text leaves and retain headings, quotes, lists, emphasis, links and tables (197.91316ms)
✔ TeX stays local in inline, multiline, lists, quotes and math fences (116.985247ms)
✔ skip fenced, indented and inline code, URLs, email, images and Han-only text (32.559321ms)
✔ malicious source and translators cannot inject markup, local links or KaTeX HTML (37.732015ms)
✔ bad TeX stays readable and escaped, dollar prices and escaped dollars stay literal (8.872317ms)
✔ partial translation and toggling never mutate the source or reparse model output (6.391887ms)
✔ table pipes in absolute values, norms and inline code stay inside their cells (11.412406ms)
✔ Mozilla offline translator (4831.550159ms)
✔ handles engineering terms and clauses that introduce a display formula (1321.567942ms)
✔ keeps original Markdown, never reads tool output, reasoning or sub-executions (157.613841ms)
✔ determines focus from the Kiro workspace DB, with editor priority, without writing (550.780014ms)
✔ merges one execution, preserves split formulas, separates turns and hides tools (612.819212ms)
✔ onlyActive avoids other sessions and falls back to selection when focus is unknown (390.599896ms)
✔ respects workspace and session boundaries, rejects invalid session IDs and metadata (377.276078ms)
✔ matches Kiro workspace hashes for Windows drives, UNC paths and multiple roots (36.490739ms)
✔ supports a workspace host without a local state database and tolerates a damaged one (91.072307ms)
✔ empty windows require an exact active ID and never list unrelated global replies (18.341222ms)
✔ bounded transcript tail, checkpoint reverts, duplicate message IDs and concurrent append (71.050145ms)
✔ skips symlinked transcripts and session directories (7.607255ms)
✔ loads the active session even with many newer candidates and limits history (479.492322ms)
ℹ tests 46
ℹ suites 1
ℹ pass 46
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 8197.663036
~~~

### 本机 SSH 回环与断网

~~~text
✔ real translation via latest → delayed Webview resolution → formula, code and table preservation (2737.826267ms)
✔ ambiguous latest needs a choice, exact editor id selects the right session, unrelated data untouched (42.978195ms)
✔ optional model must be accepted before any request and cannot be chosen by a repository (12.866741ms)
✔ offline self-test bypasses configured services, clipboard and project history (1424.264931ms)
✔ contextual translation keeps negation, exact names and formulas (1411.975585ms)
✔ Linux outbound socket creation fails in Node and inherited workers (687.582868ms)
PASS offline self-test in SSH workspace
✔ SSH workspace host finds a remote Unicode HOME, translates while offline, keeps local-only assets (2317.42003ms)
ℹ tests 7
ℹ suites 0
ℹ pass 7
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 9011.171064
PASS UI-only offline model, Windows URI emulation, 19 workspace.fs ops through genuine SSH, one root prompt across 2 reads.
~~~

### 独立 Linux 虚拟机

~~~text
PASS UI-only offline model, Windows URI emulation, 19 workspace.fs ops through genuine SSH, one root prompt across 2 reads.
✔ real translation via latest → delayed Webview resolution → formula, code and table preservation (56414.187203ms)
✔ ambiguous latest needs a choice, exact editor id selects the right session, unrelated data untouched (1068.714456ms)
✔ optional model must be accepted before any request and cannot be chosen by a repository (182.115767ms)
✔ offline self-test bypasses configured services, clipboard and project history (30564.221379ms)
✔ contextual translation keeps negation, exact names and formulas (24975.544151ms)
ℹ tests 5
ℹ suites 0
ℹ pass 5
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 116707.676187
~~~
