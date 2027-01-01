// Only for the ephemeral one-thread lab, never a general T3 permission system.
const {uuid}=require("../store.cjs");
function pin(t) {
  if (!t || typeof t.threadId!=="string" || !t.threadId.startsWith("mcp:") ||
      !uuid(t.threadId.slice(4)) || !uuid(t.projectId) ||
      typeof t.activeRunId!=="string" || !t.activeRunId.startsWith("run:") ||
      t.providerInstanceId!=="readLab" || t.parentThreadId!==null ||
      typeof t.title!=="string" || !t.title.startsWith("fixture-") || !uuid(t.title.slice(8)) ||
      t.status!=="running") throw Error("outside-active-lab");
  const {projectId,threadId,activeRunId,title}=t;
  return Object.freeze({projectId,threadId,activeRunId,title});
}
function grant(scope,fetchCurrent,now=()=>performance.now()) {
  const expires=now()+150000;
  let used=false, cancelled=false;
  const check=()=>{ if(cancelled || now()>=expires)throw Error("inactive"); };
  return {
    revoke(){cancelled=true;},
    async read(...args) {
      check();
      if(used || args.length)throw Error("not-admitted");
      used=true;
      const t=await fetchCurrent(), current=pin(t);
      check();
      if(Object.keys(current).some(k=>current[k]!==scope[k]))throw Error("scope-changed");
      return {status:"running",proof:current.title};
    },
  };
}
function combine(list,detail){
  pin(detail);
  for(const k of ["threadId","title","status","providerInstanceId"])
    if(list[k]!==detail[k])throw Error("identity-mismatch");
  return detail;
}
module.exports={pin,grant,combine};
