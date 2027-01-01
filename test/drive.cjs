// Two explicitly authorized decisions. No T3 process environment or MCP server
// is passed to the native client. IPC is only for a trusted local lab.
const fs=require("node:fs"),path=require("node:path");
const {setTimeout:delay}=require("node:timers/promises");
const {pin}=require("./joined-scope.cjs");
const {uuid}=require("../store.cjs");
const {simulated}=require("./decision.cjs");
function put(file,obj){
  fs.writeFileSync(file+".tmp",JSON.stringify(obj),{flag:"wx"});
  fs.renameSync(file+".tmp",file);
}
async function take(file,signal,ms){
  const end=performance.now()+ms;
  while(!fs.existsSync(file)){
    if(performance.now()>end)throw Error("drive-timeout");
    await delay(80,undefined,{signal});
  }
  signal.throwIfAborted();
  return JSON.parse(fs.readFileSync(file,"utf8"));
}
function remote(root,parent,signal){
  return async ({operation,id})=>{
    put(path.join(root,operation+".ask"),{parent,operation,id});
    return take(path.join(root,operation+".answer"),signal,88000);
  };
}
async function review({request,id,title,operation,lookup,ask,signal,prior}){
  const {parent}=request;
  if(!uuid(id) || id!==request.id || request.operation!==operation ||
    typeof parent!=="string" || !parent.startsWith("mcp:") || !uuid(parent.slice(4)))throw Error("invalid-request");
  async function verify(previous){
    const scope=pin(await lookup(parent));
    signal.throwIfAborted();
    if(scope.threadId!==parent || scope.title!==title ||
      (previous && Object.keys(scope).some(k=>scope[k]!==previous[k])))throw Error("scope-changed");
    return scope;
  }
  const scope=await verify(prior);
  const reply=await ask({id,operation});
  if(reply.stopReason!=="end_turn" || reply.calls!==0 || reply.text!==operation.toUpperCase()+" "+id)
    throw Error("proposal-denied");
  await verify(scope);
  return {scope,reply};
}
async function computer(root,signal,codex){
  if(Object.keys(process.env).some(k=>/^T3/i.test(k)))throw Error("unexpected-environment");
  const cwd=path.join(root,"decision-empty");
  fs.mkdirSync(cwd);
  let text="",calls=0,denied=false;
  const client=require("../native.cjs").native({
    notify(m,{update:u}){
      if(u?.sessionUpdate==="agent_message_chunk")text+=u.content.text;
      if(u?.sessionUpdate==="tool_call")calls++;
    },
    async request(){denied=true;return {outcome:{outcome:"cancelled"}};}
  },{bindingDir:path.join(root,"bindings")});
  try {
    const {sessionId}=await client.open({protocolVersion:1,clientCapabilities:{}},"session/new",{cwd,mcpServers:[]},20000);
    client.activate();
    async function ask({id,operation}){
      signal.throwIfAborted();
      text="";calls=0;
      let task=operation==="delegate"?"Start one approved synthetic child task.":"The first synthetic response passed the first check; a distinct second proof is still required. Request one revision on the original child thread.";
      if(codex){
        if(operation==="delegate")task="The user authorized one isolated Codex arithmetic task to calculate 17 + 25, first as DRAFT then FINAL. Delegate the draft to Codex.";
        else {
          const draft=fs.readFileSync(path.join(root,"draft-verified"),"utf8");
          if(draft!=="DRAFT 42")throw Error("unexpected-draft");
          task='Review the actual Codex reply "'+draft+'". If the sum of 17 and 25 is correct but the required FINAL prefix is missing, request one revision in the same thread. Otherwise return only STOP instead.';
        }
      }
      const prompt="Isolated T3 orchestration test. You are the decision maker. "+task+
        " The host alone handles execution. No tools, shell, files, or other actions. Reply with exactly this single plain-text line and nothing else: "+operation.toUpperCase()+" "+id;
      let timer;
      try {
        const result=await Promise.race([client.request("session/prompt",{sessionId,prompt:[{type:"text",text:prompt}]}),
          new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("unknown-outcome")),55000);})]);
        console.log("decision",{operation,ended:result.stopReason==="end_turn",calls,denied,matched:text.trim()===operation.toUpperCase()+" "+id});
        if(denied)throw Error("permission-requested");
        return {text:text.trim(),calls,stopReason:result.stopReason};
      } finally {clearTimeout(timer);}
    }
    return {ask,close:()=>client.close()};
  } catch(e){await client.close();throw e;}
}
async function drive({root,title,lookup,signal,live,ids,codex=false}){
  let client,prior;
  try {
    for(const [i,operation] of ["delegate","revise"].entries()){
      const request=await take(path.join(root,operation+".ask"),signal,150000);
      const ask=async input=>{
        if(!live)return simulated(input);
        client??=await computer(root,signal,codex);
        return client.ask(input);
      };
      const out=await review({request,id:ids[i],title,operation,lookup,ask,signal,prior});
      prior=out.scope;
      put(path.join(root,operation+".answer"),out.reply);
    }
    return {decisions:2,live};
  }finally{await client?.close();}
}
module.exports={remote,drive,review};
