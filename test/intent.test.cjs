const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {randomUUID} = require("node:crypto");
const {execFile} = require("node:child_process");
const {promisify} = require("node:util");
const {admit, snapshot} = require("./intent-prototype.cjs");

function setup(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"t3-intent-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const grant = {project:randomUUID(),parent:randomUUID(),child:randomUUID(),run:randomUUID()};
  return {dir,grant,intent:randomUUID()};
}
test("two processes race on one stable intent, restart never blindly retries",async t=>{
  const {dir,intent}=setup(t);
  const args=["-e", "console.log(require(process.argv[1]).admit(process.argv[2],process.argv[3]))",
    require.resolve("./intent-prototype.cjs"),dir,intent];
  const results=await Promise.all([0,1].map(()=>promisify(execFile)(process.execPath,args)));
  assert.deepEqual(results.map(r=>r.stdout.trim()).sort(),["admit","reconcile"]);
  assert.equal(admit(dir,intent),"reconcile");
  assert.equal(admit(dir,randomUUID()),"admit");
  assert.throws(()=>admit(dir,"../invalid"));
});
test("return bounded status only, check scope before and after reading",async t=>{
  const {grant}=setup(t);
  const row={...grant,status:"completed",messages:["private"],stdout:"x".repeat(51653)};
  const state=()=>({...grant,active:true});
  assert.deepEqual(await snapshot(grant,state,async()=>row),{status:"completed"});
  for (const field of Object.keys(grant)) {
    let called=false;
    await assert.rejects(snapshot(grant,()=>({...state(),[field]:randomUUID()}),async()=>{called=true;}));
    assert.equal(called,false);
    await assert.rejects(snapshot(grant,state,async()=>({...row,[field]:randomUUID()})));
  }
  let active=true;
  await assert.rejects(snapshot(grant,()=>({...grant,active}),async()=>{active=false;return row;}));
  await assert.rejects(snapshot(grant,state,async()=>({...row,status:"unknown data"})));
});
