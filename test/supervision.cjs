// Isolated fixture only. No model-specified targets, actions or commands.
const fs=require("node:fs"),path=require("node:path");
const {randomUUID}=require("node:crypto");
const {once}=require("./ledger.cjs");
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
async function worker(root,p,signal){
  const input=p.prompt.map(x=>x.text).join("");
  check(input.includes("lab-first"),"unexpected-turn");
  const proof=randomUUID();
  fs.writeFileSync(path.join(root,"first"),proof,{flag:"wx"});
  for(let i=0;i<300;i++){
    if(fs.existsSync(path.join(root,"release")))return proof;
    await delay(100,undefined,{signal});
  }
  throw Error("release-timeout");
}
async function supervise(root,message,names,signal,parent){
  async function call(name,args){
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
  const intent={id:randomUUID(),parent,operation:"delegate",target:"workerLab",payload:"lab-first"};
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
  return {running:true,completed:true,verified:true,sends};
}
module.exports={state,finish,worker,supervise};
