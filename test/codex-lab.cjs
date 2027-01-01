const policy=require("../codex-policy.cjs");
const {channel}=require("./supervision.cjs");
async function probe(message,names,signal,pinned=false){
  const call=channel(message,names,signal);
  return policy.catalog(await call("orchestrator_capabilities",{search:policy.model,refresh:true}),pinned);
}
module.exports={...policy,probe};
