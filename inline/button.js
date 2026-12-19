function messageTranslationButton(api) {
  const pending=new Map();
  function request(text) {
    return new Promise((resolve,reject)=>{
      const id=crypto.randomUUID();
      const timer=setTimeout(()=>{
        pending.delete(id);
        reject(Error('翻译超时，请检查扩展已启用。'));
      },text===undefined ? 10000 : 900000);
      pending.set(id,({data,error})=>{
        clearTimeout(timer);
        if(error || !data) reject(Error(error || '请更新翻译扩展。'));
        else resolve(data);
      });
      const event={type:'kiroTranslate.inline',id};
      if(text!==undefined)event.text=text;
      api.postMessage(event);
    });
  }
  window.addEventListener('message',({data})=>{
    if(data?.type!=='kiroTranslate.result') return;
    const done=pending.get(data.id);
    pending.delete(data.id);
    done?.(data);
  });
  let prefs;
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
    const box=document.createElement('section');
    box.className='kt-inline-result';
    box.setAttribute("data-markdown-copy","exclude");
    box.setAttribute('aria-live','polite');
    box.style.cssText='margin:6px 0 12px;padding:6px 10px;border-left:2px solid var(--vscode-textLink-foreground,#ad98ef);box-sizing:border-box;flex:none;min-height:40px;max-height:55vh;max-width:100%;overflow:auto;overflow-wrap:anywhere;white-space:normal;font-size:inherit;line-height:1.6;user-select:text';
    // A virtualized turn may reserve only the original footer height.
    // Keep normal replies inline, promoting the result only when clipped.
    let popup;
    function fit(){
      if(!box.isConnected||box.hidden||popup?.open)return;
      const rect=box.getBoundingClientRect();
      let clipped=rect.height<30;
      for(let parent=box.parentElement;parent&&parent!==document.body;parent=parent.parentElement){
        const css=getComputedStyle(parent), bounds=parent.getBoundingClientRect();
        if(['hidden','clip'].includes(css.overflowY)&&rect.bottom>bounds.bottom+2){clipped=true;break;}
        if(['auto','scroll'].includes(css.overflowY))break;
      }
      if(!clipped) {box.scrollIntoView({block:'nearest'});return;}
      popup=document.createElement('dialog');
      popup.style.cssText='width:min(92vw,740px);max-height:76vh;box-sizing:border-box;overflow:auto;color:var(--vscode-foreground,#ddd);background:var(--vscode-editor-background,#202024);border:1px solid var(--vscode-panel-border,#555);border-radius:8px;padding:12px';
      const close=document.createElement('button');
      close.textContent='关闭译文 ×';
      close.style.cssText='cursor:pointer;background:transparent;border:0;color:inherit;float:right';
      close.onclick=()=>popup.close();
      const copy=box.cloneNode(true);
      copy.removeAttribute('hidden');
      copy.style.cssText='clear:both;overflow-wrap:anywhere;line-height:1.6;user-select:text;padding:8px 0';
      popup.append(close,copy);
      document.body.append(popup);
      popup.onclose=()=>{popup.remove();box.hidden=true;};
      box.hidden=true;
      popup.showModal();
    }
    prefs ??= request();
    prefs.then(({position,language})=>{
      btn.title='翻译为'+language;
      const left=position==='left';
      if(app==='kiro' && left) {
        // Keep the React-owned anchor in place. The control sits beside usage.
        bar.prepend(btn);
        const observer=new MutationObserver(()=>{
          if(!node.isConnected){btn.remove();box.remove();observer.disconnect();}
        });
        observer.observe(bar,{childList:true,subtree:true});
      } else {
        node.style.order=left?'-100':'100';
        node.style[left?'marginRight':'marginLeft']='auto';
      }
    }).catch(()=>{prefs=undefined;});
    let saved,complete=false;
    node.ktRefresh=()=>{
      if(box.isConnected && saved!==node.ktRead?.()){
        popup?.close();
        box.remove();
        complete=false;
      }
    };
    btn.onclick=async event=>{
      event.preventDefault();event.stopPropagation();
      if(!event.isTrusted || btn.disabled) return;
      const text=node.ktRead?.();
      if(complete && text===saved && box.isConnected) {
        box.hidden=!box.hidden;
        if(!box.hidden)requestAnimationFrame(fit);
        return;
      }
      complete=false;
      saved=text;
      box.hidden=false;
      bar.after(box);
      // A virtualized chat can remove the action row while keeping its parent.
      node.ktObserver?.disconnect();
      const observer=node.ktObserver=new MutationObserver(()=>{
        if(!node.isConnected || !box.isConnected) {
          observer.disconnect();
          popup?.close();box.remove();
        }
      });
      observer.observe(bar.parentElement,{childList:true,subtree:true});
      btn.disabled=true;
      box.textContent='正在离线翻译…';
      try {
        if(typeof text!=='string'||!text.trim()) throw Error('这条回复还没有正文。');
        const result=await request(text);
        if(!node.isConnected || text!==node.ktRead?.()) {box.remove();return;}
        // The host escapes raw HTML and renders KaTeX. Drop links and active elements.
        const tmp=document.createElement('template');
        tmp.innerHTML=result.html;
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
        box.replaceChildren(tmp.content);
        complete=true;
      } catch(e) {box.textContent=e.message;complete=false;}
      finally {btn.disabled=false;requestAnimationFrame(fit);}
    };
  };
}
