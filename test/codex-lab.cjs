const {channel}=require("./supervision.cjs");
const model="gpt-6-luna",runtimeMode="approval-required";
function reviewed(exe,bin,cwd){
  const hashes={
    "startup230-cAPaK2Hz.mjs":"d38b512869c6ac4a0639d2267d39c995ec03fcdfd05f4812f06faa613d424a82",
    "CodexAdapter-f29a93b5-Cd51guM4.mjs":"0e8daf54274093206d940b28c3dc80971d9e54691d796dde8b301ec53a5610ff",
    "startup261-CnfSr2Ct.mjs":"7fb74080e80dacc6bdf879f14e7a67b03fa41ae2ac523b188ce2489b931a464f"
  };
  const input='const fs=require("fs"),path=require("path");for(const [file,digest] of Object.entries('+
    JSON.stringify(hashes)+')){if(require("crypto").createHash("sha256").update(fs.readFileSync(path.join(process.argv[2],file))).digest("hex")!==digest)process.exit(2)}console.log("verified");';
  return require("node:child_process").execFileSync(exe,["-",require("node:path").dirname(bin)],
    {cwd,input,env:{...process.env,ELECTRON_RUN_AS_NODE:"1"},timeout:12000,encoding:"utf8",windowsHide:true}).trim()==="verified";
}
function catalog(data,pinned=false){
  const rows=data.providers?.filter(p=>p.providerInstanceId==="codex")??[];
  const [p]=rows;
  const flags={unique:rows.length===1,driver:p?.driverKind==="codex",child:p?.canRunChildTask===true,
    cross:p?.canRunCrossProviderChildTask===true,model:p?.models?.some(x=>x.id===model)===true,
    narrow:p?.runtimeModes?.includes(runtimeMode)===true};
  const omitted=p!=null && p.runtimeModes===undefined;
  const effective={...flags,narrow:flags.narrow || (omitted && pinned===true)};
  return {...flags,omitted,pinned,allowed:Object.values(effective).every(Boolean)};
}
async function probe(message,names,signal,pinned=false){
  const call=channel(message,names,signal);
  return catalog(await call("orchestrator_capabilities",{search:model,refresh:true}),pinned);
}
module.exports={catalog,probe,reviewed,model,runtimeMode};
