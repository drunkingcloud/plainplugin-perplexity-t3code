const test=require("node:test"),assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {decide}=require("./decision.cjs");
function setup(){
  const ticket={id:randomUUID(),target:"workerLab",parent:"root",operation:"delegate",payload:"fixed"};
  const controller=new AbortController();
  const reply={stopReason:"end_turn",calls:0,text:"DELEGATE "+ticket.id};
  return {ticket,controller,reply};
}
test("model proposal cannot substitute a target, payload, operation, tool call or host grant",async()=>{
  const {ticket,controller,reply}=setup();
  for(const patch of [{text:"DELEGATE "+randomUUID()},{text:reply.text+" codex"},{text:"other"},
    {text:"REVISE "+ticket.id},{calls:1},{stopReason:"cancelled"}])
    await assert.rejects(decide(ticket,async()=>({...reply,...patch}),controller.signal));
  for(const patch of [{target:"codex"},{operation:"send"},{parent:""},{id:""},{payload:""}])
    await assert.rejects(decide({...ticket,...patch},assert.fail,controller.signal));
});
test("late or cancelled responses never authorize dispatch; only immutable host fields returned",async()=>{
  const {ticket,controller,reply}=setup();
  const approved=await decide(ticket,async()=>reply,controller.signal);
  assert.deepEqual(approved,ticket);
  assert.ok(Object.isFrozen(approved));
  let now=0;
  await assert.rejects(decide(ticket,async()=>{now=100000;return reply;},controller.signal,()=>now));
  await assert.rejects(decide(ticket,async()=>{controller.abort();return reply;},controller.signal));
});
