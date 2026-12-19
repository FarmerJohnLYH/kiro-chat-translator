'use strict';
const simplify=require('opencc-js/t2cn').Converter({from:'tw',to:'cn'});
const fixes=[
 [/\brace conditions?\b/i,/种族条件/g,'竞态条件'],
 [/\bchecksum\b/i,/支票摘要/g,'校验和'],
 [/\bmono audio\b/i,/单音频/g,'单声道音频'],
 [/\b(?:left|right) channel\b/i,/([左右])侧(?:频道|通道)/g,'$1声道'],
 [/\b(?:channel|audio)\b.*\bclip(?:s|ped|ping)?\b/i,/被剪断/g,'发生削波'],
 [/\b(?:sample|samples)\b.*\b(?:khz|hz|ms|per frame)\b/i,/(\d+)\s*个(?:样本|采样器|采样(?!点))/g,'$1 个采样点'],
 [/\bhop size\b/i,/跳向大小|跳跃尺寸/g,'帧移'],
 [/\bnoise floor\b/i,/降噪层/g,'底噪'],
 [/\bafter enabling\b/i,/在实现(?=回声|噪声|增益)/g,'在启用'],
 [/\btime[sd]? out\b/i,/时间过时|时间过(?=，|,)/g,'超时'],
 [/\btime complexity\b/i,/时间复杂(?!度|性)/g,'时间复杂度'],
 [/\baudio dropouts?\b/i,/音频(?:音频)?流失/g,'音频中断'],
 [/\bbuffer size\b/i,/缓冲尺寸/g,'缓冲区大小'],
 [/\b(?:reproduce|software|application)\b.*\bcrash\b/i,/撞击/g,'崩溃'],
 [/\buncommitted changes\b/i,/未承诺的变更/g,'未提交的更改'],
 [/\bworker\b/i,/工作人员/g,'工作进程'],
 [/\b(?:test suite|tests?)\b.*\bfailures?\b/i,/故障/g,'失败'],
 [/\b(?:audio|recording)\b.*\bsilence\b/i,/沉默/g,'静音'],
 [/\bfilter\b.*\b(?:khz|hz)\b/i,/滤光片/g,'滤波器'],
 [/\bsave your work\b/i,/保存您的作品/g,'保存当前工作'],
 [/\bclos(?:e|ing) the editor\b/i,/关闭编辑(?!器)/g,'关闭编辑器'],
 [/\bclients?\b/i,/老客户(?!端)/g,'旧版客户端'],
 [/\bgain control/i,/自动获取控制|自动收益控制/g,'自动增益控制'],
 [/\bnoise floor/i,/噪[声音]表格/g,'底噪'],
 [/\b(?:input|output) gain/i,/([输][入出])收益/g,'$1增益'],
 [/\blatency\b/i,/\blatency\b/gi,'延迟'],
 [/\bcommits?\b/i,/承诺/g,'提交'],
 [/\bthread(s)?\b/i,/工人线(?!程)|工作进程线(?!程)/g,'工作线程'],
 [/\bmain thread/i,/主要线(?!程)/g,'主线程'],
 [/\b(?:worker|main) thread/i,/阻止主线程/g,'阻塞主线程'],
 [/\b(?:process|thread|software|application|test|reproduce)\b.*\bcrash\b/i,/重复事故|重现事故/g,'复现崩溃'],
 [/\bthrow(?:ing)?\b.*\bexception/i,/扔一?个?例外/g,'抛出异常'],
 [/\b(?:frame|samples?)\b/i,/\bms\s*框(?!架)/g,'ms 帧'],
 [/\b(?:khz|hz)\b/i,/样品/g,'采样点'],
 [/\b(?:input |output )?buffer size/i,/泡沫大小|缓冲大小/g,'缓冲区大小'],
 [/\baudio dropouts?/i,/音频下降/g,'音频中断'],
 [/\bmicrophone\b/i,/微型(?=可以|捕捉|记录|能|可|将)/g,'麦克风'],
 [/\bspeech\b/i,/捕捉语言/g,'捕捉语音'],
 [/\bcache\b/i,/存储库/g,'缓存'],
 [/\b(?:laptop|computer|device)\b.*\bsleep/i,/睡觉/g,'休眠'],
 [/\bconnection\b.*\blost/i,/连接失去了?/g,'连接中断'],
 [/\brace condition/i,/赛车条件|比赛状况/g,'竞态条件'],
 [/\bchecksum\b/i,/检查不符合|校验不符合|检查不匹配/g,'校验和不匹配'],
 [/\boverwrite/i,/过写/g,'覆盖'],
 [/\b(?:audio processing|worker|main) thread/i,/音频处理线(?!程)|音频处理线程/g,'音频处理线程'],
 [/\bretries\b/i,/提交请求/g,'重试请求'],
 [/\btimeout\b/i,/时间停止/g,'超时'],
 [/\bframe\b/i,/每个框(?!架)/g,'每帧'],
 [/\bsamples?\b.*\bkhz/i,/样品/g,'采样点'],
 [/\brace condition/i,/赛事条件|赛车状态|竞赛条件|比赛条件/g,'竞态条件'],
 [/\bloop\b/i,/圆圈内|路径内/g,'循环内'],
 [/\binitialization/i,/初步代码|启动代码/g,'初始化代码'],
 [/\buncommitted changes\b/i,/未经通知的变化|未经承诺的变化|未承诺的变化/g,'未提交的更改'],
 [/\bfirmware\b/i,/硬件软件|韧体/g,'固件'],
 [/\bmicrophone\b/i,/微型(?=是否|工作|能否)/g,'麦克风'],
 [/\bbuild\b/i,/建造成功|建筑成功/g,'构建成功'],
 [/\bruntime\b/i,/运行时间行为/g,'运行时行为'],
 [/\bcache\b/i,/^(可存储|存储可存储)/,'缓存可存储'],
 [/\bcache\b/i,/个输入/g,'个条目'],
 [/\bentry\b/i,/最古老的入口|最古老的输入/g,'最早的条目'],
 [/\bdiscards?\b/i,/退出最早的条目/g,'移除最早的条目'],
 [/\bpassed on\b/i,/测试在(.+?)上进行/g,'测试在$1上通过'],
 [/\bpeak memory/i,/^(?!峰值)内存使用量/,'峰值内存使用量'],
 [/\bidle\b/i,/((?:工人|工作进程|线程|服务器)\s*\d+\s*(?:分钟|秒|小时))内失败/g,'$1处于空闲状态'],

 [/\blocal extension/i,/当地扩展/g,'本地扩展'],
 [/\bprocess (?:exits?|exited|crashed|terminates?|terminated)/i,/过程/g,'进程'],
 [/\bruns?\b/i,/(?:个)?跑步/g,'次运行'],
 [/\b(?:file|directory|path|folder)\b.*\bspaces?\b/i,/包含空间/g,'包含空格'],
 [/\btimeout\b/i,/时间表/g,'超时时间'],
 [/\bmerge\b.*\bbranch\b/i,/融入/g,'合并到'],
 [/\b(?:patch|code|branch|implementation|commit)\b/i,/这种变化/g,'此更改'],
 [/\bmemory leak/i,/记忆(?:体)?(?:漏洞|泄漏)|内存漏洞/g,'内存泄漏'],

 [/\bframe(s)?\b/i,/每个框架|每框/g,'每帧'],
 [/\bsamples?\b/i,/样品/g,'采样点'],
 [/\bhop size/i,/hop\s*大小|跳跃大小/g,'帧移'],
 [/\bnoise floor/i,/噪[音声](?:表面|地板|楼层|底板|地面|底)/g,'底噪'],
 [/\becho cancellation/i,/(?:echo|回声|回音)\s*(?:取消|消除)/gi,'回声消除'],
 [/\b(?:left|right) channel/i,/([左右])频道/g,'$1声道'],
 [/\bclipp(?:ed|ing)/i,/是剪辑|被剪辑|剪裁|剪辑/g,'削波'],
 [/\btime complexity/i,/时间的?复杂性/g,'时间复杂度'],
 [/\bspace complexity/i,/空间的?复杂性/g,'空间复杂度'],
 [/\breturns?\b/i,/函数回来|函数回归/g,'函数返回'],
 [/\bclient\b/i,/客户(?!端)/g,'客户端'],
 [/\bunavailable\b/i,/不适用/g,'不可用'],
 [/\bretr(?:y|ies|ied)\b/i,/(?:退出|再次尝试|重试|试试)(?=[一二两三四五六七八九十\d ]+次)/g,'重试'],
 [/\btime[sd]? out\b/i,/时间停止|时间结束|时间过长/g,'超时'],
 [/\btimeout\b/i,/超时时间|超时|时间限制/g,'超时'],
 [/\bimplementation\b/i,/新实施|新的实施/g,'新实现'],
 [/\bcommit(?:ting)?\b/i,/做你的改变|做出更改|做出改变/g,'提交更改'],
 [/\bchild process/i,/孩子过程|儿童过程|子过程|孩子的过程/g,'子进程'],
 [/\bcommand line/i,/命令线/g,'命令行'],
 [/\brelease branch/i,/释放分支/g,'发布分支'],
 [/\barguments?\b/i,/论点|论据/g,'参数'],
 [/\b(?:server|model|worker|thread)\b.*\bidle\b/i,/无情|闲置状态/g,'空闲'],
 [/\bworker\b/i,/工人/g,'工作进程'],
 [/\brequest(s)?\b/i,/要求/g,'请求'],
 [/\bloads?\b/i,/充电到/g,'加载到'],
 [/\bextension(s)?\b/i,/延伸|扩充套件/g,'扩展']
];
function technical(s,source){
 s=simplify(s);
 if(/\bruns? passed on\b/i.test(source))
   s=s.replace(/运行都通过了(Linux|Windows|macOS)/g,'运行都在$1上通过').replace(/运行都在\s*(Linux|Windows|macOS)\s*上运行/g,'运行都在$1上通过');
 if(/\bcompare the arguments passed to the child process/i.test(source))
   s=s.replace(/将参数比作子进程/g,'比较传递给子进程的参数');
 if(/\bmemory\b/i.test(source))s=s.replace(/记忆(?:体|力)?/g,'内存');
 if(/\bafter enabling\b/i.test(source)){
   s=s.replace(/^([^，。]+?)(增加|减少|降低|升高|下降)(了?\s*[\d.]+\s*[a-zA-Z]+)后允许([^，。]+)(。?)$/,'启用$4后，$1$2$3$5');
 }
 for(const [rule,wrong,right] of fixes)if(rule.test(source))s=s.replace(wrong,right);
 if(/\bis higher when\b/i.test(source)&&/\bis enabled\.?$/i.test(source)){
   s=s.replace(/^([^，。]+)高于([^，。]+)时。$/,'启用$2时，$1更高。');
 }
 return s;
}
// Respect sentence boundaries without splitting versions, decimal values or abbreviations.
const segmenter=new Intl.Segmenter('en',{granularity:'sentence'});
function* split(text,target){
 const sentences=target==='zh'&&/[a-z]/i.test(text)&&/[.!?]\s+\S/.test(text)
  ?segmenter.segment(text):[{segment:text}];
 for(const {segment} of sentences)yield* segment.match(/.{1,300}(?:\s+|$)|.{1,300}|\n/gus)||[];
}
module.exports={technical,split,simplify};

