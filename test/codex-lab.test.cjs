const test=require("node:test"),assert=require("node:assert/strict");
const {catalog}=require("./codex-lab.cjs");
const provider={providerInstanceId:"codex",driverKind:"codex",canRunChildTask:true,
  canRunCrossProviderChildTask:true,models:[{id:"gpt-6-luna"}],runtimeModes:["approval-required"]};
test("require unambiguous Codex, cross-provider delegation, model and narrow permissions",()=>{
  const check=providers=>catalog({providers}).allowed;
  assert.equal(check([provider]),true);
  assert.equal(check([provider,provider]),false);
  const omitted={...provider,runtimeModes:undefined};
  assert.equal(check([omitted]),false);
  assert.equal(catalog({providers:[omitted]},true).allowed,true);
  assert.equal(catalog({providers:[{...provider,runtimeModes:["full-access"]}]},true).allowed,false);
  for(const patch of [{providerInstanceId:"other"},{driverKind:"other"},{canRunChildTask:false},
    {canRunCrossProviderChildTask:false},{models:[]},{runtimeModes:["full-access"]}])
    assert.equal(check([{...provider,...patch}]),false);
});
