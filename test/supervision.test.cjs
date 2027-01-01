const test=require("node:test"),assert=require("node:assert/strict");
const {state,finish,revision}=require("./supervision.cjs");
const ref={taskId:"task",childThreadId:"child",providerInstanceId:"workerLab",childRunId:"run"};
const row={threadId:"child",providerInstanceId:"workerLab",status:"completed",summary:"private"};
test("audit is closed until both rounds and disconnection are confirmed",()=>{
  const {auditReady}=require("./joined-lab.cjs");
  const stats={running:true,completed:true,verified:true,closed:true,sameThread:true,sends:1,revisions:1};
  assert.equal(auditReady(stats),true);
  for(const k of Object.keys(stats))assert.equal(auditReady({...stats,[k]:0}),false);
});
test("revision must start a new task and run on the original thread",()=>{
  const next={delivery:"started",threadId:"child",taskId:"next",runId:"new"};
  assert.equal(revision(ref,next).taskId,"next");
  assert.equal(revision(ref,{...next,delivery:"queued"}).taskId,"next");
  for(const patch of [{delivery:"steered"},{delivery:"restarted"},{threadId:"other"},{taskId:"task"},{taskId:null},{runId:"run"}])
    assert.throws(()=>revision(ref,{...next,...patch}));
});
test("observe only receipt-bound worker and never deliver listing content",()=>{
  assert.equal(state(ref,[row]),"completed");
  for(const rows of [[],[row,row],[{...row,threadId:"other"}],[{...row,providerInstanceId:"other"}],
    [{...row,status:"unknown"}]])assert.throws(()=>state(ref,rows));
});
test("reject unfinished, unrelated or unexpected results",()=>{
  const result={...ref,status:"completed",workState:"result_available",hasPendingChildRuns:false,summary:"fixture-ok"};
  assert.equal(finish(ref,result,"fixture-ok"),true);
  for(const patch of [{taskId:"x"},{childThreadId:"x"},{childRunId:"x"},{hasPendingChildRuns:true},
    {workState:"working"},{summary:"fixture-ok"+"x".repeat(51653)}])
    assert.throws(()=>finish(ref,{...result,...patch},"fixture-ok"));
});
