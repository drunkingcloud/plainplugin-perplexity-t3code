const test=require("node:test"),assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {review}=require("./drive.cjs");
const row={threadId:"mcp:"+randomUUID(),projectId:randomUUID(),activeRunId:"run:test",
  providerInstanceId:"readLab",parentThreadId:null,status:"running",title:"fixture-"+randomUUID()};
const id=randomUUID(), request={parent:row.threadId,operation:"delegate",id};
const input={request,id,title:row.title,operation:"delegate",signal:new AbortController().signal};
test("check real scope around decision and do not replay after mismatch",async()=>{
  let calls=0,reads=0;
  const ask=async()=>{calls++;return {calls:0,stopReason:"end_turn",text:"DELEGATE "+id};};
  const lookup=async()=>++reads===1?row:{...row,activeRunId:"run:changed"};
  await assert.rejects(review({...input,ask,lookup}),/scope/);
  assert.equal(calls,1);
  for(const change of [{parent:"other"},{operation:"revise"},{id:randomUUID()}])
    await assert.rejects(review({...input,ask,lookup:async()=>row,request:{...request,...change}}));
  assert.equal(calls,1);
});
test("no untrusted provider response or extra tool becomes an approved decision",async()=>{
  for(const answer of [{calls:1,stopReason:"end_turn",text:"DELEGATE "+id},
    {calls:0,stopReason:"end_turn",text:"DELEGATE "+id+" extra"}])
    await assert.rejects(review({...input,lookup:async()=>row,ask:async()=>answer}));
});
