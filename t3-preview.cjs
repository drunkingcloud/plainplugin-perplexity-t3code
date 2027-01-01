// Explicit local opt-in. The launching T3 ACP host must be trusted.
const allowed = new Set(["idle","queued","starting","running","waiting","completed",
  "failed","cancelled","interrupted","preparing"]);
function exact(servers) {
  const [s]=servers;
  return servers.length===1 && s?.type==="acp" && s.name==="t3-code" &&
    s.serverId==="t3-code" && Object.keys(s).length===3;
}
async function connected(peer,signal,fn){
  const request=(m,p)=>peer.request(m,p,p.params?.arguments?.refresh?40000:15000);
  signal.throwIfAborted();
  const {connectionId}=await request("mcp/connect",{serverId:"t3-code"});
  if(typeof connectionId!=="string" || !connectionId)throw Error("Invalid connection");
  const message=(method,params)=>{
    signal.throwIfAborted();
    return request("mcp/message",{connectionId,method,params});
  };
  let summary;
  try {
    const r=await message("initialize",{protocolVersion:"2025-06-18",capabilities:{},
      clientInfo:{name:"perplexity-t3code-preview",version:"0.1.0"}});
    if(!r?.capabilities?.tools)throw Error("Tools unavailable");
    peer.notify("mcp/message",{connectionId,method:"notifications/initialized",params:{}});
    const {tools}=await message("tools/list",{});
    const names=tools.map(t=>t.name);
    const known=new Set(names);
    async function call(name,args){
    if(!["t3_thread_list","orchestrator_capabilities","delegate_task","task_status","t3_thread_send"].includes(name))
      throw Error("Unsupported operation");
    const action={name,arguments:args};
    if(!known.has(action.name)){
      if(!names.includes("tool_search")||!names.includes("tool_call"))throw Error("Missing tool");
      const r=await message("tools/call",{name:"tool_search",arguments:{query:action.name}});
      if(r.isError || !JSON.stringify(r).includes(action.name))throw Error("Missing tool");
      known.add(name);
    }
    const r2=await message("tools/call",names.includes(action.name)?action:{name:"tool_call",arguments:action});
    if(r2.isError)throw Error("Denied");
    let data=r2.structuredContent??JSON.parse(r2.content[0].text);
    if(data.result)data=data.result;
    if(data.content?.[0]?.text)data=JSON.parse(data.content[0].text);
    return data;
    }
    summary=await fn(call);
  }finally{await request("mcp/disconnect",{connectionId});}
  signal.throwIfAborted();
  return summary;
}
async function status(peer,signal){
  return connected(peer,signal,async call=>{
    const data=await call("t3_thread_list",{limit:10});
    if(!Array.isArray(data.threads)||data.threads.length>10)throw Error("Invalid listing");
    const counts=new Map();
    for(const row of data.threads){
      const state=allowed.has(row?.status)?row.status:"unknown";
      counts.set(state,(counts.get(state)??0)+1);
    }
    return "T3 当前项目线程状态（最多 10 条，本次 "+data.threads.length+" 条）："+
      ([...counts].sort().map(([k,v])=>k+"="+v).join("，")||"无记录");
  });
}
module.exports={exact,status,connected};
