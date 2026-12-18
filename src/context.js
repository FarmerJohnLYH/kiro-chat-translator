'use strict';

// Preserve the meaning of emphasis in the sentence. Its separately translated
// phrase must occur exactly once in the result before its style can move.
const variants = new Map([
  ['not', ['请勿', '不要', '不得']], ['clipping', ['削波', '剪切']],
  ['memory footprint', ['内存占用']], ['memory', ['内存']],
  ['noise reduction', ['降噪']], ['reset', ['重置']]
]);
const isObject = t => t.type === 'code_inline' || t.type === 'tex';
const literal = content => ({ type: 'text', content });
const digits = s => (s.match(/\d+(?:\.\d+)?%?/g) || []).sort().join('|');

function plan(block) {
  const tokens = block.children;
  const objects = [], styles = [], deferred = [];
  let source = '';
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (isObject(t)) {
      if (objects.length >= 8 || t.markup === '$$' || t.markup === '\\[') return;
      const id = 'QX' + String.fromCharCode(65 + objects.length);
      objects.push({ id, token: t });
      source += id;
    } else if (['strong_open', 'em_open', 's_open'].includes(t.type)) {
      const word = tokens[i + 1], close = tokens[i + 2];
      if (word?.type !== 'text' || !word.meta || close?.type !== t.type.replace('_open', '_close')) return;
      styles.push({ open: t, word, close });
      source += word.content;
      i += 2;
    } else if (t.type === 'text') {
      if (t.meta) deferred.push(t.meta.index);
      else if (/\p{L}/u.test(t.content)) return; // Protected label or URL.
      source += t.content;
    } else return; // Links, nested styles, breaks, raw HTML, etc. keep their structure.
  }
  if (!deferred.length || source.length > 420 || !/^[\x20-\x7e]+$/.test(source) ||
      /qx/i.test(block.content) || /[a-z\d_]QX[A-Z]|QX[A-Z][a-z\d_]/i.test(source)) return;
  return { block, source, objects, styles, deferred };
}

function restore(p, result, translations) {
  if (!/\p{Script=Han}/u.test(result) || /[<>\r\n]/.test(result) || digits(p.source) !== digits(result)) return;
  if (/\b(?:not|never|without|cannot|no)\b|n't\b/i.test(p.source) && !/[不未无勿别没禁]/.test(result)) return;
  if (/\btrue\b/i.test(p.source) && !/true|真/i.test(result)) return;
  if (/\bfalse\b/i.test(p.source) && !/false|假/i.test(result)) return;

  const spans = [];
  const ids = result.match(/QX[A-Z]/g) || [];
  if (ids.length !== p.objects.length || new Set(ids).size !== ids.length) return;
  for (const { id, token } of p.objects) {
    if (!ids.includes(id)) return;
    if (token.type === 'code_inline' && /^[\w.$:]+\(/.test(token.content) &&
        new RegExp('\\bcall\\s+' + id, 'i').test(p.source)) {
      result = result.replace(new RegExp('(?:拨打|致电|打电话给)\\s*(?=' + id + ')'), '调用');
    }
  }
  // Catch partial, altered, or extra placeholder fragments as well.
  const allowed = new Set(p.source.replace(/QX[A-Z]/g, ' ').toLowerCase().match(/[a-z]+/g));
  const residue = result.replace(/QX[A-Z]/g, ' ');
  if (/q\s*x/i.test(residue) || residue.toLowerCase().match(/[a-z]+/g)?.some(w => !allowed.has(w))) return;
  result = result.replace(/,(?=\p{Script=Han}|QX[A-Z])/gu, '，');
  for (const { id, token } of p.objects) spans.push({ at: result.indexOf(id), length: id.length, nodes: [token] });
  for (const { open, word, close } of p.styles) {
    const phrase = translations[word.meta.index]?.trim();
    const alternatives = [phrase, ...(variants.get(word.content.trim().toLowerCase()) || [])];
    const text = alternatives.find(s => s && result.includes(s) && result.indexOf(s) === result.lastIndexOf(s));
    if (!text) return;
    spans.push({ at: result.indexOf(text), length: text.length, nodes: [open, literal(text), close] });
  }
  const nodes = [];
  let offset = 0;
  for (const { at, length, nodes: group } of spans.sort((a, b) => a.at - b.at)) {
    if (at < offset) return;
    if (at > offset) nodes.push(literal(result.slice(offset, at)));
    nodes.push(...group);
    offset = at + length;
  }
  if (offset < result.length) nodes.push(literal(result.slice(offset)));
  return nodes;
}

async function translateWithContext(doc, translate, { signal, retryOnError = true } = {}) {
  const candidates = doc.inline.filter(b => b.children.some(isObject) && b.children.some(t => t.meta));
  const plans = candidates.map(plan).filter(Boolean);
  const deferred = new Set(plans.flatMap(p => p.deferred));
  const indices = doc.texts.map((_, i) => i).filter(i => !deferred.has(i));
  const translations = new Array(doc.texts.length);
  const replacements = new Map();

  async function run(rows) {
    signal?.throwIfAborted();
    const values = rows.length ? await translate(rows) : [];
    signal?.throwIfAborted();
    if (!Array.isArray(values) || rows.length !== values.length || rows.some((_, i) => typeof values[i] !== 'string')) {
      throw new Error('翻译结果与输入段落不匹配。');
    }
    // Even the fallback must not display a synthetic marker accidentally
    // carried over by the translator from another row in the batch.
    return values.map((v, i) => /q\s*x/i.test(v) && !/q\s*x/i.test(rows[i]) ? rows[i] : v);
  }

  try {
    const first = await run([...plans.map(p => p.source), ...indices.map(i => doc.texts[i])]);
    indices.forEach((id, i) => { translations[id] = first[plans.length + i]; });
    plans.forEach((p, i) => {
      const nodes = restore(p, first[i], translations);
      if (nodes) {
        replacements.set(p.block, nodes);
        for (const id of p.deferred) deferred.delete(id);
      }
    });
  } catch (error) {
    if (!retryOnError || !plans.length || signal?.aborted || error.name === 'AbortError') throw error;
    return { html: doc.render(await run(doc.texts)), used: 0, fallback: candidates.length };
  }
  const retry = [...deferred];
  const result = await run(retry.map(i => doc.texts[i]));
  retry.forEach((id, i) => { translations[id] = result[i]; });
  return { html: doc.render(translations, replacements), used: replacements.size, fallback: candidates.length - replacements.size };
}

module.exports = { translateWithContext };
