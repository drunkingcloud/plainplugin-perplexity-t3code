const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const home=path.join(os.homedir(),'.t3'),dir=path.join(home,'tools','perplexity-computer');
const config=path.join(home,'userdata','settings.json');
const raw=fs.readFileSync(config,'utf8'),obj=JSON.parse(raw);
const instance=obj.providerInstances.perplexityComputer;
if(instance?.driver!=='acpRegistry'||instance.config.source!=='local'||instance.config.commandArgs.length!==1||
   path.dirname(instance.config.commandArgs[0]).toLowerCase()!==dir.toLowerCase()&&
   !path.dirname(instance.config.commandArgs[0]).toLowerCase().startsWith(dir.toLowerCase()+path.sep+'v1.5.'))throw Error('Unexpected provider configuration');
const rollback=process.argv.includes('--rollback'),version='v'+require('./package.json').version+'-'+Date.now();
const target=path.join(dir,version);
if(!rollback){
 fs.mkdirSync(target);
 for(const file of ['bridge.cjs','store.cjs','turn.cjs','events.cjs'])fs.copyFileSync(path.join(__dirname,file),path.join(target,file));
}
const entry=rollback?path.join(dir,'bridge-v2.cjs'):path.join(target,'bridge.cjs');
fs.accessSync(entry);
instance.config.commandArgs=[entry];
fs.copyFileSync(config,config+'.before-'+version+'.bak',fs.constants.COPYFILE_EXCL);
const tmp=config+'.'+version+'.tmp';
fs.writeFileSync(tmp,JSON.stringify(obj,null,2)+'\n',{flag:'wx'});
if(fs.readFileSync(config,'utf8')!==raw)throw Error('Settings changed; retry');
fs.renameSync(tmp,config);
console.log(entry);
