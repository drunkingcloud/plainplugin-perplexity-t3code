// Local Windows T3 Nightly only. Never accept paths or connections from model output.
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {promisify}=require("node:util");
const exec=promisify(require("node:child_process").execFile);
const {catalog,reviewed,model}=require("./codex-policy.cjs");
const {connected}=require("./t3-preview.cjs");
const provider="perplexityComputerT3Preview";
function host(peer,home,workdir){
  const base=path.join(process.env.LOCALAPPDATA,"Programs","t3code");
  const exe=path.join(base,"T3 Code (Nightly).exe");
  const bin=path.join(base,"resources","server.asar","apps","server","dist","bin.mjs");
  const cwd=os.tmpdir();
  async function verify(signal){
    const ps=path.join(process.env.SystemRoot,"System32","WindowsPowerShell","v1.0","powershell.exe");
    const proc=await exec(ps,["-NoProfile","-NonInteractive","-Command",
      "(Get-Process -Id "+process.ppid+" -ErrorAction Stop).Path"],{cwd,windowsHide:true,timeout:8000,signal});
    if(fs.realpathSync.native(proc.stdout.trim()).toLowerCase()!==fs.realpathSync.native(exe).toLowerCase())
      throw Error("host-mismatch");
    if(!reviewed(exe,bin,cwd))throw Error("version-mismatch");
  }
  return async(signal,fn)=>{
    await verify(signal);
    return connected(peer,signal,async call=>{
      let parent,run;
      async function scope(){
        signal.throwIfAborted();
        const c=await call("orchestrator_capabilities",{search:model,...(!parent?{refresh:true}:{})});
        if(!catalog(c,true).allowed || c.inheritedProviderInstanceId!==provider ||
          c.interactionMode==="plan" || !/^[a-z0-9][a-z0-9:_-]{0,200}$/i.test(c.parentThreadId??"") ||
          (parent && parent!==c.parentThreadId))throw Error("provider-mismatch");
        parent=c.parentThreadId;
        const opt={cwd,windowsHide:true,signal,timeout:18000,
          env:{...process.env,T3CODE_HOME:home,ELECTRON_RUN_AS_NODE:"1",T3CODE_LAN:"false"}};
        const out=await exec(exe,[bin,"thread","show","--base-dir",home,parent,"--messages","0","--json"],opt);
        const t=JSON.parse(out.stdout).thread;
        if(!t || t.threadId!==parent || !t.projectId || t.parentThreadId!==null ||
          t.providerInstanceId!==provider || t.status!=="running" || !t.activeRunId ||
          (run && run!==t.activeRunId))throw Error("inactive-parent");
        run=t.activeRunId;
        signal.throwIfAborted();
        return JSON.stringify([t.projectId,parent,provider,workdir]);
      }
      return fn(call,scope);
    });
  };
}
module.exports={host,provider};
