// Inicia a central inteira em Node: configuração, Docker, banco e servidor em segundo plano.
// Substitui start-central.ps1 e run-central-server.ps1: o antivírus (Avast IDP.Generic) colocava esses scripts
// PowerShell em quarentena no meio do início, matando o processo e apagando o arquivo da pasta.
const fs=require('node:fs');
const path=require('node:path');
const {spawn,spawnSync}=require('node:child_process');
const {setTimeout:delay}=require('node:timers/promises');
const {buildId}=require('../lib/build-id.cjs');

const root=path.join(__dirname,'..');
const centralUrl='http://127.0.0.1:8766/';

async function getCentral(request=fetch) {
  try {
    const response=await request(centralUrl+'health',{signal:AbortSignal.timeout(2000),cache:'no-store'});
    const health=await response.json();
    return health?.service==='whatsapp-local'?health:null;
  } catch {return null;}
}

function isAlive(pid) {
  if(!Number.isInteger(pid) || pid<=0) return false;
  try {process.kill(pid,0);return true;}
  catch(error) {return error.code==='EPERM';}
}

// Impede dois inícios simultâneos (dois cliques no atalho). Um arquivo de trava de um processo que já morreu é ignorado.
async function acquireLock(dataDir,{wait=delay,timeoutMs=240_000}={}) {
  const lock=path.join(dataDir,'start.lock');
  const deadline=Date.now()+timeoutMs;
  for(;;) {
    try {
      fs.writeFileSync(lock,String(process.pid),{flag:'wx'});
      return ()=>{try {if(fs.readFileSync(lock,'utf8')===String(process.pid)) fs.rmSync(lock,{force:true});} catch {}};
    } catch(error) {
      if(error.code!=='EEXIST') throw error;
      let owner=NaN;try {owner=Number(fs.readFileSync(lock,'utf8'));} catch {}
      if(!isAlive(owner)) {try {fs.rmSync(lock,{force:true});} catch {} continue;}
      if(Date.now()>deadline) throw new Error('Outra inicialização ainda está em andamento. Aguarde e abra a central novamente.');
      await wait(1000);
    }
  }
}

function run(command,args,options={}) {
  return spawnSync(command,args,{cwd:root,stdio:'inherit',windowsHide:true,...options});
}

function dockerReady() {
  return spawnSync('docker',['info','--format','{{.ServerVersion}}'],{windowsHide:true,stdio:'ignore',timeout:15000}).status===0;
}

async function ensureDockerRunning({wait=delay}={}) {
  if(dockerReady()) return;
  const desktop=path.join(process.env.ProgramFiles || 'C:\\Program Files','Docker','Docker','Docker Desktop.exe');
  if(!fs.existsSync(desktop)) throw new Error('Instale e abra o Docker Desktop para continuar.');
  console.log('Aguardando Docker Desktop...');
  spawn(desktop,[],{detached:true,stdio:'ignore',windowsHide:true}).unref();
  for(let attempt=0;attempt<90;attempt++) {
    await wait(2000);
    if(dockerReady()) return;
  }
  throw new Error('O Docker não iniciou. Abra Docker Desktop, resolva eventuais avisos e tente novamente.');
}

function openBrowser(url) {
  // explorer.exe repassa a URL ao navegador padrão sem abrir console nem depender do PowerShell.
  spawn('explorer.exe',[url],{detached:true,stdio:'ignore',windowsHide:true}).unref();
}

// Encerra uma central de versão anterior. Só mata o PID que a própria central informou (ou o gravado ao iniciá-la).
async function stopRunningCentral(running,{dataDir,wait=delay}={}) {
  const pids=new Set();
  if(Number.isInteger(running?.pid)) pids.add(running.pid);
  try {const saved=Number(fs.readFileSync(path.join(dataDir,'server.pid'),'utf8'));if(saved===running?.pid) pids.add(saved);} catch {}
  for(const pid of pids) {try {process.kill(pid);} catch {}}
  for(let attempt=0;attempt<20;attempt++) {
    if(!await getCentral()) return true;
    await wait(500);
  }
  return false;
}

