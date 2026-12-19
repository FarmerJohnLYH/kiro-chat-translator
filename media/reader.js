'use strict';
(() => {
  const api = acquireVsCodeApi();
  const el = id => document.getElementById(id);
  const send = (type, extra = {}) => api.postMessage({ type, ...extra });
  const tabs = Array.from(document.querySelectorAll('[data-mode]'));
  const content = el('content');
  let state = {};
  let current = 'zh';
  let timer;

  for (const id of ['latest', 'pick', 'clipboard', 'stop']) {
    el(id).onclick = () => send(id);
  }
  el('engine').onclick = () => send('model');
  el('language').onclick = () => send('language');
  el('history').onclick = () => send('pick');

  // Both HTML documents were independently rendered by the extension. Do not
  // concatenate untrusted markdown or model output into an HTML template.
  function nodes(html) {
    const template = document.createElement('template');
    template.innerHTML = html;
    return Array.from(template.content.childNodes).filter(x => x.nodeType === 1 || x.textContent.trim());
  }
  function show(mode,keepPosition=false) {
    current = mode;
    tabs.forEach(tab => {
      tab.disabled = !state.zh && tab.dataset.mode !== 'source';
      tab.setAttribute('aria-pressed', String(tab.dataset.mode === mode));
    });
    content.replaceChildren();
    if (mode === 'both') {
      const original = nodes(state.source);
      const chinese = nodes(state.zh);
      for (let i = 0; i < Math.max(original.length, chinese.length); i++) {
        const a = original[i], b = chinese[i];
        if (a && b && !a.isEqualNode(b)) {
          const muted = document.createElement('div');
          muted.className = 'original';
          muted.appendChild(a);
          content.appendChild(muted);
        }
        content.appendChild(b || a);
      }
    } else if (state[mode]) content.append(...nodes(state[mode]));
    if(!keepPosition)window.scrollTo(0, 0);
  }
  tabs.forEach(tab => { tab.onclick = () => show(tab.dataset.mode); });

  el('copy').onclick = () => {
    // Avoid the duplicate accessible text and HTML content inside KaTeX.
    const temp = content.cloneNode(true);
    temp.removeAttribute('id');
    temp.className = 'copy-source';
    temp.querySelectorAll('.katex').forEach(math => {
      const tex = math.querySelector('annotation')?.textContent;
      const display = math.closest('.katex-display');
      const mark = display ? '$$' : '$';
      if (tex) (display || math).replaceWith(document.createTextNode(mark + tex + mark));
    });
    document.body.append(temp);
    const text = temp.innerText;
    temp.remove();
    send('copy', { text });
  };

  function progress(done, total) {
    el('progress').firstElementChild.style.width = (total ? 100 * done / total : 6) + '%';
    if (total && total > 8) el('notice').textContent = '正在翻译 ' + done + ' / ' + total;
  }

  window.addEventListener('message', event => {
    const value = event.data;
    if (value?.type === 'delta' && state.busy) {
      if(value.html)content.replaceChildren(...nodes(value.html));
      if(Number.isInteger(value.index)){
        const leaf=content.querySelector('[data-kt-part="'+value.index+'"]');
        if(leaf)leaf.textContent=value.value;
      }
      return;
    }
    if (value?.type === 'progress') return progress(value.done, value.total);
    if (value?.type === 'copied') {
      clearTimeout(timer);
      el('copy').textContent = value.ok ? '已复制' : '复制失败';
      timer = setTimeout(() => { el('copy').textContent = '复制'; }, 1600);
      return;
    }
    if (value?.type !== 'view') return;
    const keepPosition=state.busy&&value.zh;
    state = value;
    el('engine').textContent = (value.engine || '快速英中') + ' ⌄';
    el('language').textContent = (value.language || '简体中文') + ' ⌄';
    el('title').textContent = value.title || 'Kiro 回复';
    el('pick').title = value.title ? value.title + ' · 选择其他回复' : '选择其他回复';
    el('notice').textContent = value.notice || '';
    el('notice').className = value.failed ? 'error' : '';
    el('actions').hidden = !!value.busy || !!value.zh;
    el('stop').hidden = el('progress').hidden = !value.busy;
    document.querySelector('.tabs').hidden = !value.source;
    el('copy').hidden = !value.source || !!value.busy;
    if (value.busy) progress(0, 0);
    show(value.zh ? 'zh' : 'source',keepPosition);
  });
  send('ready');
})();

