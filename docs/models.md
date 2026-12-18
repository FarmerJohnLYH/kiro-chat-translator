# 翻译模型与效果排序

点击译文右上角的模型名可以换模型并重译同一条回复。命令面板中的“选择翻译模型”只修改后续选择。切换不自动下载模型。安装默认使用内置英译简中，断网时可随时选回。模型不可用时保留原文，不会把内容发给其他服务。

## 如何读排名

[WMT26 主报告第 21 页](https://aclanthology.org/2026.wmt-main.48.pdf#page=21) 的 English → Chinese (Simp.) 表中，以下是本插件支持的同名模型。按人工评测的分数点估计降序显示。只列可确定模型身份的预设，未将通用翻译产品的名称推定为某个付费 API 的后端版本。

| 组内顺序 | 模型 | 运行方式 | cESA 分数 ↑ | 原榜名次区间 |
| --- | --- | --- | ---: | --- |
| 1 | Gemini 3.1 Pro | 在线 | 79.3 | 2–3 |
| 2 | Qingqiu-MT 9B | 本地兼容服务 | 75.6 | 3–11 |
| 3 | DeepSeek V4 Pro | 在线 | 75.3 | 3–12 |
| 4 | GPT-5.5 | 在线 | 73.3 | 6–12 |
| 5 | Gemma 4 31B | 本地 Ollama | 72.3 | 8–13 |
| 6 | Qwen3.6 27B | 本地 Ollama | 63.8 | 13–21 |
| 7 | Qwen3.5 9B | 本地 Ollama | 55.4 | 22–28 |

名次区间有重叠。数值是原评测系统的分数，不能解释成准确率。API 更新、本地量化、提示词、上下文、领域和解码参数都会影响结果。WMT26 测试不专门面向 Kiro、音频工程或 Markdown。

其余组按独立资料排列，组与组间不比较数值。

- [TranslateGemma 技术报告第 10 页](https://arxiv.org/pdf/2601.09012#page=10) 给出的 WMT24++ 英译简中 MetricX 越低越好，27B 为 1.86，12B 为 2.07，4B 为 2.66。
- [Hy-MT3 官方报告](https://github.com/Tencent-Hunyuan/Hy-MT3#results) 的多语种综合评测用于同系列选型，依次为 30B-A3B、7B、1.8B。它没有给出与上表同口径的英译简中人工分数。
- [阿里云百炼翻译模型指南](https://help.aliyun.com/zh/model-studio/machine-translation) 的质量选型依次为 Qwen-MT Plus、Flash、Lite。Plus 建议用于专业文献和技术报告。
- Google Cloud Translation、DeepL Pro 和 Free、用户指定的模型、Mozilla 内置模型不参与以上公开分数比较。两个 DeepL 选项对应不同的 API 域名。

## 结合自己的机器实测

1. 运行 **Kiro Translate: 实测模型翻译效果**，勾选要比较的模型。可以只测离线模型。
2. 选择外部服务时会列出目标端点。确认后向每个模型发送同一套 [10 句工程样例](../src/quality.js)，不读取聊天、文件或剪贴板。单句翻译服务会收到 10 次翻译请求。在线模型可能计费。测评授权不适用于聊天。
3. 选中“输出”里的 **Kiro 翻译测评**，查看原句、译文、未通过的条件和耗时。列表优先展示实测结果，按通过句数从高到低排列。同分沿用原有顺序，未实测的模型保留原有分组。服务报错不计零分。
4. 持久保存的内容只有配置指纹和通过句数。改变模型名或地址会切换到对应记录。若同一名称下更换了量化版本或后端，请清除排序再测。

评分按每句的关键事实、数字、单位、否定与先后关系进行启发式检查，不评风格和通用语义。规则可能误判同义改写。内置模型曾根据这些样例改进术语，存在有利于内置模型的偏差。请结合原文和自己的真实样例判断。

## 本地模型

只有 **离线英译中** 随 VSIX 安装。其他本地预设仅访问回环服务。使用远端工作区安装时，回环地址指向 SSH 远端。只安装在桌面端时指向本机。不要向未知或转发到云端的服务提供内部信息。

### Ollama

在扩展运行的机器上准备 [Ollama](https://ollama.com/) 和本地权重，确保服务已启动。在联网准备环境中，可按需执行以下任一命令。无网设备需事先按部署方案转入运行时和模型文件。

```sh
ollama pull translategemma:4b
ollama pull translategemma:12b
ollama pull translategemma:27b
ollama pull gemma4:31b
ollama pull qwen3.6:27b
ollama pull qwen3.5:9b
ollama list
```

使用原生 [Ollama Chat](https://docs.ollama.com/api/chat)，默认地址为 `http://127.0.0.1:11434`。可用设置项 `kiroTranslate.ollamaEndpoint` 改端口。[TranslateGemma](https://ollama.com/library/translategemma) 使用英译中单条提示。其他 Ollama 预设以结构化数组返回。自选 Ollama 的 `kiroTranslate.ollamaModel` 必须是已安装且支持结构化输出的本地聊天模型。请勿选择云端模型或代理。扩展不会调用拉取模型的接口。

### 青丘与混元

先使用本地推理服务器（例如 vLLM 或兼容特定权重的 llama.cpp）部署模型，提供 `/v1/models` 和 `/v1/chat/completions`。设置 `kiroTranslate.localEndpoint`，默认值为 `http://127.0.0.1:8080/v1`。为防止单模型服务忽略传入的模型名，插件会先检查模型列表。请将服务端模型名或别名设为下表的完整 ID。

| 预设 | 服务端 ID |
| --- | --- |
| [青丘 9B](https://huggingface.co/WPS-Qingqiu/Qingqiu-MT-9B) | `WPS-Qingqiu/Qingqiu-MT-9B` |
| [混元 30B](https://huggingface.co/tencent/Hy-MT3-30B-A3B) | `tencent/Hy-MT3-30B-A3B` |
| [混元 7B](https://huggingface.co/tencent/Hy-MT3-7B) | `tencent/Hy-MT3-7B` |
| [混元 1.8B](https://huggingface.co/tencent/Hy-MT3-1.8B) | `tencent/Hy-MT3-1.8B` |

例如在已准备好相应权重和可用 vLLM 环境的 Linux 上运行以下命令。路径应指向本地模型目录。

```sh
vllm serve /models/Qingqiu-MT-9B --served-model-name WPS-Qingqiu/Qingqiu-MT-9B --host 127.0.0.1 --port 8080
```

这些预设使用单条翻译指令，青丘按英文源语言处理。部署额外模型须遵循各自的许可和硬件要求。

## 在线模型与兼容模式

| 服务 | 接口说明 |
| --- | --- |
| [Gemini](https://ai.google.dev/gemini-api/docs/openai) | `gemini-3.1-pro-preview`，使用 Google 的 OpenAI 兼容接口 |
| [DeepSeek](https://api-docs.deepseek.com/api/create-chat-completion/) | `deepseek-v4-pro`，关闭思考模式 |
| [OpenAI](https://developers.openai.com/api/docs/models/gpt-5.5) | `gpt-5.5`，Chat Completions |
| [千问翻译](https://help.aliyun.com/zh/model-studio/machine-translation) | 北京地域百炼兼容接口，自动识别源语言并指定简体中文。单条 user 消息，使用 translation_options |
| [Google Cloud Translation Basic](https://cloud.google.com/translate/docs/translate-text) | v2，纯文本，目标 zh-CN，密钥通过请求头传递 |
| [DeepL](https://developers.deepl.com/docs/translate/understanding-model-types) | API Pro 与 Free 分别使用独立端点，目标 ZH-HANS，优先质量 |

点击模型名按提示输入服务密钥。用“设置或清除翻译 API 密钥”可更换密钥，提交空值可清除。密钥按目标 URL 隔离，保存在 VS Code SecretStorage。千问三个预设共用同一端点。接口只接受用户级配置，不读取项目设置中的替代地址。服务可用性取决于所在地区、模型权限和供应商版本。

“自选模型”继续使用 `kiroTranslate.endpoint` 和 `kiroTranslate.model`。只支持 HTTPS 或本机 HTTP 回环地址。该模式对接能按指令返回 JSON 字符串数组的 OpenAI 兼容聊天模型。翻译失败时不会自动切换提供商。
