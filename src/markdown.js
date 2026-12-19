'use strict';

const MarkdownIt = require('markdown-it');
const katex = require('katex');

// Recognize raw HTML so scripts and attributes don't enter the translation
// queue. Render the source literally, never as live HTML.
const md = new MarkdownIt({ html: true, linkify: true, breaks: true });
const escape = md.utils.escapeHtml;
const rules = md.renderer.rules;
rules.html_inline = (tokens, i) => escape(tokens[i].content);
rules.html_block = (tokens, i) => '<pre>' + escape(tokens[i].content) + '</pre>\n';

// A delimiter preceded by an odd number of backslashes is literal.
function findEnd(src, from, end, limit) {
  for (let i = src.indexOf(end, from); i >= 0 && i + end.length <= limit; i = src.indexOf(end, i + 1)) {
    let j = i;
    while (j > from && src[j - 1] === '\\') j--;
    if ((i - j) % 2 === 0) return i;
  }
  return -1;
}

// GFM splits table cells before it parses inline Markdown. Preserve literal
// pipes inside equations (including TeX norms) and inline code until then.
md.core.ruler.before('block', 'protect-table-pipes', state => {
  if (!state.src.includes('|') || !/^[ \t|:]*-{2,}[-|: \t]*$/m.test(state.src)) return;
  let code = 0xe000;
  while (code < 0xe100 && state.src.includes(String.fromCharCode(code))) code++;
  if (code === 0xe100) return;
  const marker = state.env.pipeMarker = String.fromCharCode(code);
  const lines = state.src.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.includes('|') || !/[$\x60\\]/.test(line)) continue;
    let rebuilt = '', start = 0;
    for (let j = 0; j < line.length; j++) {
      const pair = line.slice(j, j + 2);
      let opener, end;
      if (pair === '\\(' || pair === '\\[') {
        opener = pair;
        end = pair === '\\(' ? '\\)' : '\\]';
      } else if (line[j] === '\\') { j++; continue; }
      else if (line[j] === '$') opener = end = pair === '$$' ? '$$' : '$';
      else if (line[j] === '\x60') {
        let stop = j + 1;
        while (line[stop] === '\x60') stop++;
        opener = end = line.slice(j, stop);
      } else continue;
      const k = findEnd(line, j + opener.length, end, line.length);
      if (k < 0) { j += opener.length - 1; continue; }
      if (end === '$' && (/\s/.test(line[j+1]) !== /\s/.test(line[k-1]) || /\d/.test(line[k+1]))) continue;
      const stop = k + end.length;
      rebuilt += line.slice(start, j) + line.slice(j, stop).replaceAll('|', marker);
      start = stop;
      j = stop - 1;
    }
    lines[i] = rebuilt + line.slice(start);
  }
  state.src = lines.join('\n');
});
md.core.ruler.before('inline', 'restore-table-pipes', state => {
  const marker = state.env.pipeMarker;
  if (!marker) return;
  for (const token of state.tokens) {
    token.content = token.content.replaceAll(marker, '|');
    token.info = token.info.replaceAll(marker, '|');
  }
});

md.inline.ruler.before('escape', 'tex', (state, silent) => {
  const { src, pos, posMax } = state;
  const pair = src.slice(pos, pos + 2);
  const end = pair === '\\(' ? '\\)' : pair === '\\[' ? '\\]' :
    pair === '$$' ? '$$' : src[pos] === '$' ? '$' : '';
  if (!end) return false;
  const start = pos + end.length;
  const finish = findEnd(src, start, end, posMax);
  if (finish <= start) return false;
  // Don't turn prices such as "$5 or $10" into equations.
  if (end === '$' && (/\s/.test(src[start]) !== /\s/.test(src[finish - 1]) ||
      /\d/.test(src[finish + 1]) || !src.slice(start, finish).trim())) return false;
  if (!silent) {
    const token = state.push('tex', '', 0);
    token.content = src.slice(start, finish);
    token.markup = src.slice(pos, start);
  }
  state.pos = finish + end.length;
  return true;
});

