// Mount the official footer using its shipped React runtime. Test data is local.
const fs=require('fs'),path=require('path');
module.exports=function fixture(vscode,webview,text,side){
 const directory='/tmp/addons/kiro/packages/kiro-ui-agent-chat/dist';
 const files=fs.readdirSync(path.join(directory,'assets'));
 const moduleFile=files.find(n=>n.endsWith('.js')&&fs.readFileSync(path.join(directory,'assets',n),'utf8').includes('kiro-turn-usage-summary-actions'));
 const runtime=files.find(n=>/^HostCapabilitiesProvider-.*js$/.test(n));
 if(!moduleFile||!runtime)throw Error('Unknown Kiro build');
 const asset=n=>webview.asWebviewUri(vscode.Uri.file(path.join(directory,n))).toString();
 if(side==='right'){
   const file=path.join(directory,'assets',moduleFile);
   const src=fs.readFileSync(file,'utf8');
   const footer=src.match(/\((\w+),"PromptTurnFooter"\)/)[1];
   const session=src.match(/useContext\((\w+)\);if\(!\w+\)throw new Error\("Missing SessionContext/)[1];
   fs.appendFileSync(file,'\nexport{'+footer+' as Footer,'+session+' as Session};');
   const host=path.join(directory,'assets',runtime);
   const client=fs.readFileSync(host,'utf8').match(/\((\w+),"requireReactDomClient_production"\)/)?.[1]||'s0';
   fs.appendFileSync(host,'\nexport{'+client+' as runtime};');
 }
 return `<html><head><link rel="stylesheet" href="${asset('style.css')}"></head>
 <body id="${side}"><div id="root"></div><script type="module">
 window.vscode=acquireVsCodeApi();
 window.addEventListener('error',e=>window.vscode.postMessage({testError:e.message}));
 try {
 const a=await import("${asset('assets/'+runtime)}");
 const {Footer,Session}=await import("${asset('assets/'+moduleFile)}");
 const renderer=a.runtime().createRoot(document.querySelector('#root'));
 window.draw=(texts)=>renderer.render(a.j.jsx(Session,{value:{getState:()=>({}),getInitialState:()=>({}),subscribe:()=>()=>{}},children:a.j.jsx(a.H,{value:{},children:a.j.jsx(a.A,{value:()=>{},children:texts.map((text,i)=>a.j.jsxs('article',{children:[a.j.jsx('p',{children:text}),a.j.jsx(Footer,{usageEntries:[],elapsedTime:23000,hasMessageContent:true,getMarkdown:()=>text,requestIds:[]})]},i))})})}));
 draw(${JSON.stringify([text,'The output is stored in `other()`.'])});
 }catch(e){window.vscode.postMessage({testError:e.stack})}
 </script></body></html>`;
};
