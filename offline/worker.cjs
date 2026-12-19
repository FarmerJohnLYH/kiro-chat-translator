'use strict';
const { parentPort } = require('node:worker_threads');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const assets = require('./assets.json');

function readAsset(name) {
  const data = fs.readFileSync(path.join(__dirname, name));
  if (createHash('sha256').update(data).digest('hex') !== assets[name].sha256) {
    throw new Error('离线资源校验失败，请重新安装插件。');
  }
  return data;
}

async function initialize() {
  readAsset('bergamot.cjs');
  const load = require('./bergamot.cjs');
  const b = { wasmBinary: readAsset('bergamot.wasm'), print() {}, printErr() {} };
  await new Promise((resolve, reject) => {
    b.onRuntimeInitialized = resolve;
    b.onAbort = () => reject(new Error('WASM initialization failed'));
    load(b);
  });
  delete b.wasmBinary;
  function memory(filename, alignment = 64) {
    const bytes = readAsset(filename);
    const region = new b.AlignedMemory(bytes.length, alignment);
    region.getByteArrayView().set(bytes);
    return region;
  }
  const vocabs = new b.AlignedMemoryList();
  vocabs.push_back(memory('srcvocab.enzh.spm'));
  vocabs.push_back(memory('trgvocab.enzh.spm'));
  const config = [
    'beam-size: 1', 'normalize: 1.0', 'word-penalty: 0', 'max-length-break: 128',
    'mini-batch-words: 1024', 'workspace: 128', 'max-length-factor: 2.0',
    'skip-cost: true', 'cpu-threads: 0', 'quiet: true', 'quiet-translation: true',
    'gemm-precision: int8shiftAlphaAll', 'alignment: soft', ''
  ].join('\n');
  const model = new b.TranslationModel('en', 'zh-Hans', config,
    memory('model.enzh.intgemm.alphas.bin', 256), memory('lex.50.50.enzh.s2t.bin'), vocabs, null);
  const service = new b.BlockingService({ cacheSize: 0 });

  function translateBatch(lines,engine=model) {
    const input = new b.VectorString();
    const options = new b.VectorResponseOptions();
    let result;
    try {
      for (const line of lines) {
        input.push_back(line);
        options.push_back({ qualityScores: false, alignment: true, html: false });
      }
      result = service.translate(engine, input, options);
      return lines.map((line, i) => {
        const response = result.get(i);
        try { return response.getTranslatedText().trim() || line; }
        finally { response.delete(); }
      });
    } finally {
      result?.delete();
      input.delete();
      options.delete();
    }
  };
  // Only load a pivot model for a language found in this message. Release
  // it before loading the next one, especially on small SSH hosts.
  function translateViaEnglish(lines) {
    const normalized=lines.slice();
    for(const lang of ['es','pt','hi']) {
      const indices=[];
      lines.forEach((line,i)=>{if(detect(line)===lang)indices.push(i);});
      if(!indices.length)continue;
      const pair=lang+'en';
      const vocab=new b.AlignedMemoryList();
      vocab.push_back(memory('vocab.'+pair+'.spm'));
      const pivot=new b.TranslationModel(lang,'en',config,
        memory('model.'+pair+'.intgemm.alphas.bin',256),memory('lex.50.50.'+pair+'.s2t.bin'),vocab,null);
      try {
        const translated=translateBatch(indices.map(i=>lines[i]),pivot);
        indices.forEach((index,i)=>{normalized[index]=translated[i];});
      } finally {pivot.delete();vocab.delete();}
    }
    return translateBatch(normalized);
  }
  return translateViaEnglish;

}

