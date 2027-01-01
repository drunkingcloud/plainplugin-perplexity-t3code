const test=require("node:test"),assert=require("node:assert/strict");
const {state,finish}=require("./supervision.cjs");
const ref={taskId:"task",childThreadId:"child",providerInstanceId:"workerLab",childRunId:"run"};
const row={threadId:"child",providerInstanceId:"workerLab",status:"completed",summary:"private"};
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
