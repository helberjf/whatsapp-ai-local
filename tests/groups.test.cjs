const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {createExtension}=require('../infra/evolution-extensions.cjs');
const {createEvolutionClient}=require('../lib/evolution.cjs');
const {createStore}=require('../lib/store.cjs');
const {createAgendaService}=require('../lib/agenda.cjs');

test('extensão cria grupo só com o dono e valida nome e participantes',async()=>{
  const created=[],extension=createExtension({load:()=>({}),save:()=>{}},{load:()=>({}),save:()=>{},delayMs:5});
  const service={client:{groupCreate:async(subject,participants)=>{created.push([subject,participants]);return {id:'120363999@g.us',subject};}}},controller={waMonitor:{waInstances:{teste:service}}};
  let body,status;const response={status(code) {status=code;return this;},json(value) {body=value;return this;}};
  await extension.groupCreateHandler(controller)({params:{instanceName:'teste'},body:{subject:' Agenda '}},response);
  assert.equal(status,201);assert.deepEqual(body,{id:'120363999@g.us',subject:'Agenda'});assert.deepEqual(created,[['Agenda',[]]]);
  await extension.groupCreateHandler(controller)({params:{instanceName:'teste'},body:{subject:''}},response);assert.equal(status,422);
  await extension.groupCreateHandler(controller)({params:{instanceName:'teste'},body:{subject:'X',participants:['abc']}},response);assert.equal(status,422);
  service.client.groupCreate=async()=>{throw new Error('falhou');};
  await extension.groupCreateHandler(controller)({params:{instanceName:'teste'},body:{subject:'X'}},response);assert.equal(status,502);
  await extension.groupCreateHandler({waMonitor:{waInstances:{}}})({params:{instanceName:'teste'},body:{subject:'X'}},response);assert.equal(status,503);
});

test('cliente cria grupo pela extensão e explica quando o conector ainda não foi atualizado',async()=>{
  const calls=[];let missing=false;
  const fetchImpl=async(url,options={})=>{
    const route=new URL(url).pathname;calls.push([route,options.body && JSON.parse(options.body)]);
    if(route.startsWith('/chat/localGroupCreate/')) return missing?new Response('{}',{status:404}):new Response(JSON.stringify({id:'120363999@g.us',subject:'Agenda'}),{status:201});
    return new Response('{}');
  };
  const client=createEvolutionClient({apiUrl:'http://127.0.0.1:9',apiKey:'k',instanceName:'teste'},fetchImpl);
  assert.deepEqual(await client.createGroup('Agenda'),{jid:'120363999@g.us',name:'Agenda',isGroup:true});
  assert.deepEqual(calls.at(-1),['/chat/localGroupCreate/teste',{subject:'Agenda',participants:[]}]);
  await assert.rejects(client.createGroup(''),{status:422});
  await assert.rejects(client.createGroup('X',['abc']),{status:422});
  missing=true;await assert.rejects(client.createGroup('Agenda'),/Reinicie a Central/);
});

test('agenda cria o grupo Agenda uma vez, reaproveita o existente e limpa o aviso de falha antiga',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'wa-groups-test-')),chats=[],sends=[],created=[];let fail=true;
  const client={
    inboxChats:async()=>{if(fail) throw new Error('conector iniciando');return chats;},
    messages:async()=>({messages:[],pages:1}),
    sendText:async(...args)=>{sends.push(args);return {id:'x'};},
    createGroup:async subject=>{created.push(subject);const group={jid:'120363999@g.us',name:subject,isGroup:true};chats.push(group);return group;}
  };
  const service=createAgendaService({store:createStore(directory),client,now:()=>Date.now()});
  t.after(async()=>{service.stop();await service.idle();await fs.rm(directory,{recursive:true,force:true});});
  await service.tick();assert.match((await service.read()).lastError,/Não foi possível/);
  fail=false;await service.tick();assert.equal((await service.read()).lastError,null,'sem grupo Agenda e sem falha, o aviso some');
  const [first,second]=await Promise.all([service.createGroup(),service.createGroup()]);
  assert.equal(first.created,true);assert.equal(second.jid,first.jid);assert.deepEqual(created,['Agenda']);
  assert.equal(sends.length,1);assert.match(sends[0][1],/^📅 Agenda:/);assert.equal(sends[0][2].allowGroup,true);
  const again=await service.createGroup();assert.equal(again.created,false);assert.deepEqual(created,['Agenda']);
});
