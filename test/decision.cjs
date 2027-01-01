// Only called for an already selected, host-owned fixture action.
const {uuid}=require("../store.cjs");
async function decide(ticket,respond,signal,now=()=>performance.now(),provider="workerLab"){
  const {id,parent,operation,target,payload}=ticket;
  if(!uuid(id) || ![parent,target,payload].every(v=>typeof v==="string" && v.trim()) ||
    !["workerLab","codex"].includes(provider) || !["delegate","revise"].includes(operation) ||
    (operation==="delegate" && target!==provider))
    throw Error("invalid-grant");
  const fixed=Object.freeze({id,parent,operation,target,payload});
  const expires=now()+90000;
  signal.throwIfAborted();
  const reply=await respond(Object.freeze({id,operation}));
  signal.throwIfAborted();
  if(now()>=expires || reply?.stopReason!=="end_turn" || reply.calls!==0 ||
    reply.text!==operation.toUpperCase()+" "+id)throw Error("proposal-denied");
  return fixed;
}
// Offline only. Not a Computer invocation and never an authority for real providers.
async function simulated({id,operation}){
  return {stopReason:"end_turn",calls:0,text:operation.toUpperCase()+" "+id};
}
module.exports={decide,simulated};
