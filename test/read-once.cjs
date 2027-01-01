// Copied only to the isolated test directory. No caller-selected operation.
const fs=require("node:fs"), path=require("node:path");
const {setTimeout:delay}=require("node:timers/promises");
async function read() {
  if(process.argv.length!==2 || path.basename(__dirname)!=="consumer" ||
      !/^t3-lab-[A-Za-z0-9]+$/.test(path.basename(path.dirname(__dirname)))) throw Error();
  const file=name=>path.join(__dirname,name);
  fs.writeFileSync(file("request"),"status",{flag:"wx"});
  for(let i=0;i<400;i++){
    if(fs.existsSync(file("answer"))){
      const {status,proof}=JSON.parse(fs.readFileSync(file("answer"),"utf8"));
      if(!["running","completed"].includes(status) || !/^fixture-[a-f0-9-]{36}$/.test(proof))throw Error();
      console.log(JSON.stringify({status,proof}));
      return;
    }
    await delay(50);
  }
  throw Error();
}
if(require.main===module)read().catch(()=>{console.error("unavailable");process.exitCode=1;});
