function messageTranslationButton(api) {
  const pending=new Map();
  function request(text,onDelta,signal,background=false) {
    return new Promise((resolve,reject)=>{
      const id=crypto.randomUUID();
      function cancel(){
        if(!pending.delete(id))return;
        clearTimeout(timer);
        api.postMessage({type:'kiroTranslate.cancel',id});
        reject(Error('已取消'));
      }
      signal?.addEventListener('abort',cancel,{once:true});
      const timer=setTimeout(()=>{
        api.postMessage({type:'kiroTranslate.cancel',id});
        pending.delete(id);
        reject(Error('翻译超时，请检查扩展已启用。'));
      },text===undefined ? 10000 : 900000);
      pending.set(id,({data,error})=>{
        signal?.removeEventListener('abort',cancel);
        clearTimeout(timer);
        if(error || !data) reject(Error(error || '请更新翻译扩展。'));
        else resolve(data);
      });
      pending.get(id).onDelta=onDelta;
      const event={type:background?'kiroTranslate.prefetch':'kiroTranslate.inline',id,layout:'flow-2'};
      if(text!==undefined)event.text=text;
      api.postMessage(event);
    });
  }
  window.addEventListener('message',({data})=>{
    if(data?.type==='kiroTranslate.delta')return pending.get(data.id)?.onDelta?.(data.delta);
    if(data?.type!=='kiroTranslate.result') return;
    const done=pending.get(data.id);
    pending.delete(data.id);
    done?.(data);
  });
  let prefs,readFailed=false;
  function reportRead(failed){
    if(failed===readFailed)return;
    readFailed=failed;
    api.postMessage({type:'kiroTranslate.readState',failed});
  }
  // The host keeps any translations. No hidden copy of the rendered reply,
  // background stream of tokens, history walk, or scroll changes in the view.
  let latest, timer, background;
  function stopBackground() {
    clearTimeout(timer);
    background?.abort();
    background=undefined;
  }
  function longEnglish(text) {
    if(typeof text!=='string'||text.length<240||text.length>32768)return false;
    const prose=text.replace(/^ {0,3}(?:`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}(?:`{3,}|~{3,})|(?![\s\S]))/gm,' ')
      .replace(/`[^`\n]+`/g,' ');
    const letters=prose.match(/\p{L}/gu)?.length||0;
    const english=prose.match(/[a-z]/gi)?.length||0;
    return english>=120 && english*2>letters &&
      /\b(the|this|that|your|you|are|and|which|with|for|not|will|from|when|how|there|should|would|can|then|was|have|has|cannot|please)\b/i.test(prose) &&
      (prose.match(/\b[a-z]{2,}\b/gi)?.length||0)>=20;
  }
  function schedule() {
    clearTimeout(timer);
    const item=latest;
    if(!item?.near || document.hidden){stopBackground();return;}
    timer=setTimeout(()=>{
      if(item!==latest)return;
      if(!item.node.isConnected || document.hidden || item.bar.closest('[hidden],[aria-hidden="true"]') ||
         !item.bar.getClientRects().length || getComputedStyle(item.bar).visibility!=='visible'){
        stopBackground();return;
      }
      let text;
      try { text=item.node.ktRead?.(); } catch { return; }
      if(text===item.previous)return;
      stopBackground();
      if(item.clicked(text) || !longEnglish(text))return;
      item.previous=text;
      const job=background=new AbortController();
      request(text,undefined,job.signal,true).catch(()=>{}).finally(()=>{
        if(background===job)background=undefined;
      });
    },350);
  }
  const near=typeof IntersectionObserver==='function' && new IntersectionObserver(entries=>{
    for(const entry of entries) {
      if(entry.target!==latest?.bar)continue;
      if(!latest.node.isConnected){release();return;}
      latest.near=entry.isIntersecting;
      schedule();
    }
  },{rootMargin:'0px 0px '+Math.max(innerHeight,400)*2+'px 0px'});
  const detached=new MutationObserver(()=>{
    if(latest && !latest.node.isConnected)release();
  });
  function release(){
    stopBackground();
    near.disconnect();
    detached.disconnect();
    if(latest)latest.previous=undefined;
    latest=undefined;
  }
  document.addEventListener('visibilitychange',schedule);
  window.addEventListener('pagehide',()=>{stopBackground();reportRead(false);});
  function consider(item) {
    if(!near || !item.node.isConnected)return;
    if(latest===item){schedule();return;}
    // React can refresh older mounted rows after the newest action row.
    if(latest?.node.isConnected &&
       (item.node.compareDocumentPosition(latest.node)&Node.DOCUMENT_POSITION_FOLLOWING))return;
    release();
    latest=item;
    detached.observe(item.bar,{childList:true,subtree:true});
    near.observe(item.bar);
  }
  const icon='<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.3"><path d="M1.25 3.25h8.4M5.5 1.35v1.9M3.15 5.1c.95 2.6 2.15 3.95 4.4 5.35M7.9 3.5c-.75 4-2.95 6.6-6.35 8.3M7.7 14.45l3.4-8.5 3.45 8.5M9 11.5h4.25"/></svg>';
  return function mount(node,read,app) {
    if(!node) return;
    node.ktRead=read;
    if(node.ktAttached) {node.ktRefresh?.();return;}
    node.ktAttached=true;
    const btn=document.createElement('button');
    btn.type='button';
    btn.innerHTML=icon;
    btn.title='翻译此回复';
    btn.setAttribute('aria-label',btn.title);
    btn.style.cssText='display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border:0;border-radius:4px;color:inherit;background:transparent;cursor:pointer;opacity:.82';
    btn.onmouseenter=()=>btn.style.background='var(--vscode-toolbar-hoverBackground,#8883)';
    btn.onmouseleave=()=>btn.style.background='transparent';
    node.style.display='inline-flex';
    node.append(btn);
    const bar=app==='kiro'?node.closest('.kiro-turn-usage-summary'):node.parentElement;
    if(!bar) return;
    const box=document.createElement('div');
    box.className='kt-inline-result';
    box.setAttribute('data-kt-layout','flow-2');
    box.setAttribute("data-markdown-copy","exclude");
    box.setAttribute('aria-live','polite');
    box.style.cssText='margin:6px 0 12px;padding:6px 10px;border-left:2px solid var(--vscode-textLink-foreground,#ad98ef);box-sizing:border-box;flex:0 0 auto!important;grid-column:1 / -1;align-self:stretch;width:100%;min-width:0;max-width:100%;min-height:max-content!important;height:auto!important;max-height:none!important;overflow:visible!important;overflow-wrap:anywhere;white-space:normal;font-size:inherit;line-height:1.6;user-select:text';
    // In Kiro the footer and the reply are direct children of the same flex
    // column. Keep the first lines in view even when a cached reply arrives
    // in a single frame. User input immediately gives scroll control back.
    const timeline=app==='kiro' && bar.closest('.session-view-content');
    let reading;
    function beginReading(){
      cancelAnimationFrame(settleFrame);
      reading?.abort();
      if(!timeline || !timeline.clientHeight)return;
      const controller=reading=new AbortController();
      const stop=()=>controller.abort();
      for(const name of ['wheel','touchstart','pointerdown','keydown']){
        window.addEventListener(name,stop,{capture:true,passive:true,signal:controller.signal});
      }
      const rect=timeline.getBoundingClientRect();
      const footer=bar.getBoundingClientRect().bottom-rect.top;
      const start=timeline.scrollTop;
      controller.align=()=>{
        if(controller.signal.aborted || !box.offsetHeight)return;
        // Scroll only the chat, never the surrounding IDE or a nested result.
        const top=box.getBoundingClientRect().top-timeline.getBoundingClientRect().top+timeline.scrollTop;
        const room=Math.max(0,timeline.clientHeight-Math.min(footer,96,timeline.clientHeight*.3));
        const shift=top-start+Math.min(room,box.offsetHeight+12)-timeline.clientHeight;
        const target=start+Math.max(0,shift);
        if(Math.abs(timeline.scrollTop-target)>1)timeline.scrollTop=target;
      };
    }
    // A fixed-height footer cannot grow. Move just the translation out of
    // clipping containers, never resize the chat viewport or open a dialog.
    let frame=0,settleFrame=0;
    const formulaWidths=new WeakMap();
    function fitFormulas(){
      const width=box.clientWidth;
      if(!width)return;
      for(const math of box.querySelectorAll('math')){
        if(formulaWidths.get(math)===width)continue;
        formulaWidths.set(math,width);
        math.style.removeProperty('zoom');
        const row=math.querySelector(':scope > semantics > mrow');
        if(row)row.style.removeProperty('display');
        if(!math.clientWidth || math.scrollWidth<=math.clientWidth+1)continue;
        // Only wrap an oversized outer row. Never split a nested fraction,
        // exponent or limit. Scale a single unbreakable matrix as a last resort.
        if(row)row.style.cssText='display:flex;flex-wrap:wrap;align-items:baseline;justify-content:center;gap:.25em';
        if(math.scrollWidth>math.clientWidth+1)
          math.style.zoom=String((math.clientWidth-1)/math.scrollWidth);
      }
    }
    function place(){
      frame=0;
      if(!node.isConnected || !box.isConnected || box.hidden)return;
      fitFormulas();
      let anchor=bar;
      for(let p=bar.parentElement;p&&p!==document.body;p=p.parentElement){
        // Codex measures a turn asynchronously. Escaping its transient clip
        // would put the result outside the row used for virtualization.
        if(p===timeline || p.matches('[data-turn-key],[data-virtualized-turn]'))break;
        const css=getComputedStyle(p);
        if(['auto','scroll'].includes(css.overflowY)){
          // A scrollable wrapper around just the action row is not the chat.
          if(p.firstElementChild===anchor && p.lastElementChild===box &&
             anchor.nextElementSibling===box && p.scrollHeight>p.clientHeight+1 &&
             !p.matches('main,[role="log"],[role="feed"]') && p.parentElement!==document.body){
            anchor=p;
            continue;
          }
          break;
        }
        const horizontal=css.display.includes('flex')&&css.flexDirection.startsWith('row');
        if(horizontal&&anchor.parentElement===p)anchor=p;
        if(['hidden','clip'].includes(css.overflowY)&&p.contains(box)&&
           box.getBoundingClientRect().bottom>p.getBoundingClientRect().bottom+1)anchor=p;
      }
      if(anchor!==bar && anchor.contains(box))anchor.after(box);
      reading?.align();
      if(!running && reading && !reading.signal.aborted){
        cancelAnimationFrame(settleFrame);
        const session=reading;
        settleFrame=requestAnimationFrame(()=>{session.align();session.abort();});
      }
    }
    function fit(){
      if(!frame)frame=requestAnimationFrame(place);
    }
    let running,stream;
    // Stage later Markdown off-DOM. A cached suffix, code fence, or empty
    // list must not open a gap below the line currently being translated.
    function stage(fragment){
      const leaves=new Map();
      const steps=[];
      let pending=[];
      function collect(parent,content){
        for(const child of [...content.childNodes]){
          pending.push([parent,child]);
          if(child.hasAttribute?.('data-kt-part')){
            leaves.set(Number(child.dataset.ktPart),child);
            steps.push({leaf:child,pending});
            pending=[];
          }else if(child.querySelector?.('[data-kt-part]')){
            collect(child,child);
            child.replaceChildren();
          }
        }
      }
      collect(box,fragment);
      let at=0;
      return (index,value)=>{
        const leaf=leaves.get(index);
        if(leaf && typeof value==='string')leaf.textContent=value;
        while(at<steps.length && steps[at].leaf.textContent){
          for(const [parent,child] of steps[at++].pending)parent.append(child);
        }
      };
    }
    function draw(html,partial=false){
        // The host escapes raw HTML and renders KaTeX. Drop links and active elements.
        const tmp=document.createElement('template');
        tmp.innerHTML=html;
        tmp.content.querySelectorAll('script,style,iframe,embed,object,img,video,audio,form,link,meta,base,foreignObject').forEach(e=>e.remove());
        for(const el of tmp.content.querySelectorAll('*')) {
          for(const name of el.getAttributeNames()) if(/^on|href|src|action/i.test(name)) el.removeAttribute(name);
        }
        // The host may have no KaTeX fonts or CSS. Chromium supports MathML.
        for (const math of tmp.content.querySelectorAll('.katex')) {
          const formula=math.querySelector('math');
          if(formula) {
            formula.querySelectorAll('annotation').forEach(n=>n.remove());
            math.replaceChildren(formula);
          }
        }
        format(tmp.content);
        stream=undefined;
        if(partial && tmp.content.querySelector('[data-kt-part]')){
          box.replaceChildren();
          stream=stage(tmp.content);
        }else box.replaceChildren(tmp.content);
    }
    function removeResult(){
      running?.abort();
      running=undefined;
      stream=undefined;
      reading?.abort();
      cancelAnimationFrame(settleFrame);
      btn.removeAttribute('aria-busy');
      btn.title='翻译此回复';
      node.ktObserver?.disconnect();
      node.ktSize?.disconnect();
      if(frame)cancelAnimationFrame(frame);
      frame=0;
      box.remove();
    }
    function format(fragment){
      for(const el of fragment.querySelectorAll('pre,code,table,td,th,blockquote,p,ul,ol,li,a,h1,h2,h3,h4,h5,h6,.katex,.katex-display,math')){
        el.style.setProperty('max-height','none','important');
        el.style.setProperty('height','auto','important');
        el.style.setProperty('overflow','visible','important');
        el.style.maxWidth='100%';
        el.style.boxSizing='border-box';
        el.style.setProperty('overflow-wrap','anywhere','important');
        if(el.matches('pre,code'))el.style.setProperty('white-space','pre-wrap','important');
        if(el.matches('table')){el.style.width='100%';el.style.tableLayout='fixed';}
        if(el.matches('td,th'))el.style.whiteSpace='normal';
      }
    }
    prefs ??= request();
    prefs.then(({position,language,pretranslate})=>{
      btn.title='翻译为'+language;
      const left=position==='left';
      if(app==='kiro' && left) {
        // Keep the React-owned anchor in place. The control sits beside usage.
        bar.prepend(btn);
        const observer=new MutationObserver(()=>{
          if(!node.isConnected){btn.remove();removeResult();observer.disconnect();}
        });
        observer.observe(bar,{childList:true,subtree:true});
      } else {
        node.style.order=left?'-100':'100';
        node.style[left?'marginRight':'marginLeft']='auto';
      }
      if(pretranslate===true){
        const item={node,bar,clicked:text=>text===saved};
        node.ktConsider=()=>consider(item);
        node.ktConsider();
      }
    }).catch(()=>{prefs=undefined;});
    let saved,complete=false,fallback=false;
    const invalid=Symbol();
    function currentReply(){
      try{
        const text=node.ktRead?.();
        return text==null || typeof text==='string' ? text : invalid;
      }catch{return invalid;}
    }
    node.ktRefresh=()=>{
      node.ktConsider?.();
      if(box.isConnected && saved!==currentReply()){
        removeResult();
        complete=false;
      }
    };
    btn.onclick=async event=>{
      event.preventDefault();event.stopPropagation();
      if(!event.isTrusted || btn.disabled) return;
      if(running){removeResult();return;}
      // Only a user-initiated Kiro read can flag an adapter failure. Empty
      // replies, cancellations, prefetch and model errors are unrelated.
      const text=currentReply();
      if(app==='kiro'){
        if(text===invalid)reportRead(true);
        else if(text?.trim())reportRead(false);
      }
      if(complete && text===saved && box.isConnected) {
        box.hidden=!box.hidden;
        if(!box.hidden){beginReading();bar.after(box);fit();}
        else reading?.abort();
        return;
      }
      complete=false;
      saved=text;
      beginReading();
      box.hidden=false;
      bar.after(box);
      // A virtualized chat can remove the action row while keeping its parent.
      node.ktObserver?.disconnect();
      const observer=node.ktObserver=new MutationObserver(()=>{
        if(!node.isConnected || !box.isConnected) {
          removeResult();
        }
      });
      observer.observe(bar.parentElement,{childList:true,subtree:true});
      // Watch for host removal when the sibling was moved outside the footer.
      if(bar.parentElement.parentElement)observer.observe(bar.parentElement.parentElement,{childList:true});
      node.ktSize?.disconnect();
      node.ktSize=new ResizeObserver(fit);
      node.ktSize.observe(box);
      const job=running=new AbortController();
      btn.setAttribute('aria-busy','true');
      btn.title='停止翻译并收起';
      // Cached replies normally arrive in one round trip. Keep the busy state
      // accessible immediately, without briefly flashing a placeholder.
      box.style.display='none';
      box.replaceChildren();
      const waiting=setTimeout(()=>{
        if(running!==job)return;
        box.textContent='正在离线翻译…';
        box.style.removeProperty('display');
        fit();
      },100);
      try {
        if(text===invalid)throw Error('无法读取这条回复，请重试。');
        if(!text?.trim()) throw Error('这条回复还没有正文。');
        const result=await request(text,delta=>{
          if(running!==job)return;
          if(!node.isConnected||text!==currentReply()){removeResult();return;}
          clearTimeout(waiting);
          box.style.removeProperty('display');
          if(delta.html)draw(delta.html,true);
          stream?.(delta.index,delta.value);
          fit();
        },job.signal);
        if(running!==job)return;
        if(!node.isConnected || text!==currentReply()) {removeResult();return;}
        fallback=result.lowMemory?'memory':result.fallback;
        draw(result.html);
        complete=true;
      } catch(e) {if(running===job){box.textContent=e.message;complete=false;}}
      finally {
        clearTimeout(waiting);
        if(running===job){
          stream=undefined;
          box.style.removeProperty('display');
          running=undefined;
          btn.removeAttribute('aria-busy');
          btn.title=complete?(fallback==='memory'?'可用内存偏低，已切换到快速英中模型。收起或展开译文':fallback?'本地大模型不可用，已自动改用内置模型。收起或展开译文':'收起或展开译文'):'翻译此回复';
          fit();
        }
      }
    };
  };
}
