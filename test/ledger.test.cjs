const test=require("node:test"),assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {execFileSync}=require("node:child_process");
const {once}=require("./ledger.cjs");
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
function setup(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"ledger-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const intent={id:randomUUID(),parent:"parent",operation:"delegate",target:"workerLab",payload:"do not store this"};
  const receipt={taskId:"task",childThreadId:"child",childRunId:"run",providerInstanceId:"workerLab"};
  return {root,intent,receipt};
}
test("death before or after dispatch leaves unknown, never reissues",async t=>{
  for(const sent of [false,true]){
    const {root,intent}=setup(t);
    const code='require(process.argv[1]).once(process.argv[2],JSON.parse(process.argv[3]),async()=>{'+
      (sent?'require("fs").writeFileSync(process.argv[2]+"/sent","1");':'')+'process.exit(0)})';
    execFileSync(process.execPath,["-e",code,require.resolve("./ledger.cjs"),root,JSON.stringify(intent)]);
    assert.equal(fs.existsSync(path.join(root,"sent")),sent);
    assert.deepEqual(await once(root,intent,assert.fail),{state:"unknown"});
  }
});
test("receipt survives restart without storing raw text; conflict cannot dispatch",async t=>{
  const {root,intent,receipt}=setup(t);
  const result=await once(root,intent,async()=>({...receipt,summary:"private"}));
  assert.deepEqual(result,{state:"accepted",receipt});
  assert.deepEqual(await once(root,intent,assert.fail),result);
  for(const k of ["parent","target","payload","operation"])
    await assert.rejects(once(root,{...intent,[k]:"different"},assert.fail));
  for(const f of fs.readdirSync(root))assert.doesNotMatch(fs.readFileSync(path.join(root,f),"utf8"),/private|do not store/);
});
test("opaque receipt IDs remain data, not paths; control characters rejected",async t=>{
  const {root,intent,receipt}=setup(t);
  const opaque={...receipt,taskId:"task/a=b+z",childThreadId:"thread/x#y"};
  assert.deepEqual((await once(root,intent,async()=>opaque)).receipt,opaque);
  await assert.rejects(once(root,{...intent,id:randomUUID()},async()=>({...opaque,taskId:"a\nb"})));
});
test("lost response does not permit retry",async t=>{
  const {root,intent}=setup(t);
  await assert.rejects(once(root,intent,async()=>{throw Error("lost");}),/lost/);
  assert.deepEqual(await once(root,intent,assert.fail),{state:"unknown"});
});