function startServer(dataDir) {
  const out=fs.openSync(path.join(dataDir,'server.log'),'w');
  const err=fs.openSync(path.join(dataDir,'server.err.log'),'w');
  const env={...process.env};
  const ca=path.join(dataDir,'certs','windows-ca.pem');
  try {if(!env.NODE_EXTRA_CA_CERTS && fs.statSync(ca).size>0) env.NODE_EXTRA_CA_CERTS=ca;} catch {}
  // detached: o servidor continua aberto depois que o atalho e esta janela terminam.
  const child=spawn(process.execPath,[path.join(root,'server.cjs'),'--no-open'],{cwd:root,env,detached:true,windowsHide:true,stdio:['ignore',out,err]});
  child.unref();
  fs.closeSync(out);fs.closeSync(err);
  fs.writeFileSync(path.join(dataDir,'server.pid'),String(child.pid));
  return child.pid;
}

async function startCentral({noBrowser=false,wait=delay}={}) {
  const dataDir=path.join(root,'data');
  fs.mkdirSync(dataDir,{recursive:true});
  const nonce=Date.now();
  const launchUrl=centralUrl+'?iniciar='+nonce;
  const release=await acquireLock(dataDir,{wait});
  try {
    if(run(process.execPath,[path.join(__dirname,'configure.cjs')]).status!==0) throw new Error('A configuração não pôde ser preparada.');
    // Opcional: atualiza a cadeia HTTPS do Windows. Se o antivírus barrar o PowerShell, vale o certificado já salvo.
    const ca=run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(__dirname,'windows-ca.ps1')],{timeout:30000});
    if(ca.status!==0) console.log('Cadeia HTTPS mantida da última inicialização.');
    await ensureDockerRunning({wait});
    console.log('Preparando WhatsApp, banco e sessão persistente…');
    if(run('docker',['compose','-f',path.join(root,'infra','compose.yaml'),'up','-d','--build','--wait','--wait-timeout','180']).status!==0) {
      throw new Error('A pilha local não ficou pronta. Consulte docker compose -f infra/compose.yaml logs --tail=50.');
    }
    if(run(process.execPath,[path.join(__dirname,'provision-database.cjs')]).status!==0) {
      throw new Error('O banco PostgreSQL da central não ficou pronto. Consulte docker compose -f infra/compose.yaml logs postgres --tail=50.');
    }
    const running=await getCentral();
    if(running?.build && running.build===buildId(root)) {
      console.log('Central ja iniciada. Reutilizando a sessao.');
      if(!noBrowser) openBrowser(launchUrl);
      return 0;
    }
    if(running) {
      console.log('A central aberta e de uma versao anterior. Reiniciando com a atualizacao...');
      if(!await stopRunningCentral(running,{dataDir,wait})) throw new Error('A central anterior continua aberta. Use Parar WhatsApp Central.cmd e abra de novo.');
    }
    const pid=startServer(dataDir);
    console.log('Servidor iniciado em segundo plano. Processo: '+pid);
    const deadline=Date.now()+30_000;
    while(Date.now()<deadline) {
      if(await getCentral()) {
        console.log('Whats AI pronto: '+centralUrl);
        if(!noBrowser) openBrowser(launchUrl+'&conectar=1');
        return 0;
      }
      if(!isAlive(pid)) break;
      await wait(500);
    }
    throw new Error('A central não respondeu na porta 8766. Consulte data/server.err.log.');
  } catch(error) {
    console.error(error.message);
    return 1;
  } finally {release();}
}

async function stopCentral() {
  const dataDir=path.join(root,'data');
  const running=await getCentral();
  if(running) await stopRunningCentral(running,{dataDir});
  try {fs.rmSync(path.join(dataDir,'server.pid'),{force:true});} catch {}
  const result=run('docker',['compose','-f',path.join(root,'infra','compose.yaml'),'stop']);
  if(result.status!==0) return result.status ?? 1;
  console.log('Central parada. Sessão e histórico preservados.');
  return 0;
}

module.exports={startCentral,stopCentral,acquireLock,isAlive,getCentral};
if(require.main===module) startCentral({noBrowser:process.argv.slice(2).some(arg=>arg.toLowerCase()==='-nobrowser')}).then(code=>{process.exitCode=code;});