// A displayed formula can interrupt a paragraph. Consume the whole block
// before Markdown gets a chance to parse list markers and TeX alignment.
md.block.ruler.before('fence', 'tex', (state, first, last, silent) => {
  if (state.sCount[first] - state.blkIndent >= 4) return false;
  const start = state.bMarks[first] + state.tShift[first];
  const mark = state.src.slice(start, start + 2);
  const end = mark === '$$' ? '$$' : mark === '\\[' ? '\\]' : '';
  if (!end) return false;
  const finish = findEnd(state.src, start + 2, end, state.eMarks[last - 1]);
  if (finish < 0) return false;
  let line = first;
  while (line < last && state.eMarks[line] < finish + 2) {
    if (!state.isEmpty(line) && state.sCount[line] < state.blkIndent) return false;
    line++;
  }
  if (line >= last || state.src.slice(finish + 2, state.eMarks[line]).trim()) return false;
  if (silent) return true;
  const token = state.push('tex', '', 0);
  token.map = [first, line + 1];
  token.markup = mark;
  token.content = state.getLines(first, line + 1, state.blkIndent, false).trim().slice(2, -2);
  state.line = line + 1;
  return true;
}, { alt: ['paragraph', 'reference', 'blockquote', 'list'] });

function typeset(tex, displayMode) {
  try {
    if (tex.length <= 16384) {
      return katex.renderToString(tex, {
        displayMode, trust: false, throwOnError: true, strict: 'ignore',
        maxExpand: 512, maxSize: 32
      });
    }
  } catch { /* Unknown LaTeX commands should still be readable. */ }
  return '<code class="tex-fallback">' + escape(tex) + '</code>';
}

rules.tex = (tokens, i) => {
  const t = tokens[i];
  return typeset(t.content, t.markup === '$$' || t.markup === '\\[') + (t.block ? '\n' : '');
};
const fence = rules.fence;
rules.fence = (tokens, i, ...args) => /^(math|katex|tex|latex)(?:\s|$)/i.test(tokens[i].info.trim())
  ? typeset(tokens[i].content, true) + '\n' : fence(tokens, i, ...args);

// No tracking pixels, command URIs, local files or scripts in the preview.
rules.image = (tokens, i) => '<span class="md-image">[' + escape(tokens[i].content || '图片') + ']</span>';
rules.link_open = (tokens, i) => {
  const href = tokens[i].attrGet('href') || '';
  return /^https?:\/\//i.test(href)
    ? '<a href="' + escape(href) + '" rel="noreferrer noopener">' : '<a>';
};

// Translate only text leaves. Never parse translation output as Markdown,
// HTML or TeX. Every render uses the unmodified original token tree.
rules.text = (tokens, i, options, env) => {
  const t = tokens[i];
  if(env.streaming && Number.isInteger(t.meta?.index)){
    return escape(t.meta.before)+'<span data-kt-part="'+t.meta.index+'">'+escape(env.streaming[t.meta.index]||'')+'</span>'+escape(t.meta.after);
  }
  const value = t.meta && env.translations?.[t.meta.index];
  if (typeof value !== 'string' || !value.trim()) return escape(t.content);
  return escape(t.meta.before + value.trim() + t.meta.after);
};

function prepare(rawMarkdown, target='zh') {
  const tokens = md.parse(rawMarkdown, {});
  const texts = [];
  for (const block of tokens) {
    if (block.type !== 'inline') continue;
    let autoLink = false;
    let literalTag;
    for (const t of block.children) {
      if (t.type === 'html_inline') {
        const tag = t.content.match(/^<(\/?)(code|pre|script|style|textarea)\b/i);
        if (tag && !tag[1]) literalTag = tag[2].toLowerCase();
        else if (tag && literalTag === tag[2].toLowerCase()) literalTag = undefined;
      }
      if (t.type === 'link_open') autoLink = t.info === 'auto';
      if (t.type === 'link_close') autoLink = false;
      if (literalTag || autoLink || t.type !== 'text') continue;
      const text = t.content.trim();
      // Skip numbers, punctuation, Han-only fragments and URLs left in
      // explicit link labels or unsupported schemes.
      if (!(target==='zh' ? /[^\P{L}\p{Script=Han}]/u : /\p{L}/u).test(text) || md.linkify.test(text) ||
          /:\/\/|(?:mailto|javascript|data|command|vscode):\S|<\/?[a-z][^<>]*>/i.test(text)) continue;
      const start = t.content.indexOf(text);
      t.meta = { index: texts.length, before: t.content.slice(0, start), after: t.content.slice(start + text.length) };
      texts.push(text);
    }
  }
  // Contextual translation can reorder inline tokens, never raw HTML. Leave
  // the source tree intact so toggling back always shows the original.
  function render(translations, replacements) {
    const body = replacements?.size ? tokens.map(t => replacements.has(t)
      ? { ...t, children: replacements.get(t) } : t) : tokens;
    return md.renderer.render(body, md.options, { translations });
  }
  return { texts, render, skeleton:initial=>md.renderer.render(tokens,md.options,{streaming:initial||[]}), inline: tokens.filter(t => t.type === 'inline') };
}

module.exports = { prepare };