// Compose technical clauses only when every source term is accounted for.
const audio=new Map(Object.entries({
 'noise suppression':'噪声抑制','echo cancellation':'回声消除','automatic gain control':'自动增益控制',
 'speech enhancement':'语音增强','audio processing':'音频处理','acoustic echo cancellation':'声学回声消除',
 'noise reduction':'降噪','noise suppressor':'噪声抑制器','echo canceller':'回声消除器',
 'noise floor':'底噪','near-end speech':'近端语音','far-end speech':'远端语音','quiet speech':'轻声语音',
 'speech':'语音','background noise':'背景噪声','echo':'回声','audio':'音频','signal':'信号',
 'input gain':'输入增益','output gain':'输出增益','gain':'增益','latency':'延迟','clipping':'削波',
 'distortion':'失真','delay':'延迟','the microphone':'麦克风','volume':'音量'
}));
const verbs={'remove':'移除','distort':'使…失真','increase':'增加','reduce':'降低','suppress':'抑制','affect':'影响','cause':'导致','disable':'禁用','enable':'启用','introduce':'引入','change':'改变','attenuate':'衰减'};
const modals={'may':'可能','can':'可以','should':'应当','should not':'不应','must':'必须','must not':'不得','does not':'不会','will not':'不会','will':'会','cannot':'不能','could':'可能'};
function clause(text){
 const s=text.toLowerCase().replace(/\.$/,'');
 const actions={measure:'测量',check:'检查',verify:'验证',save:'保存',change:'更改',update:'更新',restart:'重启',install:'安装',remove:'移除',enable:'启用',disable:'禁用',load:'加载',delete:'删除',reset:'重置',test:'测试',backup:'备份'};
 const objects={...Object.fromEntries(audio),'default settings':'默认设置','settings':'设置','configuration':'配置','server':'服务器','application':'应用程序','database':'数据库','driver':'驱动程序','service':'服务','update':'更新','file':'文件','backup':'备份','model':'模型'};
 const sequence=s.match(/^(\w+) (?:the )?([a-z ]+?) (before|after) (\w+)ing (?:the )?([a-z ]+)$/);
 if(sequence){
   const [,action,x,when,stem,y]=sequence;
   const verb=actions[stem]||actions[stem+'e'];
   if(verb&&Object.hasOwn(actions,action)&&Object.hasOwn(objects,x)&&Object.hasOwn(objects,y))return '在'+verb+objects[y]+(when==='before'?'之前':'之后')+'，请'+actions[action]+objects[x]+'。';
 }
 const term=x=>audio.get(x)||audio.get(x.replace(/^(?:the|an?)\s+/i,'').trim());
 const m=s.match(/^(?:(enabling|disabling) )?(.+?) (should not|must not|will not|does not|may|can|will|should|could|must|cannot) (\w+) (.+)$/);
 if(m){
   const [,action,subject,modal,verb,object]=m;
   if(!term(subject)||!term(object)||!Object.hasOwn(verbs,verb))return;
   const v=verbs[verb];
   return (action==='enabling'?'启用':action?'禁用':'')+term(subject)+modals[modal]+
     (v.includes('…')?v.replace('…',term(object)):v+term(object))+'。';
 }
 const limit=s.match(/^keep (.+?) (below|above) (-?\d+(?:\.\d+)?) (db|ms|hz) to avoid (.+)$/);
 if(limit&&term(limit[1])&&term(limit[5])){
   const [,x,dir,n,unit,y]=limit;
   return '将'+term(x)+'保持在 '+n+' '+({db:'dB',ms:'ms',hz:'Hz'})[unit]+(dir==='below'?' 以下':' 以上')+'，以避免'+term(y)+'。';
 }
}
module.exports.clause=clause;
