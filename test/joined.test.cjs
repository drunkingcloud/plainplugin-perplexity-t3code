const test = require("node:test");
const assert = require("node:assert/strict");
const {randomUUID} = require("node:crypto");
const {pin,grant,combine} = require("./joined-scope.cjs");
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const {serve}=require("./joined-lab.cjs");
const row = {threadId:"mcp:"+randomUUID(),projectId:randomUUID(),activeRunId:"run:test",
  providerInstanceId:"readLab",parentThreadId:null,status:"running",title:"fixture-"+randomUUID()};
test("cancel during second host read suppresses delivery",async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"joined-test-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const controller=new AbortController();
  let calls=0;
  const read=async inspect=>{
    if(++calls===2)controller.abort();
    inspect(row);
    return {closed:true};
  };
  fs.writeFileSync(path.join(root,"checked1"),JSON.stringify(row));
  const response=serve(root,read,controller.signal);
  fs.writeFileSync(path.join(root,"consumer","request"),"status");
  await assert.rejects(response,{name:"AbortError"});
  assert.equal(calls,2);
  assert.equal(fs.existsSync(path.join(root,"consumer","answer")),false);
});
test("require CLI ownership and matching MCP identity",()=>{
  const {threadId,title,status,providerInstanceId}=row;
  const list={threadId,title,status,providerInstanceId};
  assert.deepEqual(pin(combine(list,row)),pin(row));
  for(const k of Object.keys(list))assert.throws(()=>combine({...list,[k]:null},row));
  for(const k of ["parentThreadId","projectId","activeRunId"])
    assert.throws(()=>combine(list,{...row,[k]:undefined}));
});
test("joined read: one use across concurrent calls; no arbitrary metadata",async()=>{
  let calls=0;
  const q=grant(pin(row),async()=>{calls++;return {...row,body:"private",link:"private"};});
  const [a,b]=await Promise.allSettled([q.read(),q.read()]);
  assert.equal(calls,1);
  assert.deepEqual(a.value,{status:"running",proof:row.title});
  assert.equal(b.status,"rejected");
});
test("reject changed thread, project, run, model provider, or non-running state",async()=>{
  for(const patch of [{projectId:randomUUID()},{activeRunId:"run:other"},{threadId:"mcp:"+randomUUID()},
    {title:"fixture-"+randomUUID()},{status:"completed"},{activeRunId:null},
    {providerInstanceId:"another"},{parentThreadId:"other"}])
    await assert.rejects(grant(pin(row),async()=>({...row,...patch})).read());
});
test("refuse expired, cancelled, replayed and caller-selected operations",async()=>{
  let now=0, reads=0;
  const read=async()=>{reads++;return row;};
  const timed=grant(pin(row),read,()=>now);
  now=200000;
  await assert.rejects(timed.read());
  const revoked=grant(pin(row),read);
  revoked.revoke();
  await assert.rejects(revoked.read());
  await assert.rejects(grant(pin(row),read).read({name:"delegate_task"}));
  assert.equal(reads,0);
  const pending=grant(pin(row),read);
  const promise=pending.read();
  pending.revoke();
  await assert.rejects(promise);
  await assert.rejects(pending.read());
});
