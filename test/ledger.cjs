// Trusted, per-lab directory; never infer failure from a missing receipt.
const fs=require("node:fs"),path=require("node:path");
const {createHash}=require("node:crypto");
const {uuid}=require("../store.cjs");
function write(file,data){
  const fd=fs.openSync(file,"wx",0o600);
  try { fs.writeFileSync(fd,JSON.stringify(data)); fs.fsyncSync(fd); }
  finally {fs.closeSync(fd);}
}
function compact(x,provider){
  const {taskId,childThreadId,childRunId,providerInstanceId}=x;
  if(providerInstanceId!==provider || ![taskId,childThreadId,childRunId].every(
    v=>typeof v==="string" && /^[\x21-\x7e]{1,4096}$/.test(v)))throw Error("invalid-receipt");
  return {taskId,childThreadId,childRunId,providerInstanceId};
}
async function once(root,{id,parent,target,operation,payload},send,provider="workerLab"){
  if(!["workerLab","codex"].includes(provider) || (operation==="delegate" && target!==provider))throw Error("invalid-provider");
  if(!uuid(id)||!["delegate","revise"].includes(operation)||
    ![parent,target,payload].every(s=>typeof s==="string" && s.length))throw Error("invalid-intent");
  const key=id.toLowerCase();
  const mark=path.join(root,key+".pending"),file=path.join(root,key+".receipt");
  const digest=createHash("sha256").update(JSON.stringify([key,parent,target,operation,payload,provider])).digest("hex");
  try {write(mark,digest);}
  catch(e){
    if(e.code!=="EEXIST")throw e;
    let saved;
    try {saved=JSON.parse(fs.readFileSync(mark,"utf8"));}
    catch {return {state:"unknown"};}
    if(saved!==digest)throw Error("intent-conflict");
    try {
      const row=JSON.parse(fs.readFileSync(file,"utf8"));
      if(row.digest===digest)return {state:"accepted",receipt:compact(row.receipt,provider)};
    } catch { /* in flight, missing or damaged */ }
    return {state:"unknown"};
  }
  if(fs.existsSync(file))throw Error("orphan-receipt");
  const receipt=compact(await send(key),provider);
  write(file,{digest,receipt});
  return {state:"accepted",receipt};
}
module.exports={once};
