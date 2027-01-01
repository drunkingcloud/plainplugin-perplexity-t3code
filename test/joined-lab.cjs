// Test-only rendezvous. A local process running as the same user is trusted.
// The directory is NOT a security boundary. No model-controlled tool calls.
const fs=require("node:fs"),path=require("node:path");
const {setTimeout:delay}=require("node:timers/promises");
const {promisify}=require("node:util");
const exec=promisify(require("node:child_process").execFile);
const {pin,grant,combine}=require("./joined-scope.cjs");
function publish(file,value){
  fs.writeFileSync(file+".tmp",JSON.stringify(value),{flag:"wx"});
  fs.renameSync(file+".tmp",file);
}
async function wait(file,ms,signal){
  const end=performance.now()+ms;
  while(!fs.existsSync(file)){
    if(performance.now()>end)throw Error("signal-timeout");
    await delay(50,undefined,{signal});
  }
  signal?.throwIfAborted();
}
async function serve(root,read,signal){
  const dir=path.join(root,"consumer");
  fs.mkdirSync(dir);
  let reads=0;
  async function current(){
    signal.throwIfAborted();
    let row;
    const stats=await read(t=>{row=t;});
    signal.throwIfAborted();
    if(!stats.closed || !row)throw Error("no-confirmation");
    reads++;
    publish(path.join(root,"ready"+reads),{id:row.threadId});
    const checked=path.join(root,"checked"+reads);
    await wait(checked,20000,signal);
    return combine(row,JSON.parse(fs.readFileSync(checked,"utf8")));
  }
  const first=await current();
  const scope=pin(first);
  const ticket=grant(scope,current);
  signal.addEventListener("abort",()=>ticket.revoke(),{once:true});
  try {
    signal.throwIfAborted();
    publish(path.join(root,"admitted"),true);
    const request=path.join(dir,"request");
    await wait(request,145000,signal);
    if(fs.lstatSync(request).size!==6 || !fs.lstatSync(request).isFile() ||
      fs.readFileSync(request,"utf8")!=="status")throw Error("invalid-operation");
    const result=await ticket.read();
    signal.throwIfAborted();
    publish(path.join(dir,"answer"),result);
    return {proof:result.proof,closed:true,reads};
  } finally {ticket.revoke();}
}
async function exercise({root,title,lookup,mode,signal}){
  async function verify(n){
    const ready=path.join(root,"ready"+n);
    await wait(ready,n===1?45000:145000,signal);
    const id=JSON.parse(fs.readFileSync(ready,"utf8")).id;
    if(!/^mcp:[a-f0-9-]{36}$/.test(id))throw Error("invalid-thread");
    const detail=await lookup(id);
    const scope=pin(detail);
    if(scope.threadId!==id || scope.title!==title)throw Error("independent-check-failed");
    const {status,providerInstanceId,parentThreadId}=detail;
    signal.throwIfAborted();
    publish(path.join(root,"checked"+n),{...scope,status,providerInstanceId,parentThreadId});
  }
  await verify(1);
  await wait(path.join(root,"admitted"),5000,signal);
  const [,outcome]=await Promise.all([verify(2),consume({root,title,mode,signal})]);
  return outcome;
}
function auditReady(stats){
  return ["running","completed","verified","closed","sameThread"].every(k=>stats[k]===true) &&
    stats.sends===1 && stats.revisions===1;
}
async function audit(stats,proof,mode,signal){
  if(!auditReady(stats) || !require("../store.cjs").uuid(proof) ||
    !["--audit","--audit-live"].includes(mode))throw Error("unconfirmed-audit");
  const root=fs.mkdtempSync(path.join(require("node:os").tmpdir(),"t3-lab-"));
  const dir=path.join(root,"consumer"),title="fixture-"+proof;
  try {
    fs.mkdirSync(dir);
    const pending=consume({root,title,mode:mode==="--audit"?"--joined":"--computer-live",signal,status:"completed"});
    const answer=async()=>{
      const file=path.join(dir,"request");
      await wait(file,130000,signal);
      if(!fs.lstatSync(file).isFile() || fs.readFileSync(file,"utf8")!=="status")throw Error("invalid-operation");
      publish(path.join(dir,"answer"),{status:"completed",proof:title});
    };
    const [outcome]=await Promise.all([pending,answer()]);
    return outcome;
  } finally {fs.rmSync(root,{recursive:true,force:true,maxRetries:5});}
}
async function consume({root,title,mode,signal,status="running"}){
  const cwd=path.join(root,"consumer"), file=path.join(cwd,"read.cjs");
  if(/[%!"^&|<>$`\r\n]/.test(file))throw Error("unsupported-path");
  fs.copyFileSync(path.join(__dirname,"read-once.cjs"),file,fs.constants.COPYFILE_EXCL);
  const invoke=()=>exec(process.execPath,[file],{cwd,timeout:25000});
  let calls=0;
  if(mode==="--joined"){
    const result=JSON.parse((await invoke()).stdout);
    if(result.status!==status || result.proof!==title) throw Error("wrong-proof");
    try {await invoke();throw Error("replay");}
    catch(e){if(e.code!==1 || !e.stderr.includes("unavailable"))throw e;}
    return {matched:true,replayDenied:true};
  }
  if(mode!=="--computer-live")throw Error("not-authorized");
  if(Object.keys(process.env).some(k=>/^T3/i.test(k)))throw Error("unexpected-environment");
  // This client is created by the outer test runner, not the T3 subprocess.
  const {native}=require("../native.cjs");
  let answer="",timer;
  const client=native({
    notify(m,{update:u}){
      if(u?.sessionUpdate==="agent_message_chunk")answer+=u.content.text;
      if(u?.sessionUpdate==="tool_call")calls++;
    },
    async request(){return {outcome:{outcome:"cancelled"}};}
  },{bindingDir:path.join(root,"bindings")});
  try {
    const {sessionId}=await client.open({protocolVersion:1,clientCapabilities:{}},
      "session/new",{cwd,mcpServers:[]},20000);
    signal.throwIfAborted();
    client.activate();
    const text='Isolated T3 read-only test. Run this single command once in the local device shell: node "' +
      file + '" . Return only the exact proof field from its JSON. Do not use other commands, files, tools, delegation or retries. If unavailable reply UNAVAILABLE.';
    const r=await Promise.race([
      client.request("session/prompt",{sessionId,prompt:[{type:"text",text}]}),
      new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("unknown-outcome")),110000);}),
    ]);
    signal.throwIfAborted();
    console.log("Computer",{ended:r.stopReason==="end_turn",matched:answer.trim()===title,calls});
    if(r.stopReason!=="end_turn" || answer.trim()!==title || calls!==1)throw Error("computer-unconfirmed");
    return {matched:true,calls};
  } finally {clearTimeout(timer);await client.close();}
}
module.exports={serve,exercise,auditReady,audit};
