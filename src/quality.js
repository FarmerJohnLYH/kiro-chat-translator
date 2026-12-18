'use strict';

// Fixed English → Simplified Chinese regression probes. Each sentence gets
// one vote, irrespective of the number of facts needed to check it. This
// measures retention of specific engineering facts, not fluency or BLEU.
// Normalize equivalent unit spellings before matching. Numeric comparisons
// use the full multiset, so 320 ms cannot pass as 20 ms by suffix.
function canonical(text) {
  return text.normalize('NFKC').toLowerCase().replace(/[\s\u200b-\u200f]/g, '')
    .replace(/四十八|四万八千(?=赫)|三百二十|二十|十二|三(?=分贝|db)|[两二](?=次)/g,
      n => ({ 四十八:48, 四万八千:48000, 三百二十:320, 二十:20, 十二:12, 三:3, 两:2, 二:2 })[n])
    .replace(/千赫兹?/g, 'khz').replace(/赫兹?/g, 'hz').replace(/分贝/g, 'db')
    .replace(/毫秒/g, 'ms').replace(/(?:48,?000|4\.8万)hz/g, '48khz')
    .replace(/0\.02(?:秒|s)/g, '20ms');
}

const cases = [
  ['The ADC samples the signal at 48 kHz.', {
    '模数转换器': /adc|模数转换器|模拟数字转换器|模数变换器|a\/d转换器/,
    '对信号采样': /信号.{0,14}[采抽取]样|[采抽取]样.{0,10}信号/,
    '采样率为 48 kHz': s => /48khz/.test(s)
      && !/不|未|低于|高于|超过|不足|至少|大约|小于|大于/.test(s)
  }, [48]],
  ['Each frame contains 320 samples and lasts 20 ms.', {
    '每一帧': /每(?:一|个|一个)?帧|一帧|单帧/,
    '320 个采样点': /320个?(?:采样|样本|样点|取样|抽样)|(?:样本数|采样点数|样点数)(?:为|是|有)?320/,
    '帧长为 20 ms': s => /20ms/.test(s) && !/不|未|最多|至少|超过|不足|大约/.test(s)
  }, [20, 320]],
  ['The filter reduces noise without increasing latency.', {
    '滤波器': /滤波/,
    '降低噪声': s => /(?:降低|减少|减小|抑制|减弱|衰减|减轻|消减).{0,4}噪|降噪|噪[声音].{0,5}(?:减小|降低|减少|下降|抑制)/.test(s)
      && !/(?:没|未|不|无)[有能会法再]?(?:降低|减少|抑制|降噪|减弱|减小|衰减)|增加噪|噪[声音]增/.test(s),
    '不增加时延': s =>
      /(?:不|未|没有)(?:会|再|额外|进一步)?(?:增加|增大|提高|延长|新增)(?:了|的|额外的?|任何)?(?:延迟|时延|延时)/.test(s) ||
      /(?:无|不|未|没有)(?:会)?(?:带来|引入|造成)?(?:额外|新增|更多)的?(?:延迟|时延|延时)/.test(s) ||
      /(?:延迟|时延|延时).{0,3}(?:不变|未变|不增加|没有增加|未增加|不会增加|没有变化|维持原样)/.test(s)
  }],
  ['Do not disable echo cancellation during a call.', {
    '通话期间': s => /通话|电话中|打电话时|呼叫期间|语音会话期间/.test(s)
      && !/通话(?:开始|结束|之|以)?[前后]|通话结束|挂断/.test(s),
    '回声消除': /回[声音波](?:消除|抵消|抵销|消减|抑制)|消除回[声音波]|aec/,
    '不可禁用': s => /(?:不要|别|勿|禁止|不应|不可|不能|不得|不允许|切忌|避免|不能够|请莫)(?:将.{1,12})?(?:禁用|关闭|停用|关掉|关停|禁掉)|(?:保持|维持|始终|持续|一直|务必|确保).{0,15}(?:开[启着]|启用|打开|生效|工作)/.test(s)
      && !/(?:不要|勿|不能|禁止|别)(?:保持|启用|打开|开启)|并非|无需|不必/.test(s)
  }],
  ['The gain drops from 12 dB to 3 dB.', {
    '增益': /增益/,
    '从 12 dB 降至 3 dB': s => /12(?:db)?(?:下?降|降[低下]|减[少小]|下调|调低|调小|衰减|变)?(?:了)?(?:至|为|到)(?:了)?3db/.test(s)
      && !/增加|上升|提高|不|未|没/.test(s)
  }, [3, 12]],
  ['The FFT converts a signal from the time domain to the frequency domain.', {
    '快速傅里叶变换': /fft|快速傅[里立]叶变换/,
    '时域信号转为频域': s => /信号/.test(s) && /时(?:间)?域.{0,11}(?:转|变换|映射|变为|到|至|换算).{0,7}频(?:率)?域/.test(s)
      && !/逆变换|逆向|反变换|ifft|不|未|无[法需]|频(?:率)?域.{0,10}(?:为|到|至)时(?:间)?域/.test(s)
  }],
  ['The SSH client connects to the server on port 2222.', {
    'SSH': /ssh/,
    '2222 端口': /端口(?:号)?(?:是|为|为第|号为|:)?2222|2222(?:号)?端口/,
    '由客户端连接服务器': s => /(?:客户端|客户机).{0,16}(?:连[到接入]|访问|接入).{0,16}(?:服务[器端]|主机)|(?:客户端|客户机).{0,6}[与和]服务[器端].{0,14}建立连接|(?:服务器|服务端).{0,12}(?:接受|接收).{0,10}(?:客户端|客户机).{0,6}连接/.test(s)
      && !/失败|不|未|无法|断[开连]|拒绝|超时/.test(s)
  }, [2222]],
  ['Release the mutex before calling the callback.', {
    '释放互斥锁': /(?:释放|解开|解锁|解除|放开|松开).{0,6}(?:互斥[锁量体]|mutex)|(?:互斥[锁量体]|mutex).{0,4}(?:释放|解锁)/,
    '先解锁，再调用回调': s => /(?:调用|执行|触发|运行).{0,5}回调(?:函数|方法)?(?:之|以)?前.{0,8}(?:释放|解开|解锁|解除|放开|松开)|(?:释放|解开|解锁|解除|放开|松开).{0,12}(?:后|再|然后|方可|才能|才|接着).{0,6}(?:调用|执行|触发|运行).{0,4}回调/.test(s)
      && !/不要|勿|禁止|不应|不可|无需|未释放|不能|没有释放|释放.{0,9}前.{0,6}(?:调用|执行|触发|运行)回调/.test(s)
  }],
  ['The buffer is allocated on the heap, not on the stack.', {
    '分配缓冲区': /(?:缓冲|缓存区|buffer).{0,14}(?:分配|申请|开辟)|(?:分配|申请|开辟).{0,14}(?:缓冲|缓存区|buffer)/,
    '在堆上而非栈上': s => /堆(?!栈).{0,12}(?:不|非|别|勿|禁止|而非).{0,8}栈|(?:不|非|别|勿|禁止).{0,7}栈.{0,15}(?:而|应|请|改|要|在|从).{0,4}堆(?!栈)/.test(s)
      && !/(?:不|非|别|勿|禁止).{0,4}堆(?!栈)|栈.{0,9}(?:而非|而不是)堆/.test(s)
  }],
  ['If the connection times out, retry the request twice.', {
    '连接超时': /(?:连接|连线|连接请求|建连|联网)(?:发生|出现|已|了|的)?超时/,
    '超时时重试请求两次': s => /(?:如果|若|一旦|如|当|发生|出现).{0,7}超时|超时(?:时|后|了|,|则|的情况下)/.test(s)
      && /请求/.test(s) && /(?:重试|重新尝试|重发|重新发送).{0,8}2次|2次(?:重试|重发)/.test(s)
      && !/不|未|没有|禁止|无需|切勿|请勿|仅一次|[三四五六七八九十]次/.test(s)
  }, [2]]
];

