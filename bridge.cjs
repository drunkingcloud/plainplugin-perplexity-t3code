const {spawn}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const {join}=require('node:path');
const readline=require('node:readline');
const cli=join(process.env.LOCALAPPDATA,'perplexity','cli','current','perplexity.exe');
const sessions=new Map();
const {execFile}=require('node:child_process');
const fs=require('node:fs');
const cache=join(__dirname,'models-v2.json');
const label=v=>v==='xhigh'?'Extra High':v[0].toUpperCase()+v.slice(1);
let catalog;
async function load(){
 let data;
 try{
   data=await new Promise((resolve,reject)=>execFile(cli,['computer','models','--efforts','--json'],{windowsHide:true,timeout:12000},(err,out)=>{
     try{if(err)throw err;const d=JSON.parse(out);if(!d.models?.length)throw Error('Empty catalog');resolve(d)}catch(e){reject(e)}
   }));
   try{fs.writeFileSync(cache,JSON.stringify(data))}catch{}
 }catch(e){if(!fs.existsSync(cache))throw e;data=JSON.parse(fs.readFileSync(cache,'utf8'))}
 const list=new Map();
 for(const m of data.models){
   list.set(m.model,m);
   for(const v of m.speeds||[])if(v.model!==m.model)list.set(v.model,{...m,model:v.model,label:m.label+' · '+v.label});
 }
 for(const m of data.modes||[])list.set(m.mode,{...m,label:'Computer · '+m.label,efforts:[]});
 list.set('computer',{label:'Computer · Auto',efforts:[]});
 return list;
}
function options(s){
 const m=s.list.get(s.model);
 const opts=[{id:'model',category:'model',type:'select',name:'Model',currentValue:s.model,options:[...s.list].map(([value,x])=>({value,name:x.label,description:x.description}))}];
 if(m.efforts?.length)opts.push({id:'reasoning_effort',category:'thought_level',type:'select',name:'Reasoning effort',currentValue:s.effort,options:m.efforts.map(value=>({value,name:label(value)}))});
 return opts;
}
function select(s,id){
 if(!s.list.has(id))throw Error('Unknown Computer model');
 if(s.model!==id){
   s.model=id;
   const m=s.list.get(id);
   s.effort=m.default_effort||m.efforts?.[0];
 }
}
const send=obj=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...obj})+'\n');
async function rpc({id,method,params:p={}}){
 const ok=result=>{if(id!=null)send({id,result})};
 const fail=(code,message)=>{if(id!=null)send({id,error:{code,message}})};
 if(method==='initialize')return ok({protocolVersion:1,agentInfo:{name:'perplexity-computer',title:'Perplexity Computer',version:'1.0.0'},agentCapabilities:{loadSession:false,promptCapabilities:{image:false,embeddedContext:false}},authMethods:[]});
 if(method==='session/new'){
   const sessionId=randomUUID();
   const list=await (catalog??=load().catch(e=>{catalog=null;throw e}));
   const state={cwd:p.cwd,list};
   const preferred=[...list.values()].find(m=>m.mode&&m.default)?.description||'';
   select(state,[...list].find(([,m])=>m.efforts?.length&&preferred.startsWith(m.label+' ·'))?.[0]||list.keys().next().value);
   sessions.set(sessionId,state);
   const availableModels=[...list].map(([modelId,m])=>({modelId,name:m.label,description:m.description,_meta:{supportsReasoningEffort:!!m.efforts?.length,reasoningEffort:m.default_effort,reasoningEfforts:(m.efforts||[]).map(value=>({value,label:label(value)}))}}));
   return ok({sessionId,configOptions:options(state),models:{currentModelId:state.model,availableModels}});
 }
 const s=sessions.get(p.sessionId);
 if(!s)return fail(-32601,'Unsupported method');
 if(method==='session/set_model'||method==='session/set_config_option'){
   const id=p.configId??'model',v=p.modelId??p.value;
   if(id==='model')select(s,v);
   else if(id==='reasoning_effort'&&s.list.get(s.model).efforts?.includes(v))s.effort=v;
   else return fail(-32602,'Unsupported Computer option: '+id+'='+v);
   return ok(method==='session/set_model'?{}:{configOptions:options(s)});
 }
 if(method==='session/cancel'||method==='session/close'){
   if(s.proc){s.cancel=true;s.proc.kill()}
   if(method==='session/close')sessions.delete(p.sessionId);
   return ok({});
 }
 if(method!=='session/prompt')return fail(-32601,'Unsupported method');
 if(s.proc)return fail(-32600,'Turn already running');
 const prompt=p.prompt.map(b=>b.text??b.resource?.text??b.uri??'').join('\n');
 if(!prompt.trim())return fail(-32602,'Text prompt required');
 const key=s.model+':'+(s.effort||'');
 if(s.url&&s.key!==key)return fail(-32602,'Computer 的已有会话不能直接更换模型或推理强度，请新建对话。');
 s.key=key;
 const flags=[...(s.model==='computer'?[]:['--model',s.model]),...(s.effort?['--effort',s.effort]:[])];
 const args=['computer','exec','--no-save-assets','--timeout','30m',...(s.url?['--resume',s.url]:['--device','here','--no-project',...flags]),'-'];
 const child=s.proc=spawn(cli,args,{cwd:s.cwd,windowsHide:true,shell:false});
 s.cancel=false;
 let output='',err='';
 child.stdout.setEncoding('utf8').on('data',d=>output+=d);
 child.stderr.setEncoding('utf8').on('data',d=>err+=d);
 child.stdin.on('error',()=>{});
 child.on('error',e=>err+=e.message);
 child.stdin.end(prompt);
 let finished=false;
 function finish(code){
   if(finished)return;
   finished=true;
   child.stdout.destroy();
   child.stderr.destroy();
   s.proc=null;
   const url=err.match(/https:\/\/www\.perplexity\.ai\/computer\/tasks\/[a-f0-9-]+/i)?.[0];
   if(url)s.url=url;
   if(s.cancel)return ok({stopReason:'cancelled'});
   if(code!==0)return fail(-32603,'Perplexity CLI ('+code+'): '+err.trim().slice(-1200)+'\nPowerShell: & "'+cli+'" login');
   send({method:'session/update',params:{sessionId:p.sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:output.trim()||s.url||'Done'}}}});
   ok({stopReason:'end_turn'});
 }
 child.once('close',finish);
 child.once('exit',code=>setTimeout(()=>finish(code),450));
}
readline.createInterface({input:process.stdin}).on('line',line=>{
 let req;try{req=JSON.parse(line)}catch{return}
 rpc(req).catch(e=>send({id:req.id,error:{code:-32603,message:e.message}}));
}).on('close',()=>{for(const s of sessions.values())s.proc?.kill()});
