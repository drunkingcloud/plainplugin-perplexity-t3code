const fs=require("node:fs"),path=require("node:path");
const {setTimeout:delay}=require("node:timers/promises");
const {finish,revision,channel}=require("./supervision.cjs");
const {model,runtimeMode,probe}=require("./codex-lab.cjs");
const {decide}=require("./decision.cjs");
const {once}=require("./ledger.cjs");
const provider="codex";
function check(ok,code){if(!ok)throw Error(code);}
async function flow(root,call,signal,parent,respond){
  const [id,revId]=JSON.parse(fs.readFileSync(path.join(root,"intents"),"utf8"));
  const rules=" Use no tools, commands, files, links, delegation or explanations. Plain text only.";
  async function dispatch(ticket,send){
    const intent=await decide({...ticket,parent},respond,signal,undefined,provider);
    signal.throwIfAborted();
    const r=await once(root,intent,send,provider);
    check(r.state==="accepted","unknown-outcome");
    return r.receipt;
  }
  async function collect(ref,expected){
    const end=performance.now()+85000;
    while(true){
      signal.throwIfAborted();
      check(performance.now()<end,"unknown-outcome");
      const data=await call("t3_thread_list",{limit:5,includeSubagents:true});
      const rows=data.threads.filter(t=>t.threadId===ref.childThreadId);
      const [row]=rows;
      check(rows.length===1 && row.providerInstanceId===provider,"unexpected-child");
      check(row.runtimeMode===runtimeMode,"unexpected-mode");
      check(row.model===model,"unexpected-model");
      if(row.status==="completed")break;
      check(["queued","starting","running","preparing","idle"].includes(row.status),"child-not-running");
      await delay(800,undefined,{signal});
    }
    const result=await call("task_status",{taskId:ref.taskId});
    signal.throwIfAborted();
    check(result.model===model && !result.hasPendingQuestion && !result.pendingApproval,"unexpected-task");
    finish(ref,{...result,summary:result.summary?.trim()},expected);
  }
  let sends=0,revisions=0,delivery;
  const task="Synthetic arithmetic test. Compute 17 + 25. Reply with DRAFT followed by one space and the decimal sum."+rules;
  const first=await dispatch({id,target:provider,operation:"delegate",payload:task},clientRequestId=>{
    sends++;
    return call("delegate_task",{target:{providerInstanceId:provider,model},task,mode:"async",
      title:"Synthetic arithmetic",runtimeMode,clientRequestId});
  });
  await collect(first,"DRAFT 42");
  fs.writeFileSync(path.join(root,"draft-verified"),"DRAFT 42",{flag:"wx"});
  const message="Revise the preceding answer. Replace DRAFT with FINAL, keeping the same number and single space."+rules;
  const next=await dispatch({id:revId,target:first.childThreadId,operation:"revise",payload:message},async clientRequestId=>{
    revisions++;
    const r=await call("t3_thread_send",{threadId:first.childThreadId,message,clientRequestId});
    const ref=revision(first,r);
    delivery=r.delivery;
    return ref;
  });
  await collect(next,"FINAL 42");
  check(sends===1 && revisions===1,"unexpected-count");
  return {verified:true,sends,revisions,sameThread:true,distinctRuns:true,delivery,narrow:true};
}
async function run(root,message,names,signal,parent){
  check(fs.readFileSync(path.join(root,"drive"),"utf8")==="codex" &&
    fs.existsSync(path.join(root,"reviewed")),"not-preflighted");
  const ready=await probe(message,names,signal,true);
  check(ready.allowed,"catalog-rejected");
  return flow(root,channel(message,names,signal),signal,parent,require("./drive.cjs").remote(root,parent,signal));
}
module.exports={flow,run};
