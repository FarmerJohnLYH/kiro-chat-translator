// The host supplies the Kiro installation key. Never take a target or command
// name from the view, or let a webview message initiate a restore.
function chatTranslatorBridge(view, vscode, kiroKey) {
  if (view.__ktInline) return;
  view.__ktInline = true;
  const jobs = new Map();
  let relay=false;
  view.onDidDispose?.(()=>{for(const job of jobs.values())job.abort();jobs.clear();});
  view.onDidReceiveMessage(async event => {
    if(kiroKey && event?.type==='kiroTranslate.readState' && typeof event.failed==='boolean'){
      try{await vscode.commands.executeCommand('kiroTranslate.kiroAdapterState',kiroKey,event.failed);}
      catch{} // A disabled translator should not break the chat.
      return;
    }
    if(typeof event?.id!=='string'||!/^[a-z0-9-]{1,64}$/i.test(event.id))return;
    const id=event.id;
    if(event.type==='kiroTranslate.cancel'){jobs.get(id)?.abort();return;}
    const background=event.type==='kiroTranslate.prefetch';
    if((!background && event.type!=='kiroTranslate.inline')||jobs.has(id))return;
    const job=new AbortController();
    jobs.set(id,job);
    const response={type:'kiroTranslate.result',id};
    try {
      const ext=vscode.extensions.getExtension('YuanhaoLiu.kiro-chat-translator');
      const api=await ext?.activate();
      if(job.signal.aborted)return;
      const send=delta=>{
        if(!background&&!job.signal.aborted)Promise.resolve(view.postMessage({type:'kiroTranslate.delta',id,delta})).catch(()=>job.abort());
      };
      if(typeof event.text!=='string'){
        if(background)return;
        response.data=await vscode.commands.executeCommand('kiroTranslate.inline',undefined,event.layout);
        relay=response.data?.relay===true;
      }else if(background && api?.prefetchInline){
        response.data=await api.prefetchInline(event.text,job.signal);
      }else if(!background && api?.streamInline){
        response.data=await api.streamInline(event.text,send,job.signal);
      }else if(relay){
        const command=(...args)=>vscode.commands.executeCommand(...args);
        const ticket=await command('kiroTranslate.openInline',event.text,background);
        const cancel=()=>Promise.resolve(command('kiroTranslate.pollInline',ticket,true)).catch(()=>{});
        if(job.signal.aborted){cancel();return;}
        job.signal.addEventListener('abort',cancel,{once:true});
        try{
          while(!job.signal.aborted){
            const page=await command('kiroTranslate.pollInline',ticket);
            if(page.error)throw Error(page.error);
            if(page.data){response.data=page.data;break;}
            for(const delta of page.deltas)send(delta);
          }
        }finally{job.signal.removeEventListener('abort',cancel);}
      }else if(background)response.data={prefetched:false};
      else response.data=await vscode.commands.executeCommand('kiroTranslate.inline',event.text,event.layout);
    } catch(error) { response.error=error.message||'请检查翻译扩展是否启用。'; }
    finally{jobs.delete(id);}
    if(!job.signal.aborted)await view.postMessage(response);
  });
}