// Markdown boundaries leave short fragments around equations, links and code.
// Supply their mathematical senses when isolated from the rest of the sentence.
const terms = new Map(Object.entries({
  'signal-to-noise ratio': '信噪比', 'signal to noise ratio': '信噪比',
  'sampling rate': '采样率', 'sample rate': '采样率', 'frequency response': '频率响应',
  'time complexity': '时间复杂度', 'space complexity': '空间复杂度',
  'computational complexity': '计算复杂度', 'complexity': '复杂度',
  'the time complexity is': '时间复杂度为', 'the space complexity is': '空间复杂度为',
  'the sample rate is': '采样率为', 'the sampling rate is': '采样率为',
  'the formula is': '公式为', 'we obtain': '可得', 'we get': '可得', 'such that': '使得',
  'for example': '例如', 'for': '对于', 'therefore': '因此', 'respectively': '分别',
  'proof': '证明', 'derivation': '推导', 'definition': '定义', 'example': '示例',
  'key points': '要点', 'assumptions': '假设', 'implementation': '实现',
  'on the stack': '栈上', 'on the heap': '堆上', 'callback': '回调函数', 'root mean square': '均方根', 'frequency of interest': '关注的频率',
  'aliasing': '混叠', 'hash table': '哈希表', 'stack': '栈', 'heap': '堆',
  'low latency': '低延迟', 'sampling frequency': '采样频率', 'input buffer': '输入缓冲区',
  'echo cancellation': '回声消除', 'echo canceller': '回声消除器', 'echo canceler': '回声消除器',
  'audio filter': '音频滤波器', 'adaptive filter': '自适应滤波器', 'digital filter': '数字滤波器',
  'notch filter': '陷波滤波器', 'filter coefficients': '滤波器系数', 'cutoff frequency': '截止频率',
  'connection timeout': '连接超时', 'request timeout': '请求超时', 'read timeout': '读取超时',
  'write timeout': '写入超时', 'timeout': '超时', 'timed out': '已超时',
  'noise suppression': '噪声抑制', 'automatic gain control': '自动增益控制',
  'extension host': '扩展宿主', 'error handling': '错误处理', 'return value': '返回值',
  where: '其中', when: '当', if: '如果', then: '则', let: '设', the: '该', an: '一个',
  and: '和', or: '或', is: '是', are: '是', equals: '等于', denotes: '表示',
  represents: '表示', given: '给定', since: '由于', thus: '因此', with: '其中',
  'is equal to': '等于', 'is not equal to': '不等于', 'is proportional to': '正比于',
  'is inversely proportional to': '反比于', 'is greater than': '大于', 'is less than': '小于',
  'is positive': '为正', 'is negative': '为负', 'is zero': '为零', 'is defined as': '定义为'
}));
const quantities = new Map(Object.entries({
  mean: '均值', average: '平均值', variance: '方差', 'standard deviation': '标准差',
  median: '中位数', maximum: '最大值', minimum: '最小值', sum: '总和', product: '乘积',
  input: '输入', output: '输出', 'input signal': '输入信号', 'output signal': '输出信号',
  'sample rate': '采样率', 'sampling rate': '采样率', 'sample size': '样本量',
  'number of samples': '样本数', 'loss function': '损失函数', weights: '权重'
}));
// Only correct an ambiguous Chinese word when the corresponding technical
// term appears in the same source context. Never rewrite the source itself.
const engineeringTerms = [
  ['noise floor', /噪[音声](?:底板|地板|地面|底)/g, '底噪'],
  ['signal-to-noise ratio', /信号(?:与|对|和)?噪[音声](?:的)?比(?:例|值)?/g, '信噪比'],
  ['fast Fourier transform', /快速?的?傅里[\u3400-\u9fff]?变换器?/g, '快速傅里叶变换'],
  ['inverse fast Fourier transform', /逆速傅里[\u3400-\u9fff]?变换/g, '快速傅里叶逆变换'],
  ['short-time Fourier transform', /短时(?:间)?的?傅里[\u3400-\u9fff]?变换/g, '短时傅里叶变换'],
  ['Fourier transform', /傅里[\u3400-\u9fff]?变换/g, '傅里叶变换'],
  ['frequency domain', /频率域/g, '频域'],
  ['time domain', /时场|时间范围/g, '时域'],
  ['speech intelligibility', /语音可读性/g, '语音可懂度'],
  ['sampling rate', /(?:样本|抽样|采样)利?率/g, '采样率'],
  ['sample rate', /(?:样本|抽样|采样)利?率/g, '采样率'],
  ['frequency of interest', /利息最高频率/g, '关注的最高频率'],
  ['acoustic echo cancellation', /声学回[波声](?:取消|消除)/g, '声学回声消除'],
  ['high-pass filter', /高通(?:量)?滤(?:网|波器)/g, '高通滤波器'],
  ['low-pass filter', /低通(?:量)?滤(?:网|波器)/g, '低通滤波器'],
  ['band-pass filter', /带通(?:量)?滤(?:网|波器)/g, '带通滤波器'],
  ['non-stationary signal', /非静止信号/g, '非平稳信号'],
  ['spectral features', /光谱特征/g, '频谱特征'],
  ['exponential moving average', /指数移动平均线/g, '指数移动平均值'],
  ['root mean square', /根(?:表示平方|平均平方|均方)值?/g, '均方根值'],
  ['mean squared error', /平均(?:平方|方差)误差/g, '均方误差'],
  ['mean square error', /平均(?:平方|方差)误差/g, '均方误差'],
  ['root mean square error', /(?:根表示方差|均方根值)误差/g, '均方根误差'],
  ['power of two', /两个功率/g, '2 的幂'],
  ['real number', /实际数字/g, '实数'],
  ['beam search', /光束搜索/g, '束搜索'],
  ['race condition', /种族(?:条件|状况)/g, '竞态条件'],
  ['mutex', /\bmutex\b|突变/gi, '互斥锁'],
  ['segmentation fault', /分[割段]故障/g, '段错误'],
  ['null pointer dereference', /(?:非|空)指针的?去引用/g, '空指针解引用'],
  ['dereference a null pointer', /去除空指针/g, '解引用空指针'],
  ['callback', /拨打回电电话|拨打回调电话/g, '调用回调函数'],
  ['release the lock', /松开锁|松停/g, '释放锁'],
  ['acquire a lock', /获得一把锁/g, '获取锁'],
  ['constant extra space', /持续的额外空间/g, '常数级额外空间'],
  ['constant time', /恒定的?时间/g, '常数时间'],
  ['outer loop', /外环/g, '外层循环'],
  ['inner loop', /内环/g, '内层循环'],
  ['hash map', /哈希图/g, '哈希表'],
  ['command palette', /命令调色板/g, '命令面板'],
  ['extension host', /扩展主机/g, '扩展宿主'],
  ['VS Code', /VS\s*代码/gi, 'VS Code']
].map(([key, pattern, replacement]) => {
  const word = key.toLowerCase().replace(/-/g, ' ');
  if (!terms.has(word)) terms.set(word, replacement);
  return [word, pattern, replacement];
});

