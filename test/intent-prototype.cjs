// Offline contract experiment only. IDs and scope must come from a trusted host,
// not the model. A marker cannot establish remote success or grant permission.
const fs = require("node:fs");
const path = require("node:path");
const { uuid } = require("../store.cjs");
function admit(dir, intent) {
  if (!uuid(intent)) throw Error("Invalid stable host intent");
  let fd;
  try {
    fd=fs.openSync(path.join(dir,intent.toLowerCase()+".pending"),"wx",0o600);
  } catch(e) {
    if(e.code==="EEXIST") return "reconcile";
    throw e;
  }
  try {
    fs.writeFileSync(fd,"pending\n");
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
  return "admit";
}
const fields=["project","parent","run","child"];
const allowed=new Set(["queued","running","waiting","completed","failed","cancelled","interrupted"]);
async function snapshot(scope, current, read) {
  const pinned={...scope};
  const matches=x=>fields.every(k=>uuid(pinned[k]) && pinned[k]===x?.[k]);
  const check=()=>{
    const state=current();
    if(state?.active!==true || !matches(state)) throw Error("Scope inactive");
  };
  check();
  const row=await read(pinned.child);
  check();
  if(!matches(row) || !allowed.has(row.status)) throw Error("Unexpected task metadata");
  return {status:row.status};
}
module.exports={admit,snapshot};