const samples = Object.freeze(cases.map(([source]) => source));
const terms = new Set(['adc', 'db', 'ssh', 'fft', 'khz', 'ms', 'hz', 'aec', 'mutex', 'buffer']);

function check(source, translation, index) {
  const [, facts, expected = []] = cases[index];
  const missing = [];
  if (translation.length > 600) {
    missing.push('单句译文长度异常');
  } else {
    const s = canonical(translation);
    const words = s.match(/[a-z]{2,}/g) || [];
    if ((s.match(/\p{Script=Han}/gu) || []).length < 4 ||
        words.some(word => !terms.has(word)) || /[、|]/.test(s)) {
      missing.push('完整的中文译句');
    }
    const values = (s.match(/\d+(?:\.\d+)?/g) || []).map(Number).sort((a, b) => a - b);
    if (values.length !== expected.length || values.some((v, i) => v !== expected[i]) ||
        /[-−负<>≤≥]\d/.test(s)) missing.push('数值一致');
    for (const [fact, rule] of Object.entries(facts)) {
      if (!(typeof rule === 'function' ? rule(s) : rule.test(s))) missing.push(fact);
    }
  }
  return { source, translation, passed: missing.length === 0, missing };
}

function evaluate(translations) {
  if (!Array.isArray(translations) || translations.length !== samples.length ||
      Array.from(translations).some(x => typeof x !== 'string')) {
    throw new TypeError('请按样本顺序提供 ' + samples.length + ' 条字符串译文。');
  }
  const details = samples.map((source, index) => check(source, translations[index], index));
  const total = details.length;
  const passed = details.filter(item => item.passed).length;
  return { passed, total, score: Math.round(passed * 100 / total), details };
}

module.exports = { samples, evaluate };