// A filter can also be a camera effect, a query predicate or a physical
// object. Require signal-processing context before changing a noun.
function correctAudio(source, value) {
  const dsp = /\b(?:audio|signal|waveform|frequency|frequencies|noise|phase|microphone|speech|acoustic|echo|samples?|sampling|downsampling|fir|iir|dsp|hz|khz|gain|db|digital filter|adaptive filter|filter coefficients|(?:low|high|band) ?pass|notch filter)\b/;
  const other = /\b(?:water|air|dust|coffee|oil|fuel|image|photo|color|camera lens|pixels?|spam|emails?|inbox|query|list|files?|rows?|results?)\b/;
  if (/\bfilters?\b/.test(source) && dsp.test(source) && !other.test(source)) {
    value = value.replace(/滤镜|滤网|滤光片|过滤器|滤清器|筛选器/g, '滤波器');
    if (source.includes('notch filter')) value = value.replace(/缺口滤波器/g, '陷波滤波器');
    if (source.includes('fir filter')) value = value.replace(/FIL(?=\s*滤波器)/g, 'FIR');
    if (source.includes('dc offset')) value = value.replace(/直流电偏移/g, '直流偏置');
    if (source.includes('phase')) value = value.replace(/信号的阶段/g, '信号的相位');
    if (source.includes('attenuat')) value = value.replace(/减重(?=[语音信号高低])/g, '衰减');
    if (source.includes('weights')) value = value.replace(/重量/g, '权重');
  }
  if (/\becho cancell?(?:ation|ers?)\b/.test(source)) {
    value = value.replace(/(?:回[声音波]|echo)\s*(?:取消|消除)|取消\s*(?:回[声波音]|echo)/gi, '回声消除');
    if (source.includes('echo cancellation') && !/\b(?:mute|muting|silencer)\b/.test(source)) {
      value = value.replace(/失音器/g, '回声消除');
    }
  }
  if (/\bcancels? (?:the )?echo\b/.test(source)) value = value.replace(/取消回[声音波]/g, '消除回声');
  return value;
}

