// Isolated fixture only. No model-specified targets, actions or commands.
const fs=require("node:fs"),path=require("node:path");
const {randomUUID}=require("node:crypto");
const {once}=require("./ledger.cjs");
const {brief,evidence,resolve}=require("./brief.cjs");
const {decide,simulated}=require("./decision.cjs");
const {setTimeout:delay}=require("node:timers/promises");
function check(ok,code){if(!ok)throw Error(code);}
function state(ref,rows){
  const matches=rows.filter(x=>x.threadId===ref.childThreadId);
  const [x]=matches;
  check(matches.length===1 && ref.providerInstanceId==="workerLab" &&
    x.providerInstanceId===ref.providerInstanceId && ["running","completed","queued","starting"].includes(x.status),"invalid-listing");
  return x.status;
}
function finish(ref,x,proof){
  check(["taskId","childThreadId","providerInstanceId","childRunId"].every(k=>ref[k] && ref[k]===x[k]) &&
    x.status==="completed" && x.workState==="result_available" && x.hasPendingChildRuns===false &&
    x.summary===proof,"invalid-result");
  return true;
}
function revision(ref,x){
  check(["started","queued"].includes(x.delivery),"invalid-delivery");
  check(x.threadId===ref.childThreadId,"thread-changed");
  check(x.taskId && x.taskId!==ref.taskId,x.taskId?"old-task":"missing-task");
  check(x.runId && x.runId!==ref.childRunId,x.runId?"old-run":"missing-run");
  return {...ref,taskId:x.taskId,childRunId:x.runId};
}
async function worker(root,p,signal){
  const input=p.prompt.map(x=>x.text).join("");
  const second=input.includes("lab-revise");
  check(second || input.includes("lab-first"),"unexpected-turn");
  if(second){
    const ref=input.match(/proof-[a-f0-9]{64}/)?.[0];
    check(!input.includes("x".repeat(64)) && resolve(root,ref)==="x".repeat(51653),"wrong-evidence");
  }
  const proof=randomUUID();
  fs.writeFileSync(path.join(root,second?"second":"first"),proof,{flag:"wx"});
  for(let i=0;i<300;i++){
    if(fs.existsSync(path.join(root,second?"release-two":"release")))return proof;
    await delay(100,undefined,{signal});
  }
  throw Error("release-timeout");
}
function channel(message,names,signal){
  return async function call(name,args){
    signal.throwIfAborted();
    const action={name,arguments:args};
    if(!names.includes(name)){
      const found=await message("tools/call",{name:"tool_search",arguments:{query:name}});
      check(!found.isError && JSON.stringify(found).includes(name),"missing-tool");
    }
    const reply=await message("tools/call",names.includes(name)?action:{name:"tool_call",arguments:action});
    check(!reply.isError,"denied-"+name.replaceAll("_","-"));
    let data=reply.structuredContent??JSON.parse(reply.content[0].text);
    if(data.result)data=data.result;
    if(data.content?.[0]?.text)data=JSON.parse(data.content[0].text);
    return data;
  }
}
async function supervise(root,message,names,signal,parent,respond=simulated){
  const call=channel(message,names,signal);
  const [id,revId]=JSON.parse(fs.readFileSync(path.join(root,"intents"),"utf8"));
  const intent=await decide({id,parent,operation:"delegate",target:"workerLab",payload:brief({
    goal:"lab-first",accept:"Return a fresh proof",required:[],evidence:[]},root)},respond,signal);
  let sends=0;
  const submit=()=>once(root,intent,clientRequestId=>{
    sends++;
    return call("delegate_task",{target:{providerInstanceId:"workerLab",model:"default"},
      task:intent.payload,title:"lab-child",mode:"async",clientRequestId});
  });
  const {receipt:ref}=await submit();
  const replay=await submit();
  check(sends===1 && replay.receipt?.taskId===ref.taskId,"replay-failed");
  check(ref.taskId && ref.childThreadId && ref.providerInstanceId==="workerLab","bad-receipt");
  async function observe(expected){
    for(let i=0;i<80;i++){
      const list=await call("t3_thread_list",{limit:5,includeSubagents:true});
      if(state(ref,list.threads)===expected)return;
      await delay(150,undefined,{signal});
    }
    throw Error("timeout-"+expected);
  }
  await observe("running");
  fs.writeFileSync(path.join(root,"release"),"",{flag:"wx"});
  await observe("completed");
  const result=await call("task_status",{taskId:ref.taskId});
  const proof=fs.readFileSync(path.join(root,"first"),"utf8");
  finish(ref,result,proof);
  const artifact=evidence(root,"x".repeat(51653));
  const change=await decide({id:revId,parent,operation:"revise",target:ref.childThreadId,payload:brief({
    goal:"lab-revise",accept:"Verify fixture and return a new proof",
    required:["First proof accepted"],evidence:[artifact]},root)},respond,signal);
  let revisions=0,delivery;
  const revise=()=>once(root,change,async clientRequestId=>{
    revisions++;
    const reply=await call("t3_thread_send",{threadId:change.target,message:change.payload,clientRequestId});
    const candidate=revision(ref,reply);
    delivery=reply.delivery;
    return candidate;
  });
  const {receipt:next}=await revise();
  check((await revise()).receipt?.taskId===next.taskId && revisions===1,"revision-replayed");
  await observe("running");
  fs.writeFileSync(path.join(root,"release-two"),"",{flag:"wx"});
  await observe("completed");
  const revised=await call("task_status",{taskId:next.taskId});
  const proof2=fs.readFileSync(path.join(root,"second"),"utf8");
  check(proof!==proof2,"reused-result");
  finish(next,revised,proof2);
  return {running:true,completed:true,verified:true,sends,revisions,sameThread:true,delivery,
    briefPoints:[...change.payload].length};
}
module.exports={state,finish,worker,supervise,revision,channel};
