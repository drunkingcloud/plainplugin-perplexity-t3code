// Synthetic evidence only, trusted per-run directory, not a public file reader.
const fs=require("node:fs"),path=require("node:path");
const {createHash}=require("node:crypto");
const {checkPromptBudget}=require("../prompt-budget.cjs");
const key=text=>"proof-"+createHash("sha256").update(text).digest("hex");
function evidence(dir,text){
  const ref=key(text);
  fs.writeFileSync(path.join(dir,ref),text,{flag:"wx",mode:0o600});
  return ref;
}
function resolve(dir,ref){
  if(typeof ref!=="string" || !/^proof-[a-f0-9]{64}$/.test(ref))throw Error("bad-reference");
  const file=path.join(dir,ref), stat=fs.lstatSync(file);
  if(!stat.isFile() || stat.size>1024*1024)throw Error("unavailable");
  const data=fs.readFileSync(file);
  if(key(data)!==ref)throw Error("changed");
  return data.toString("utf8");
}
function brief(spec,dir){
  const {goal,accept,required,evidence}=spec;
  if(Object.keys(spec).sort().join(",")!=="accept,evidence,goal,required" ||
    !Array.isArray(required)||!Array.isArray(evidence) ||
    ![goal,accept,...required].every(x=>typeof x==="string" && x.trim()))throw Error("incomplete-brief");
  const text=JSON.stringify({goal,accept,required,evidence});
  checkPromptBudget([{type:"text",text}]);
  if([...text].length>8192)throw Error("brief-too-large");
  for(const ref of evidence)resolve(dir,ref);
  return text;
}
module.exports={brief,evidence,resolve};
