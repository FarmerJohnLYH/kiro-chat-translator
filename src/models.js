'use strict';

const { createHash } = require('node:crypto');
const { service } = require('./engine');
const digest = s => createHash('sha256').update(s).digest('hex');
const groups = {
  wmt: 'WMT26 · 英译简中人工评测 ↓',
  gemma: 'TranslateGemma · 英译简中 MetricX，越低越好',
  hy: '腾讯 Hy-MT3 · 多语种综合表现参考',
  mt: '通义千问 MT · 官方质量顺序',
  other: '其他服务和自定义模型 · 无同榜分数',
  builtin: '随插件安装 · 无需服务'
};
const cloud = (id, label, protocol, url, model, group = 'other', score) =>
  ({ id, label, kind:'在线', protocol, url, model, group, score, needsKey:true });
const local = (id, label, protocol, model, group, score) =>
  ({ id, label, kind:'本地', protocol, model, group, score, local:true });
const dash = 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions';
const ollama = (model, label, score) => local(model.replace(':','-'), label, 'ollama', model, 'wmt', score);
const tg = (size, metric) => local('translategemma-' + size, 'TranslateGemma ' + size.toUpperCase(),
  'translategemma', 'translategemma:' + size, 'gemma', metric);
const hy = (size) => local('hy-mt3-' + size.toLowerCase(), 'Hy-MT3 ' + size, 'hy', 'tencent/Hy-MT3-' + size, 'hy');
const qmt = (name) => cloud('qwen-mt-'+name.toLowerCase(), 'Qwen-MT '+name, 'qwen-mt', dash, 'qwen-mt-'+name.toLowerCase(), 'mt');

// Reference results apply to benchmark submissions, not to specific local quantizations.
const models = [
  cloud('gemini-3.1-pro','Gemini 3.1 Pro','chat',
    'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions','gemini-3.1-pro-preview','wmt',79.3),
  local('qingqiu-9b','Qingqiu-MT 9B','qingqiu','WPS-Qingqiu/Qingqiu-MT-9B','wmt',75.6),
  cloud('deepseek-v4-pro','DeepSeek V4 Pro','deepseek','https://api.deepseek.com/chat/completions','deepseek-v4-pro','wmt',75.3),
  cloud('gpt-5.5','GPT-5.5','chat','https://api.openai.com/v1/chat/completions','gpt-5.5','wmt',73.3),
  ollama('gemma4:31b','Gemma 4 31B',72.3),
  ollama('qwen3.6:27b','Qwen3.6 27B',63.8),
  ollama('qwen3.5:9b','Qwen3.5 9B',55.4),
  tg('27b',1.86), tg('12b',2.07), tg('4b',2.66),
  hy('30B-A3B'), hy('7B'), hy('1.8B'),
  qmt('Plus'), qmt('Flash'), qmt('Lite'),
  cloud('google','Google Cloud Translation','google','https://translation.googleapis.com/language/translate/v2','nmt'),
  cloud('deepl','DeepL API Pro','deepl','https://api.deepl.com/v2/translate','DeepL Pro'),
  cloud('deepl-free','DeepL API Free','deepl','https://api-free.deepl.com/v2/translate','DeepL Free'),
  local('ollama','自选 Ollama','ollama',null,'other'),
  { id:'compatible', label:'自选模型', group:'other', kind:'自定义', protocol:'chat' },
  { id:'offline', label:'离线英译中', group:'builtin', kind:'内置', protocol:'builtin', model:'Mozilla Bergamot 英译中 2.2' }
];
function lookup(id) {
  const item = models.find(m => m.id === id);
  if (!item) throw Error('翻译模型不存在，请重新选择。');
  return item;
}
function detail(m) {
  if (m.id === 'offline') return m.model + ' · 默认，完全离线';
  if (m.id === 'compatible') return 'OpenAI 兼容接口 · 使用自定义地址和模型名';
  if (m.id === 'ollama') return 'Ollama · 使用设置中的模型名，需已下载权重';
  if (m.local) return (['hy','qingqiu'].includes(m.protocol) ? '本地 /v1 服务 · ' : 'Ollama · ') + m.model;
  return new URL(m.url).hostname + ' · 需密钥';
}
function reference(m) {
  if (m.group === 'wmt') return 'WMT26 ' + m.score.toFixed(1);
  if (m.group === 'gemma') return 'MetricX ' + m.score.toFixed(2);
  return '';
}
function resolveModel(id, opts = {}) {
  const m = lookup(id);
  let cfg = {...m};
  if (id === 'compatible') {
    Object.assign(cfg, service(opts.endpoint || '', opts.model || ''));
  } else if (m.local) {
    const server = m.protocol === 'hy' || m.protocol === 'qingqiu';
    const model = (m.model || opts.ollamaModel || '').trim();
    if (!model || /[\s?#]/.test(model) || /(?:^|[-:])cloud(?:$|[-:])/i.test(model)) {
      throw Error('请填写已在本地部署的模型名，不支持 Ollama 云端标签。');
    }
    const base = server ? opts.localEndpoint || 'http://127.0.0.1:8080/v1' :
      opts.ollamaEndpoint || 'http://127.0.0.1:11434';
    const target = service(base,model);
    if (!target.loopback) throw Error('本地模型只允许回环地址，请检查模型服务设置。');
    const url = new URL(target.url);
    if (server) cfg.modelsUrl = target.url.replace(/\/chat\/completions$/, '/models');
    else {
      if (!/^\/(?:api\/|api\/chat\/)?chat\/completions$/.test(url.pathname))
        throw Error('Ollama 地址请填服务根地址，如 http://127.0.0.1:11434。');
      url.pathname = '/api/chat';
    }
    Object.assign(cfg, {url:url.href, loopback:true, model});
  } else if (m.needsKey) {
    cfg.keyId = 'kiroTranslate.token.' + digest(m.url);
  }
  cfg.fingerprint = digest(JSON.stringify(['en-zh-v1',id,cfg.url,cfg.model]));
  return cfg;
}

function ranked(opts, scores) {
  const entries = models.map(m => {
    let key;
    try { key = resolveModel(m.id,opts).fingerprint; } catch {}
    const result = scores?.[key];
    return {m, result};
  });
  // Keep different public metrics separate. Only a common local test may reorder across groups.
  return entries.sort((a,b) => (b.result?.passed ?? -1) - (a.result?.passed ?? -1));
}
module.exports = {models, groups, lookup, detail, reference, resolveModel, ranked};
