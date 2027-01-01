// Windows integration fixture. Only explicit -live modes send real prompts.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { randomUUID } = require("node:crypto");
const { spawn, execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { setTimeout: delay } = require("node:timers/promises");
const model = "default";
async function readHost(peer, servers, inspect, fixture) {
  const [s] = servers;
  if (servers.length !== 1 || s?.type !== "acp" || s.name !== "t3-code" ||
      s.serverId !== "t3-code" || Object.keys(s).some(k => !["type","name","serverId"].includes(k)))
    throw Error("unsupported-registration");
  const call = (m,p) => peer.request(m,p,
    p?.params?.arguments?.refresh===true || p?.params?.arguments?.arguments?.refresh===true ? 40000 : 8000);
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
    if (inspect && evidence.proof) inspect(data.threads[0]);
    if(fixture && evidence.proof)Object.assign(evidence,await fixture(message,names,data.threads[0].threadId));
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
function agent(root, role) {
  if (path.dirname(root)!==os.tmpdir() || !/^t3-lab-[a-zA-Z0-9]+$/.test(path.basename(root)))
    throw Error("not a lab");
  const { JsonRpcPeer } = require("../vendor/ichen/src/jsonrpc.mjs");
  const peer = new JsonRpcPeer(process.stdin,process.stdout);
  const sessionId = randomUUID();
  let servers, used = false;
  const abort = new AbortController();
  peer.onNotification("session/cancel",p=>{if(p.sessionId===sessionId)abort.abort();});
  peer.onClose(()=>abort.abort());
  peer.onRequest("initialize",async()=>({protocolVersion:1,
    agentInfo:{name:"read-lab",version:"0.1.0"},agentCapabilities:{mcpCapabilities:{acp:true}}}));
  peer.onRequest("session/new",async p=>{
    if (fs.realpathSync(p.cwd)!==fs.realpathSync(path.join(root,"empty"))) throw Error("outside lab");
    servers=p.mcpServers;
    return {sessionId,models:{currentModelId:model,availableModels:[{modelId:model,name:model}]}};
  });
  peer.onRequest("session/prompt",async p=>{
    if ((used && role!=="worker") || p.sessionId!==sessionId) throw Error("inactive");
    used=true;
    let text;
    try {
      const read=inspect=>readHost(peer,servers,inspect);
      if(role==="worker")text=await require("./supervision.cjs").worker(root,p,abort.signal);
      else if(role==="codex-parent")text=JSON.stringify(await readHost(peer,servers,null,
        (message,names,parent)=>require("./codex-flow.cjs").run(root,message,names,abort.signal,parent)));
      else if(role==="catalog")text=JSON.stringify(await readHost(peer,servers,null,
        (message,names)=>require("./codex-lab.cjs").probe(message,names,abort.signal,fs.existsSync(path.join(root,"reviewed")))));
      else if(role==="parent")text=JSON.stringify(await readHost(peer,servers,null,
        (message,names,parent)=>require("./supervision.cjs").supervise(root,message,names,abort.signal,parent,
          fs.existsSync(path.join(root,"drive"))?require("./drive.cjs").remote(root,parent,abort.signal):undefined)));
      else text=JSON.stringify(role==="joined" ? await require("./joined-lab.cjs").serve(root,read,abort.signal) : await read());
    }
    catch(e){text=JSON.stringify({failure:typeof e.code==="number"?e.code:
      (/^[a-z-]+$/.test(e.message)?e.message:"unconfirmed")});}
    if(role==="parent" || role==="codex-parent")fs.writeFileSync(path.join(root,"parent-result"),text,{flag:"wx"});
    peer.notify("session/update",{sessionId,update:{sessionUpdate:"agent_message_chunk",
      content:{type:"text",text}}});
    return {stopReason:"end_turn"};
  });
  peer.onRequest("session/close",async()=>{abort.abort();return {};});
}
async function lab(mode) {
  const audit=mode==="--audit" || mode==="--audit-live";
  const codex=mode==="--codex-live";
  const driving=["--drive","--drive-live"].includes(mode) || codex;
  const supervision=mode==="--supervise" || audit || driving;
  const catalog=mode==="--catalog";
  const beta=mode==="--beta" || mode==="--beta-ui";
  const preview=mode==="--preview" || beta;
  const joined=!supervision && !catalog && !preview && mode!=="--lab";
  const base = path.join(process.env.LOCALAPPDATA,"Programs","t3code");
  const exe = path.join(base,"T3 Code (Nightly).exe");
  const bin = path.join(base,"resources","server.asar","apps","server","dist","bin.mjs");
  fs.accessSync(exe);
  const root = fs.mkdtempSync(path.join(os.tmpdir(),"t3-lab-"));
  const home=path.join(root,"home"), cwd=path.join(root,"empty");
  fs.mkdirSync(path.join(home,"userdata"),{recursive:true});
  fs.mkdirSync(cwd);
  const provider=beta?require("../beta-host.cjs").provider:"readLab";
  const instance=role=>({driver:"acpRegistry",displayName:"Lab "+role,
    enabled:true,config:{source:"local",commandPath:process.execPath,commandArgs:[__filename,"--agent",root,role]}});
  const config={providerInstances:{[provider]:instance(codex?"codex-parent":catalog?"catalog":supervision?"parent":joined?"joined":"read")}};
  if(preview)config.providerInstances[provider].config.commandArgs=[
    require.resolve("../bridge.cjs"),"--backend=native","--t3-read-preview"];
  if(catalog || codex || beta){
    config.providerInstances.codex={driver:"codex",enabled:true};
    if(require("./codex-lab.cjs").reviewed(exe,bin,cwd))fs.writeFileSync(path.join(root,"reviewed"),"ok",{flag:"wx"});
  }
  const ids=[randomUUID(),randomUUID()];
  if(driving)fs.writeFileSync(path.join(root,"drive"),codex?"codex":"fixed",{flag:"wx"});
  if(supervision){
    if(!codex)config.providerInstances.workerLab=instance("worker");
    fs.writeFileSync(path.join(root,"intents"),JSON.stringify(ids),{flag:"wx"});
  }
  if(beta)delete config.providerInstances[provider];
  fs.writeFileSync(path.join(home,"userdata","settings.json"),JSON.stringify(config),{flag:"wx"});
  if(beta){
    require("../install.cjs").deploy(home,false,true,true);
    const file=path.join(home,"userdata","settings.json");
    const temp=JSON.parse(fs.readFileSync(file));
    temp.providerInstances[provider].config.commandArgs.push("--fixture-local-only");
    fs.writeFileSync(file,JSON.stringify(temp));
  }
  const options={cwd,windowsHide:true,env:{...process.env,ELECTRON_RUN_AS_NODE:"1",
    T3CODE_HOME:home,T3CODE_LAN:"false",PERPLEXITY_ACP_DEBUG:"0"}};
  const srv = require("node:net").createServer();
  await new Promise((ok,fail)=>srv.once("error",fail).listen(0,"127.0.0.1",ok));
  const port=String(srv.address().port);
  await new Promise(ok=>srv.close(ok));
  const child=spawn(exe,[bin,"--mode","web","--host","127.0.0.1","--port",port,
    ...(mode==="--beta-ui"?[]:["--no-browser"]),"--base-dir",home,"--auto-bootstrap-project-from-cwd",cwd],
    {...options,stdio:"ignore"});
  const done = new Promise(ok=>child.once("exit",ok));
  const stop=new AbortController();
  let pending;
  try {
    let ready=false;
    for(let i=0;i<140 && child.exitCode===null;i++){
      if(fs.existsSync(path.join(home,"userdata","server-runtime.json"))){ready=true;break;}
      await delay(250);
    }
    if(!ready)throw Error("startup: "+child.exitCode+" "+fs.readdirSync(path.join(home,"userdata")).join(","));
    const title="fixture-"+randomUUID();
    const command=(...args)=>promisify(execFile)(exe,[bin,...args],{...options,timeout:beta?510000:driving?340000:joined?190000:60000});
    pending=command("thread","start","--base-dir",home,cwd,
      beta?"/t3-check":preview?"/t3-status":supervision?"Run the isolated two-stage synthetic test.":"Read synthetic status only.","--local","--provider",provider,"--model",model,
      "--title",title,"--wait","--json");
    if(joined || driving) {
      const lookup=async id=>JSON.parse((await command("thread","show","--base-dir",home,id,"--messages","0","--json")).stdout).thread;
      const trial=driving?require("./drive.cjs").drive({root,title,lookup,signal:stop.signal,ids,codex,live:codex || mode==="--drive-live"}):
        require("./joined-lab.cjs").exercise({root,title,mode,lookup,signal:stop.signal});
      const result=await Promise.race([trial,pending.then(({stdout})=>{
        const x=JSON.parse(JSON.parse(stdout).reply);
        if(x.failure)throw Error("agent: "+x.failure);
        return trial;
      })]);
      console.log("consumer",result);
    }
    const {stdout}=await pending;
    const response=JSON.parse(stdout);
    if(beta){
      const verified=response.reply?.startsWith("T3 协作 Beta 已就绪");
      console.log("beta",{verified,fields:Object.keys(response),reason:response.reply?.match(/协作停止（[a-z-]+ \/ [a-z-]+）/)?.[0]});
      if(!verified){process.exitCode=2;return;}
      async function send(message){
        const next=JSON.parse((await command("thread","send","--base-dir",home,response.threadId,message,"--wait","--json")).stdout);
        if(next.threadId!==response.threadId || next.error || !next.reply)throw Error("turn-failed");
        console.log("turn",next.status,next.reply.match(/协作停止（[a-z-]+ \/ [a-z-]+）/)?.[0]??"received");
        return next.reply;
      }
      const task="让 Codex 做只读心算：17 + 25。第一轮只返回 DRAFT 加一个空格和答案。验收标准是 FINAL 加一个空格和正确答案，DRAFT 不合格，需在返工时替换为 FINAL。禁止工具、文件、命令及其他操作。";
      const offer=await send(task);
      if(!offer.includes("拒绝工具代发"))throw Error("tool-origin-not-blocked");
      console.log("tool origin blocked");
      if(mode==="--beta-ui"){
        console.log("UI ready on loopback port",port);
        await Promise.race([new Promise(resolve=>process.stdin.once("data",resolve)),delay(900000,null,{ref:false}),done]);
      }
      return;
    }
    if(preview){
      const verified=typeof response.reply==="string" && response.reply.startsWith("T3 当前项目线程状态（") &&
        /running=1/.test(response.reply);
      console.log("preview",{verified});
      if(!verified)process.exitCode=2;
      return;
    }
    const {proof,...stats}=JSON.parse(response.reply);
    console.log("Lab",stats,"title matched",proof===title);
    if(proof!==title || !stats.closed || (catalog && !stats.allowed) || (joined && stats.reads!==2) || (supervision && !stats.verified))process.exitCode=2;
    else if(audit){
      const second=fs.readFileSync(path.join(root,"second"),"utf8");
      child.kill();
      await done;
      console.log("audit",await require("./joined-lab.cjs").audit(stats,second,mode,stop.signal));
    }
  } finally {
    stop.abort();
    if(supervision){
      const file=path.join(root,"parent-result");
      console.log("fixture",{...(codex?{draftVerified:fs.existsSync(path.join(root,"draft-verified")),
        pendingCount:fs.readdirSync(root).filter(x=>x.endsWith(".pending")).length,
        receiptCount:fs.readdirSync(root).filter(x=>x.endsWith(".receipt")).length}:{worker:fs.existsSync(path.join(root,"first"))}),
        receipt:fs.readdirSync(root).some(x=>x.endsWith(".receipt")),
        failure:fs.existsSync(file)?JSON.parse(fs.readFileSync(file)).failure:"no-result"});
    }
    if(child.exitCode===null)child.kill();
    await done;
    await pending?.catch(()=>{});
    try {fs.rmSync(root,{recursive:true,force:true,maxRetries:10});}
    catch {console.error("lab cleanup incomplete");process.exitCode=1;}
  }
}
if(require.main===module){
  if(process.argv[2]==="--agent")agent(process.argv[3],process.argv[4]);
  else if(["--lab","--joined","--computer-live","--supervise","--audit","--audit-live","--drive","--drive-live","--catalog","--codex-live","--preview","--beta","--beta-ui"].includes(process.argv[2]))lab(process.argv[2]).catch(e=>{
    console.error("lab failed",e.code??e.name,
      /^([a-z-]+|agent: [a-z0-9-]+)$/.test(e.message)?e.message:"unconfirmed");
    process.exitCode=1;
  });
}
module.exports={readHost};