function correctTimeout(source, value) {
  // Keep latency measurements distinct from deadline settings in comparisons.
  if (/\b(?:connect(?:ion)?|request) time ?out\b/.test(source) &&
      !/\b(?:connect(?:ion)?|request) time\b(?! out\b)/.test(source)) {
    if (/\bconnect(?:ion)? time ?out\b/.test(source)) value = value.replace(/连接(?:时间|时限)(?!超时)/g, '连接超时时间');
    if (/\brequest time ?out\b/.test(source)) value = value.replace(/请求(?:时间|时限)(?!超时)/g, '请求超时时间');
  }
  if (/\b(?:connection|request|socket|operation) (?:has )?time[ds]? out\b/.test(source) &&
      !/\b(?:cancel\w*|terminat\w*|aborted|clos\w*|shut|disconnect\w*|dropped|lost)\b/.test(source) && !value.includes('超时')) {
    value = value.replace(/(连接|请求|套接字|操作)(已|将|会)?过时/g, '$1$2超时');
    value = value.replace(/(?:被)?(?:取消|终止)(?=了|[。，,]|$)/, '超时');
    if (/\b(?:connection|socket)\b/.test(source) && !value.includes('超时')) {
      value = value.replace(/(?:断开|中断|(?<=[就已会后接然])(?:断|关闭))(?=了|[。，,？?]|$)/, '超时');
    }
    if (source.includes('operation timed out')) value = value.replace(/手术/, '操作');
  }
  return value;
}

function correctTerms(english, chinese) {
  const normalized = english.toLowerCase().replace(/-/g, ' ');
  for (const [source, pattern, translated] of engineeringTerms) {
    if (normalized.includes(source)) chinese = chinese.replace(pattern, translated);
  }
  if (normalized.includes('filter') || normalized.includes('echo')) chinese = correctAudio(normalized, chinese);
  if (normalized.includes('time')) chinese = correctTimeout(normalized, chinese);
  if (/\bssh sessions?\b/.test(normalized)) chinese = chinese.replace(/(SSH\s*)(?:会议|会期|课程)/gi, '$1会话');
  if (/\b(?:drop(?:s|ped|ping)? frames?|frame drops?)\b/.test(normalized) &&
      /\b(?:codec|decoder|encoder|video|audio|rtp|buffer|fps|stream)\b/.test(normalized)) {
    chinese = chinese.replace(/(?:掉落|丢掉|下降)帧/g, '丢帧');
  }
  if (normalized.includes('time domain')) chinese = chinese.replace(/时间域/g, '时域');
  if (/\bon the stack\b/i.test(english) && !/栈/.test(chinese)) {
    if (!/\bheap\b/i.test(english)) chinese = chinese.replace(/堆上/g, '栈上');
    else if (/\bon the stack instead of the heap\b/i.test(english)) {
      chinese = chinese.replace(/堆上(?=而不是堆)/, '栈上');
    } else if (/\bon the heap instead of on the stack\b/i.test(english)) {
      chinese = chinese.replace(/(堆上而不是在?)堆上/, '$1栈上');
    }
  }
  if (/\b(?:spectrum|spectral|fourier)\b/i.test(english) && /\bmask\b/i.test(english)) {
    chinese = chinese.replace(/面罩|掩模/g, '掩码').replace(/光谱/g, '频谱');
  }
  if (/\bcompiler\b/i.test(english)) chinese = chinese.replace(/将将/g, '将');
  if (/\b(?:use|install|import|link|load)\s+(?:the |a )?library\b/i.test(english)) {
    chinese = chinese.replace(/图书馆/g, '库');
  }
  if (/\b(?:sampling|signal|filter|audio|sample rate)\b/i.test(english)) {
    if (/\baliasing\b/i.test(english)) chinese = chinese.replace(/别名/g, '混叠');
    if (/\bfrequency components\b/i.test(english)) chinese = chinese.replace(/([高低]频)元件/g, '$1分量');
  }
  return chinese;
}

function technicalFragment(text) {
  const [, body, ending] = /^(.+?)([.,:;]?)$/s.exec(text.toLowerCase().replace(/-/g, ' '));
  let translated = terms.get(body);
  if (!translated) {
    const match = /^(is|are|denotes|represents) (?:the )?([a-z ]+?)( and)?$/.exec(body);
    if (match && quantities.has(match[2])) {
      translated = terms.get(match[1]) + quantities.get(match[2]) + (match[3] ? '，' : '');
    }
  }
  return translated && translated + ({ '.': '。', ',': '，', ':': '：', ';': '；' }[ending] || '');
}

