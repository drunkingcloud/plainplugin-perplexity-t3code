const test=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {randomUUID}=require("node:crypto");
const {flow}=require("./codex-flow.cjs");
function setup(t,patch={}){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"flow-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const ids=[randomUUID(),randomUUID()];
  fs.writeFileSync(path.join(root,"intents"),JSON.stringify(ids));
  const calls=[],choices=[];
  let round=1;
  async function call(name,args){
    calls.push(name);
    const ref={taskId:"task"+round,childRunId:"run"+round,childThreadId:"child",
      providerInstanceId:"codex",model:"gpt-6-luna"};
    if(name==="delegate_task"){
      assert.equal(args.runtimeMode,"approval-required");
      assert.equal(args.clientRequestId,ids[0]);
      if(patch.lost)throw Error("lost");
      return ref;
    }
    if(name==="t3_thread_list")return {threads:[{threadId:"child",providerInstanceId:"codex",
      runtimeMode:"approval-required",model:ref.model,status:"completed",...patch.row}]};
    if(name==="task_status")return {...ref,summary:round===1?"DRAFT 42":"FINAL 42",
      status:"completed",workState:"result_available",hasPendingChildRuns:false,...patch.result};
    if(name==="t3_thread_send"){
      assert.equal(args.threadId,"child");assert.equal(args.clientRequestId,ids[1]);
      round++;
      return {delivery:"queued",threadId:"child",taskId:"task2",runId:"run2"};
    }
    assert.fail();
  }
  const respond=async ({operation,id})=>{
    choices.push(operation);
    return {calls:0,stopReason:"end_turn",text:operation.toUpperCase()+" "+id};
  };
  return {calls,choices,run:()=>flow(root,call,new AbortController().signal,"parent",respond)};
}
test("one narrow Codex request and one confirmed revision on a distinct run",async t=>{
  const f=setup(t);
  assert.equal((await f.run()).verified,true);
  assert.deepEqual(f.calls,["delegate_task","t3_thread_list","task_status","t3_thread_send","t3_thread_list","task_status"]);
  assert.deepEqual(f.choices,["delegate","revise"]);
});
test("no revision after a mismatch, missing receipt, untrusted output or policy change",async t=>{
  for(const patch of [{lost:true},{row:{runtimeMode:"full-access"}},{row:{model:"wrong"}},
    {result:{summary:"DRAFT 42\nextra"}},{result:{childRunId:"other"}},{result:{hasPendingChildRuns:true}}]){
    const f=setup(t,patch);
    await assert.rejects(f.run());
    assert.deepEqual(f.choices,["delegate"]);
    assert.equal(f.calls.includes("t3_thread_send"),false);
  }
});
