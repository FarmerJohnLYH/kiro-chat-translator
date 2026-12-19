// Only a fixed translation RPC is available to the view.
function chatTranslatorBridge(view, vscode) {
  if (view.__ktInline) return;
  view.__ktInline = true;
  view.onDidReceiveMessage(async event => {
    if (event?.type !== 'kiroTranslate.inline' || typeof event.id !== 'string' ||
        !/^[a-z0-9-]{1,64}$/i.test(event.id)) return;
    const response = {type:'kiroTranslate.result', id:event.id};
    try {
      const ext=vscode.extensions.getExtension('YuanhaoLiu.kiro-chat-translator');
      if (ext) await ext.activate();
      response.data=await vscode.commands.executeCommand('kiroTranslate.inline',event.text);
    } catch(error) { response.error=error.message || '请检查翻译扩展是否启用。'; }
    await view.postMessage(response);
  });
}
