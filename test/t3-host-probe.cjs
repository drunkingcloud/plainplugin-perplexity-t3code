// Windows integration fixture. Only a fresh loopback T3 instance, no LLM.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { randomUUID } = require("node:crypto");
const { spawn, execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { setTimeout: delay } = require("node:timers/promises");
const model = "default";
async function readHost(peer, servers) {
  const [s] = servers;
  if (servers.length !== 1 || s?.type !== "acp" || s.name !== "t3-code" ||
      s.serverId !== "t3-code" || Object.keys(s).some(k => !["type","name","serverId"].includes(k)))
    throw Error("unsupported-registration");
  const call = (m,p) => peer.request(m,p,8000);
  const { connectionId } = await call("mcp/connect", {serverId:s.serverId});
  if (!connectionId || typeof connectionId !== "string") throw Error("no-connection");
  const message = (method,params) => call("mcp/message",{connectionId,method,params});
  const evidence = {};
  try {
    const init = await message("initialize", {protocolVersion:"2025-06-18",
      capabilities:{},clientInfo:{name:"isolated-read",version:"0.1.0"}});
    if (!init?.capabilities?.tools) throw Error("tools-unavailable");
    peer.notify("mcp/message",{connectionId,method:"notifications/initialized",params:{}});
    const {tools} = await message("tools/list",{});
    const names = tools.map(t=>t.name);
    Object.assign(evidence,{count:names.length, delegate:names.includes("delegate_task"),
      list:names.includes("t3_thread_list"), deferred:names.includes("tool_search")});
    const action = {name:"t3_thread_list",arguments:{limit:1}};
    if (!evidence.list) {
      if(!evidence.deferred || !names.includes("tool_call")) throw Error("no-list");
      const found=await message("tools/call",{name:"tool_search",arguments:{query:action.name}});
      if(found.isError || !JSON.stringify(found).includes(action.name)) throw Error("search-failed");
      evidence.discovered=true;
    }
    const reply = await message("tools/call",evidence.list?action:{name:"tool_call",arguments:action});
    if (reply.isError) throw Error("list-denied");
    let data = reply.structuredContent ?? JSON.parse(reply.content[0].text);
    if(data.result) data=data.result;
    if(data.content?.[0]?.text) data=JSON.parse(data.content[0].text);
    const title = data.threads?.[0]?.title;
    evidence.threadCount=data.threads?.length??-1;
    evidence.proof = evidence.threadCount===1 && /^fixture-[a-f0-9-]{36}$/.test(title) ? title : null;
    return evidence;
  } finally {
    await call("mcp/disconnect",{connectionId});
    try { await message("tools/list",{}); evidence.closed=false; }
    catch(e) {
      evidence.rejectCode=Number.isInteger(e.code)?e.code:null;
      evidence.closed=e.code!==-32001 && /unknown|closed|not found|invalid.*connection/i.test(e.message);
    }
  }
}
function agent(root) {
  if (path.dirname(root)!==os.tmpdir() || !/^t3-lab-[a-zA-Z0-9]+$/.test(path.basename(root)))
    throw Error("not a lab");
  const { JsonRpcPeer } = require("../vendor/ichen/src/jsonrpc.mjs");
  const peer = new JsonRpcPeer(process.stdin,process.stdout);
  const sessionId = randomUUID();
  let servers, used = false;
  peer.onRequest("initialize",async()=>({protocolVersion:1,
    agentInfo:{name:"read-lab",version:"0.1.0"},agentCapabilities:{mcpCapabilities:{acp:true}}}));
  peer.onRequest("session/new",async p=>{
    if (fs.realpathSync(p.cwd)!==fs.realpathSync(path.join(root,"empty"))) throw Error("outside lab");
    servers=p.mcpServers;
    return {sessionId,models:{currentModelId:model,availableModels:[{modelId:model,name:model}]}};
  });
  peer.onRequest("session/prompt",async p=>{
    if (used || p.sessionId!==sessionId) throw Error("inactive");
    used=true;
    let text;
    try {text=JSON.stringify(await readHost(peer,servers));}
    catch(e){text=JSON.stringify({failure:typeof e.code==="number"?e.code:
      (/^[a-z-]+$/.test(e.message)?e.message:"unconfirmed")});}
    peer.notify("session/update",{sessionId,update:{sessionUpdate:"agent_message_chunk",
      content:{type:"text",text}}});
    return {stopReason:"end_turn"};
  });
  peer.onRequest("session/close",async()=>({}));
}
async function lab() {
  const base = path.join(process.env.LOCALAPPDATA,"Programs","t3code");
  const exe = path.join(base,"T3 Code (Nightly).exe");
  const bin = path.join(base,"resources","server.asar","apps","server","dist","bin.mjs");
  fs.accessSync(exe);
  const root = fs.mkdtempSync(path.join(os.tmpdir(),"t3-lab-"));
  const home=path.join(root,"home"), cwd=path.join(root,"empty");
  fs.mkdirSync(path.join(home,"userdata"),{recursive:true});
  fs.mkdirSync(cwd);
  const provider="readLab";
  const config={providerInstances:{[provider]:{driver:"acpRegistry",displayName:"Read Lab",
    enabled:true,config:{source:"local",commandPath:process.execPath,commandArgs:[__filename,"--agent",root]}}}};
  fs.writeFileSync(path.join(home,"userdata","settings.json"),JSON.stringify(config),{flag:"wx"});
  const options={cwd,windowsHide:true,env:{...process.env,ELECTRON_RUN_AS_NODE:"1",
    T3CODE_HOME:home,T3CODE_LAN:"false",PERPLEXITY_ACP_DEBUG:"0"}};
  const srv = require("node:net").createServer();
  await new Promise((ok,fail)=>srv.once("error",fail).listen(0,"127.0.0.1",ok));
  const port=String(srv.address().port);
  await new Promise(ok=>srv.close(ok));
  const child=spawn(exe,[bin,"--mode","web","--host","127.0.0.1","--port",port,
    "--no-browser","--base-dir",home,"--auto-bootstrap-project-from-cwd",cwd],
    {...options,stdio:"ignore"});
  const done = new Promise(ok=>child.once("exit",ok));
  try {
    let ready=false;
    for(let i=0;i<140 && child.exitCode===null;i++){
      if(fs.existsSync(path.join(home,"userdata","server-runtime.json"))){ready=true;break;}
      await delay(250);
    }
    if(!ready)throw Error("startup: "+child.exitCode+" "+fs.readdirSync(path.join(home,"userdata")).join(","));
    const title="fixture-"+randomUUID();
    const {stdout}=await promisify(execFile)(exe,[bin,"thread","start","--base-dir",home,cwd,
      "Read synthetic status only.","--local","--provider",provider,"--model",model,
      "--title",title,"--wait","--json"],{...options,timeout:60000});
    const response=JSON.parse(stdout);
    const {proof,...stats}=JSON.parse(response.reply);
    console.log("Lab",stats,"title matched",proof===title);
    if(proof!==title || !stats.closed)process.exitCode=2;
  } finally {
    if(child.exitCode===null)child.kill();
    await done;
    fs.rmSync(root,{recursive:true,force:true,maxRetries:4});
  }
}
if(require.main===module){
  if(process.argv[2]==="--agent")agent(process.argv[3]);
  else if(process.argv[2]==="--lab")lab().catch(e=>{
    console.error("lab failed",e.code??e.name,
      String(e.stderr??e.message).replace(/https?:\S+/g,"[url]").slice(0,180));
    process.exitCode=1;
  });
}
module.exports={readHost};
