// Roda um script PowerShell da pasta scripts. Se o arquivo faltar na cópia local (os iniciadores antigos podem ter sido
// apagados e ficar protegidos contra escrita), usa a versão do último commit com um nome temporário na mesma pasta:
// o PowerShell usa a pasta do script para localizar os dados e o Docker Compose.
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {execFileSync,spawnSync}=require('node:child_process');

const root=path.join(__dirname,'..');

function readScriptFromGit(file,git=args=>execFileSync('git',args,{cwd:root,windowsHide:true,stdio:['ignore','pipe','pipe']})) {
  if(file==='start-central.ps1') {
    try {git(['merge-base','--is-ancestor','HEAD','refs/heads/main']);}
    catch {return git(['show','HEAD:scripts/'+file]);}
    try {return git(['show','refs/heads/main:scripts/'+file]);}
    catch {return git(['show','HEAD:scripts/'+file]);}
  }
  return git(['show','HEAD:scripts/'+file]);
}

function runScript(name,args=[],deps={}) {
  const {exists=fs.existsSync,gitShow=readScriptFromGit,write=(file,text)=>fs.writeFileSync(file,text,{flag:'wx'}),remove=file=>fs.rmSync(file,{force:true,maxRetries:10,retryDelay:200}),spawn=(file,rest)=>spawnSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',file,...rest],{cwd:root,stdio:'inherit'}),log=console.error,folder=__dirname}=deps;
  let script=path.join(folder,name),temporary;
  try {
    if(!exists(script)) {
      const source=gitShow(name).toString('utf8').replace(/^﻿/,'');
      temporary=path.join(folder,`.${path.basename(name,'.ps1')}-${randomUUID()}.ps1`);
      write(temporary,'﻿'+source);script=temporary;
    }
    const result=spawn(script,args);
    if(result.error) throw result.error;
    return result.status ?? 1;
  } catch(error) {
    log('Falha ao executar '+name+': '+error.message);
    return 1;
  } finally {
    // O antivírus pode segurar a cópia recém-executada por alguns instantes (EPERM). A limpeza nunca derruba um início
    // que já deu certo: a cópia oculta que sobrar é inofensiva e não interfere nos próximos inícios.
    if(temporary) {
      try {remove(temporary);}
      catch(error) {log('Aviso: cópia temporária não removida ('+error.code+'): '+temporary);}
    }
  }
}
module.exports={readScriptFromGit,runScript};
