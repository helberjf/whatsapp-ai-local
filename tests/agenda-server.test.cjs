const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {createWhatsAppServer}=require('../server.cjs');

test('ciclo real do servidor agenda e responde no grupo, com API isolada por conta',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'wa-agenda-server-')),now=Date.parse('2026-11-30T12:00:00Z'),jid='120363000001@g.us',sends=[];
  const raw={key:{id:'agenda-in-1',remoteJid:jid,fromMe:true},message:{conversation:'Dentista amanhã às 14h por 90 minutos'},messageTimestamp:now/1000};
  const fetchImpl=async(url,options={})=>{
    const route=new URL(url).pathname,input=options.body?JSON.parse(options.body):{},response=value=>new Response(JSON.stringify(value));
    if(route.startsWith('/instance/connectionState/')) return response({instance:{state:'open'}});
    if(route==='/instance/fetchInstances') return response([{name:'test',ownerJid:'5511999999999@s.whatsapp.net'}]);
    if(route.startsWith('/chat/findChats/')) return response([{remoteJid:jid,lastMessage:raw}]);
    if(route.startsWith('/chat/localGroups/')) return response({groups:[{id:jid,subject:'📅 Agenda'}]});
    if(route.startsWith('/chat/findContacts/')) return response([]);
    if(route.startsWith('/chat/findMessages/')) return response({messages:{total:1,pages:1,currentPage:1,records:[raw]}});
    if(route.startsWith('/message/sendText/')) {sends.push(input);return response({key:{id:'agenda-out-1',remoteJid:jid,fromMe:true},message:{conversation:input.text}});}
    return response({});
  };
  const server=createWhatsAppServer({storeDir:directory,config:{apiUrl:'http://127.0.0.1:9',apiKey:'test',instanceName:'test'},fetchImpl,disableWorkers:true,now:()=>now});
  t.after(async()=>{await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});await server.cleanup;assert.equal(path.dirname(directory),os.tmpdir());assert.match(path.basename(directory),/^wa-agenda-server-/);await fs.rm(directory,{recursive:true,force:true});});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port;
  const html=await(await fetch(base)).text(),token=html.match(/whatsapp-session" content="([a-f0-9]+)"/)[1];
  const api=async(route,method='GET',body,account='principal')=>{const response=await fetch(base+'/api'+route,{method,headers:{'X-WhatsApp-Token':token,'X-WhatsApp-Account':account,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});return {status:response.status,body:await response.json()};};
  assert.equal((await fetch(base+'/api/agenda')).status,403);
  for(const asset of ['/assets/agenda.js','/assets/agenda.css']) assert.equal((await fetch(base+asset)).status,200);
  await server.accounts.get('principal').pollReplies();await server.accounts.get('principal').pollReplies();
  const result=await api('/agenda');assert.equal(result.status,200);assert.equal(result.body.events.length,1);assert.equal(result.body.events[0].durationMinutes,90);assert.equal(result.body.events[0].confirmation,'sent');
  assert.equal(sends.length,1);assert.equal(sends[0].number,jid);assert.equal(sends[0].quoted.key.id,raw.key.id);assert.match(sends[0].text,/14:00.*15:30/s);
  assert.equal((await api('/agenda/routine','PUT',{kind:'weekday',text:'08:00 — Treino'})).status,200);
  const added=await api('/accounts','POST',{name:'Outra conta'});assert.equal(added.status,201);
  const other=await api('/agenda','GET',undefined,added.body.id);assert.equal(other.body.events.length,0);assert.equal(other.body.routines.weekday,'');
  assert.equal((await api('/agenda/events','POST',{title:'Inválido',start:'2026-02-30T14:00',requestId:'api-test-1'})).status,422);
  assert.equal((await api('/agenda/events/'+result.body.events[0].id,'DELETE')).status,200);assert.equal((await api('/agenda')).body.events.length,0);
});
