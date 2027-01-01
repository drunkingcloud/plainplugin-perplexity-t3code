const test=require("node:test"),assert=require("node:assert/strict");
const {router}=require("../router.cjs");
const {deploy}=require("../install.cjs");
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
test("preview installs and uninstalls independently of the stable provider",t=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),"preview-install-"));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const file=path.join(home,"userdata","settings.json");
  fs.mkdirSync(path.dirname(file));
  deploy(home);
  const before=JSON.parse(fs.readFileSync(file,"utf8"));
  const entry=deploy(home,false,true);
  const cfg=JSON.parse(fs.readFileSync(file,"utf8"));
  assert.deepEqual(cfg.providerInstances.perplexityComputer,before.providerInstances.perplexityComputer);
  assert.deepEqual(cfg.providerInstances.perplexityComputerT3Preview.config.commandArgs,
    [entry,"--backend=native","--t3-read-preview"]);
  deploy(home,"uninstall",true);
  assert.deepEqual(JSON.parse(fs.readFileSync(file,"utf8")),before);
});
function setup(preview=true){
  const updates=[],sent=[],received=[];
  const client={notify:(m,p)=>{if(m==="session/update")updates.push(p.update.content.text);},
    async request(m,p){
      sent.push([m,p]);
      if(m==="mcp/connect")return {connectionId:"private"};
      if(m==="mcp/disconnect")return {};
      if(p.method==="initialize")return {capabilities:{tools:{}}};
      if(p.method==="tools/list")return {tools:[{name:"t3_thread_list"}]};
      return {structuredContent:{threads:[{status:"running",title:"private"}]}};
    }};
  const api=router({client,preview,mode:"native",breaker:{},exec:{has:()=>false,shutdown(){}},
    native:()=>({activate(){},close(){},open:async(_,m,p)=>{received.push(p);return {sessionId:"s"};},
      request(){assert.fail("no native prompt");}})});
  return {...api,updates,sent,received};
}
const reg={type:"acp",name:"t3-code",serverId:"t3-code"};
const prompt=(api,text="/t3-status")=>api.dispatch("session/prompt",{sessionId:"s",prompt:[{type:"text",text}]});
test("strict opt-in with a fixed slash command and no model access",async()=>{
  const api=setup();
  assert.equal((await api.dispatch("initialize")).agentCapabilities.mcpCapabilities.acp,true);
  await api.dispatch("session/new",{mcpServers:[reg]});
  assert.deepEqual(api.received[0].mcpServers,[]);
  await prompt(api);
  assert.match(api.updates[0],/running=1/);
  assert.doesNotMatch(api.updates[0],/private/);
  assert.equal(api.sent.at(-1)[0],"mcp/disconnect");
  await assert.rejects(prompt(api,"/t3-status --all"),/参数/);
});
test("never connect for ambiguous descriptors, disabled preview or recovered session",async()=>{
  for(const [enabled,m,servers] of [[true,"session/new",[{...reg,url:"http://example.test"}]],
    [true,"session/new",[reg,reg]],[true,"session/load",[reg]],[false,"session/new",[reg]]]){
    const api=setup(enabled);
    try {await api.dispatch(m,{sessionId:"s",mcpServers:servers});await prompt(api);}catch{}
    assert.equal(api.sent.length,0);
  }
});
