'use strict';

// Both providers auto-detect the source language when the source field is omitted.
exports.encode = function encode({ protocol, target = "zh" }, group, token) {
  if (typeof token !== 'string' || !token.trim() || /[\r\n]/.test(token)) {
    throw Error('请先设置有效的翻译 API 密钥。');
  }
  const headers = { 'Content-Type': 'application/json' };
  if (protocol === 'deepl') {
    headers.Authorization = 'DeepL-Auth-Key ' + token.trim();
    const body = { text: group, target_lang: require('./languages')[target][2], model_type: 'quality_optimized' };
    // DeepL translates array members independently. Supply nearby prose to
    // disambiguate short fragments, using only text already in this batch.
    if (group.length > 1) body.context = group.join(' ');
    return { headers, body };
  }
  if (protocol === 'google') {
    headers['X-Goog-Api-Key'] = token.trim();
    return { headers, body: { q: group, target: require('./languages')[target][3], format: 'text' } };
  }
  throw Error('不支持的翻译协议。');
};

exports.decode = function decode({ protocol }, data) {
  if (protocol !== 'deepl' && protocol !== 'google') throw Error('不支持的翻译协议。');
  const rows = protocol === 'deepl' ? data?.translations : data?.data?.translations;
  const field = protocol === 'deepl' ? 'text' : 'translatedText';
  if (!Array.isArray(rows) || rows.some(row => typeof row?.[field] !== 'string')) {
    throw Error('翻译接口返回格式异常。');
  }
  // Keep provider output as plain text. The Markdown renderer escapes it once.
  return rows.map(row => row[field]);
};