// Keep Chinese, line breaks, acronyms and blank strings intact. Limit each
// batch, including malformed inputs consisting of a single very long word.
function pieces(text) {
  const parts = [];
  for (const piece of text.split(/([\p{Script=Han}，。、：；！？（）【】\r\n]+)/u)) {
    let rest = piece;
    // Prefer complete sentences and then complete clauses. Feeding very
    // long compound sentences to a 128-token decoder can lose the last clause.
    while (rest.length > 450) {
      const prefix = rest.slice(0, 450);
      let cut = Math.max(prefix.lastIndexOf('. '), prefix.lastIndexOf('? '), prefix.lastIndexOf('! '));
      if (cut < 175) cut = Math.max(prefix.lastIndexOf('; '), prefix.lastIndexOf(', '));
      if (cut < 175) {
        if (rest.length <= 1000) break;
        cut = rest.lastIndexOf(' ', 999);
        if (cut < 175) cut = /[\uD800-\uDBFF]/.test(rest[999]) ? 998 : 999;
      }
      parts.push(rest.slice(0, cut + 1));
      rest = rest.slice(cut + 1);
    }
    if (rest) parts.push(rest);
  }
  return parts;
}

// A technical introduction immediately before a display equation often
// ends with an unfinished passive clause. Supply a grammatical ending so the model sees the complete subject.
function normalizeChinese(value, equation, source) {
  if (!/[\p{Script=Han}]/u.test(value)) return value;
  value = correctTerms(source, value);
  if (equation) value = value.replace(/(?:是)?如下[:：]?$/, '为');
  return value.replace(/(\p{Script=Han}) +(?=\p{Script=Han})/gu, '$1')
    .replace(/信号与噪[音声]的比值/g, '信噪比').replace(/样本率/g, '采样率')
    .replace(/([\p{Script=Han}A-Za-z\d）]),\s*(?=[\p{Script=Han}])/gu, '$1，')
    .replace(/([\p{Script=Han}])([:;?!])$/u, (_, a, b) => a + ({':':'：',';':'；','?':'？','!':'！'}[b]));
}

function detect(text) {
  if (/\p{Script=Devanagari}/u.test(text)) return 'hi';
  if (/[ãõ]|português|obrigad[oa]|\bolá\b/iu.test(text)) return 'pt';
  if (/[¿¡ñ]|\b(hola|gracias|buenos|espanol)\b/iu.test(text)) return 'es';
  const words=text.toLowerCase().match(/\p{L}+/gu)||[];
  const count=terms=>words.filter(w=>terms.includes(w)).length;
  if(count(['uma','não','que','do','da','dos','em','para','pelo','com','como','por','mais','muito','língua','também','mundo','é'])>=2)return 'pt';
  if(count(['una','que','como','para','por','más','mucho','también','el','la','los','las','del','en','es','un','de','con','mundo'])>=2)return 'es';
}

function translate(texts, batch) {
  const result = texts.map(() => []);
  let work = [], characters = 0;
  function flush() {
    if (!work.length) return;
    const values = batch(work.map(item => item.text));
    work.forEach(({ row, index, prefix, suffix, equation, text }, i) => {
      result[row][index] = prefix + normalizeChinese(values[i], equation, text) + suffix;
    });
    work = [];
    characters = 0;
  }
  for (let row = 0; row < texts.length; row++) {
    for (const piece of pieces(texts[row])) {
      const index = result[row].push(piece) - 1;
      const text = piece.trim();
      if (!/[A-Za-z]{2}|\p{Script=Devanagari}/u.test(text) || /^[A-Z\d_.+-]{1,12}$/.test(text) || /^[\w.+-]{81,}$/.test(text)) continue;
      const start = piece.indexOf(text);
      const prefix = piece.slice(0, start), suffix = piece.slice(start + text.length);
      const term = text.length <= 48 && technicalFragment(text);
      if (term) {
        result[row][index] = prefix + term + suffix;
      } else {
        const equation = /^(.{2,180}?) (?:is|are) (?:given|defined|computed|calculated) (?:by|as)\s*:?$/i.exec(text);
        if (equation) {
          work.push({ row, index, text: equation[1] + ' is as follows:', prefix, equation: true, suffix: (text.endsWith(':') ? '：' : '') + suffix });
        } else work.push({ row, index, text, prefix, suffix });
        characters += text.length;
      }
      if (work.length >= 8 || characters >= 900) flush();
    }
    if (row % 8 === 7 || row === texts.length - 1 || !work.length) {
      flush();
      if (row % 8 === 7 || row === texts.length - 1) parentPort.postMessage({ done: row + 1 });
    }
  }
  return result.map(parts => parts.join(''));
}

initialize().then(batch => {
  parentPort.on('message', texts => parentPort.postMessage({ result: translate(texts, batch) }));
}).catch(() => { throw new Error('离线翻译引擎初始化失败。'); });
