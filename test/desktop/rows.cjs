// Disposable desktop test fixtures. No copies of vendor code are committed.
const fs=require('fs'),path=require('path');
module.exports=function(vscode,view,text,side,app,button){
 const root='/tmp/addons/';
 const uri=file=>view.asWebviewUri(vscode.Uri.file(file)).toString();
 const testRows=JSON.stringify([text,'The output is stored in `other()`.']);
 let script,head='';
 if(app==='claude'){
   const dir=root+'anthropic/webview/';
   const source=fs.readFileSync(dir+'index.js','utf8');
   if(!source.includes('function Jcn(')||!source.includes('try{gOn()}catch'))throw Error('Claude build changed');
   // Retain the shipped answer action component and runtime, omit app startup.
   script=source.split('try{gOn()}catch')[0]+
     'const testRenderer=obe.createRoot(document.querySelector("#root"));window.draw=texts=>testRenderer.render(texts.map((text,i)=>d("article",{children:[text,d(Jcn,{text})]},i)));';
   head='<link rel="stylesheet" href="'+uri(dir+'index.css')+'">';
 }else{
   const dir=root+'openai/webview/assets/async/';
   const file=fs.readdirSync(dir).find(n=>n.endsWith('.js')&&fs.readFileSync(dir+n,'utf8').includes('id:"assistantMessageContent.forkAriaLabel"'));
   const source=fs.readFileSync(dir+file,'utf8');
   const start=source.indexOf('function nN(e){'),end=source.indexOf('function nP(){',start);
   if(start<0||end<0||!source.slice(start,end).includes('__ktButton'))throw Error('Codex row not adapted');
   const host=root+'kiro/packages/kiro-ui-agent-chat/dist/assets/';
   const react=uri(host+fs.readdirSync(host).find(n=>/^HostCapabilitiesProvider-.*js$/.test(n)));
   // Exercise the actual compiled action row with local stand-ins for unrelated
   // menu, telemetry and account services. The getter must win over copyText.
   head='<style>.bar{display:flex}</style>';
   script=`const rt=await import("${react}"),a=rt.j,i=rt.c,w=rt.r,nb=[],M={J:()=>{}},b={w:()=>({formatMessage:()=>''})},f={L:()=>false},s={L:()=>null},B={},tG={},k={},tY={P:()=>false},nx={A:{}},c={A:()=>'bar'},l={m:{DefaultsProvider:({children})=>children}},S={v:({children})=>children},I={E:({children})=>children},_={i:()=>a.jsx('button',{children:'Copy'})};
    ${source.slice(start,end)}
    const renderer=rt.runtime().createRoot(document.querySelector('#root'));
    window.draw=texts=>renderer.render(texts.map((text,i)=>a.jsxs('article',{children:[a.jsx('p',{children:text}),a.jsx(nN,{copyText:"wrong fallback",getCopyText:()=>text})]},i)));`;
 }
 const file=path.join(root,app==='claude'?'anthropic':'openai','test-only.mjs');
 fs.writeFileSync(file,script+'\nwindow.draw('+testRows+');');
 return `<html><head>${head}</head><body id="${app}-${side}"><div id="root"></div><script>
 window.vscode=acquireVsCodeApi();window.__ktButton=(${button})(window.vscode);
 window.addEventListener('error',e=>window.vscode.postMessage({testError:e.message}));
 </script><script type="module" src="${uri(file)}"></script></body></html>`;
};
