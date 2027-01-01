const test=require("node:test"),assert=require("node:assert/strict");
const {brief,evidence,resolve}=require("./brief.cjs");
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const spec={goal:"核对结果",accept:"保留证明",required:["必要历史𠀀"],evidence:[]};
test("large output stays retrievable; no implicit inclusion or discarded requirements",t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"brief-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const raw="x".repeat(51653);
  const ref=evidence(dir,raw);
  const msg=brief({...spec,evidence:[ref]},dir);
  assert.equal(resolve(dir,ref),raw);
  assert.ok(msg.length<300 && !msg.includes("xxxxx"));
  assert.deepEqual(JSON.parse(msg).required,spec.required);
  assert.throws(()=>brief({...spec,history:raw},dir));
  assert.throws(()=>brief({...spec,evidence:["../other"]},dir));
  fs.writeFileSync(path.join(dir,ref),"changed");
  assert.throws(()=>brief({...spec,evidence:[ref]},dir));
  fs.unlinkSync(path.join(dir,ref));
  assert.throws(()=>brief({...spec,evidence:[ref]},dir));
});
test("count serialized request, never truncate a goal, mandatory history or escapes",()=>{
  for(const text of ["a".repeat(51653),"𠀀".repeat(8192),"\n".repeat(4100)]){
    assert.throws(()=>brief({...spec,goal:text}));
    assert.throws(()=>brief({...spec,required:[text]}));
  }
  assert.throws(()=>brief({...spec,accept:""}));
  assert.equal(JSON.parse(brief(spec)).goal,spec.goal);
});
