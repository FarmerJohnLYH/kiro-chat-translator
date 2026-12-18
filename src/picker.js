'use strict';
const { groups, ranked, reference, detail, resolveModel } = require('./models');
const { samples, evaluate } = require('./quality');
const { translateCompatible } = require('./engine');
const { translateOffline } = require('./offline');

const scoreKey = 'kiroTranslate.scores.enZh.v1';
function modelUI(vscode, ctx, options) {
  const {window:win, workspace} = vscode;
  const where = vscode.env.remoteName && ctx.extension?.extensionKind !== 1 ? 'SSH 远端' : '本机';
  const scores = () => ctx.globalState?.get(scoreKey) || {};
  const separator = label => ({label,kind:vscode.QuickPickItemKind?.Separator ?? -1});
  let benchmarking, output;
  function choices(opts, multi) {
    const items = [];
    let section;
    for (const {m,result} of ranked(opts,scores())) {
      const group = result ? '本机工程题 · 关键事实通过数 ↓' : groups[m.group];
      if (section !== group) items.push(separator(section=group));
      const mark = result ? result.passed + '/' + samples.length + ' 句' : reference(m);
      const active = opts.provider === m.id;
      items.push({
        label:(active && !multi ? '$(check) ' : '') + m.label,
        description:[m.kind, mark, active ? '当前' : ''].filter(Boolean).join(' · '),
        detail:detail(m) + (m.local ? ' · ' + where : ''),
        id:m.id, picked:multi && (active || m.id==='offline')
      });
    }
    return items;
  }
  async function editToken(c) {
    if (!c.keyId) {
      void win.showInformationMessage('该模型不需要密钥。若要配置其他接口，请先选择模型。');
      return false;
    }
    const value = await win.showInputBox({title:'设置翻译密钥 · ' + c.label,
      prompt:c.url + '  ·  提交空值可清除该接口的密钥',password:true,ignoreFocusOut:true});
    if (value === undefined) return false;
    if (value.trim()) await ctx.secrets.store(c.keyId, value.trim());
    else await ctx.secrets.delete(c.keyId);
    void win.showInformationMessage(value.trim() ? '翻译密钥已保存。' : '翻译密钥已清除。');
    return !!value.trim();
  }
  async function tokenFor(c) {
    if (!c.keyId) return;
    let token = await ctx.secrets.get(c.keyId);
    if (!token && c.needsKey) {
      if (!await editToken(c)) return;
      token = await ctx.secrets.get(c.keyId);
    }
    return token;
  }
  async function select(retry) {
    const opts = options();
    const entries = choices(opts,false);
    entries.push(separator('管理'),
      {label:'$(graph) 用工程样例实测排序',action:'benchmark'},
      {label:'$(key) 设置或清除当前 API 密钥',action:'key'},
      {label:'$(settings-gear) 翻译设置',action:'settings'});
    if (Object.keys(scores()).length) entries.push({label:'$(clear-all) 清除实测排序',action:'clear'});
    const row = await win.showQuickPick(entries,{
      title:retry ? '选择模型并重译当前回复' : '选择翻译模型',
      placeHolder:'按组内效果排序 · 可搜索本地、在线或模型名',matchOnDescription:true,matchOnDetail:true
    });
    if (!row) return false;
    if (row.action === 'clear') {
      await ctx.globalState.update(scoreKey, undefined);
      return select(retry);
    }
    if (row.action) {
      await vscode.commands.executeCommand('kiroTranslate.'+row.action);
      return false;
    }
    const c = resolveModel(row.id,opts);
    if (c.needsKey && !await tokenFor(c)) return false;
    if (opts.provider !== row.id) {
      await workspace.getConfiguration('kiroTranslate').update('provider',row.id,vscode.ConfigurationTarget.Global);
    }
    return true;
  }
  async function benchmark() {
    if (benchmarking) return;
    const opts = options();
    const selected = await win.showQuickPick(choices(opts,true),{
      title:'工程英译中测评 · 共 ' + samples.length + ' 句',canPickMany:true,matchOnDescription:true,matchOnDetail:true,
      placeHolder:'勾选要比较的模型。仅检查关键事实，不读取聊天或剪贴板。'
    });
    if (!selected?.length || benchmarking) return;
    const configs = selected.map(i => resolveModel(i.id,opts));
    const remote = configs.filter(c => c.url);
    if (remote.length) {
      const answer = await win.showWarningMessage('允许向所选服务发送固定英文样例？',{
        modal:true, detail:'每个模型最多 ' + samples.length + ' 次请求。在线服务可能计费，不会发送聊天或剪贴板。\n\n'+
          remote.map(c => c.label+' · '+c.model+'\n'+c.url).join('\n')
      },'开始测评');
      if (answer !== '开始测评' || benchmarking) return;
    }
    const run = benchmarking = new AbortController();
    const {signal} = run;
    try {
      const results = [];
      await win.withProgress({location:vscode.ProgressLocation.Notification,title:'工程英译中测评',cancellable:true}, async (bar,cancel) => {
        const stop = cancel.onCancellationRequested(() => run.abort());
        try {
          for (const c of configs) {
            if (signal.aborted) break;
            const start = Date.now();
            const onProgress = (n,total) => bar.report({message:c.label+' · '+n+'/'+total});
            onProgress(0,samples.length);
            try {
              const token = await tokenFor(c);
              if (c.needsKey && !token) throw Error('未设置密钥');
              const args = {config:c,token,signal,onProgress,root:ctx.extensionPath};
              const translate = c.id==='offline' ? translateOffline : translateCompatible;
              const raw = await translate(samples,args);
              const result = evaluate(raw);
              results.push({c, ...result, seconds:(Date.now()-start)/1000});
            } catch (e) {
              if (!signal.aborted) results.push({c,error:e.message || '无法完成测评'});
            }
          }
        } finally { stop.dispose(); }
      });
      if (signal.aborted) return;
      const updated = {...scores()};
      results.sort((a,b) => (b.passed ?? -1)-(a.passed ?? -1));
      const lines = ['工程英译中测评 · '+where, '每句需保留全部指定事实。自动规则可能漏判，不衡量整体流畅度。',''];
      for (const item of results) {
        const { c, passed, total, error } = item;
        if (error) {
          delete updated[c.fingerprint];
          lines.push(c.label+' · 未计分 · '+error);
        } else {
          updated[c.fingerprint] = {passed};
          lines.push(c.label+' · '+passed+'/'+total+' 句 · '+item.seconds.toFixed(1)+' 秒');
        }
      }
      for (const item of results) {
        if (!item.details) continue;
        lines.push('',item.c.label);
        for (const d of item.details) lines.push(d.source, d.translation,
          d.passed ? '✓ 通过' : '待复核 · '+d.missing.join('、'), '');
      }
      await ctx.globalState.update(scoreKey,updated);
      if (!output) {
        output = win.createOutputChannel('Kiro 翻译测评');
        ctx.subscriptions.push(output);
      }
      output.clear();
      output.appendLine(lines.join('\n'));
      output.show(true);
      void win.showInformationMessage('测评完成。打开模型列表可按通过句数选择，逐句结果见“输出”。');
    } finally { benchmarking = undefined; }
  }
  const abort = () => benchmarking?.abort();
  ctx.subscriptions.push({dispose:abort});
  return {select, editToken, tokenFor, benchmark, abort};
}
module.exports = {modelUI};
