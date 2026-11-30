const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {createExtension}=require('../infra/evolution-extensions.cjs');
const {createWhatsAppServer}=require('../server.cjs');

const jidOf=i=>'55119'+String(i).padStart(8,'0')+'@s.whatsapp.net',lid='123456789012345@lid';
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));

test('confirmação do servidor que chega antes da gravação atualiza só a mensagem própria pendente',async()=>{
  const handlers={},updates=[];
  const client={ev:{on(){}},ws:{on(event,handler){handlers[event]=handler;}}};
  const service={instanceId:'inst',client,prismaRepository:{message:{updateMany:async input=>{updates.push(input);return {count:updates.length===1?0:1};}}}};
  createExtension().observe(service);
  await handlers['CB:ack,class:message']({attrs:{id:'message-id'}});
  assert.equal(updates.length,2);
  assert.deepEqual(updates[1],{
    where:{instanceId:'inst',AND:[{key:{path:['id'],equals:'message-id'}},{key:{path:['fromMe'],equals:true}}],OR:[{status:null},{status:'PENDING'}]},
    data:{status:'SERVER_ACK'}
  });
});

test('extensão guarda arquivadas do WhatsApp (celular, sincronização e central) e responde pela rota local',async()=>{
  const handlers={},saved=[];
  const extension=createExtension({load:()=>({}),save:()=>{}},{load:()=>({}),save:value=>saved.push(structuredClone(value)),delayMs:5});
  const service={instanceId:'inst',client:{ev:{on(event,handler){(handlers[event] ||= []).push(handler);}}}},controller={waMonitor:{waInstances:{teste:service}}};
  extension.observe(service);
  for(const handler of handlers['messaging-history.set']) handler({chats:[{id:jidOf(1),archived:true},{id:'120363@g.us',archived:true},{id:jidOf(2)}]});
  for(const handler of handlers['chats.update']) handler([{id:jidOf(3),archived:true},{id:jidOf(1),archived:false}]);
  for(const handler of handlers['chats.upsert']) handler([{id:lid,archived:true}]);
  await wait(30);
  assert.equal(saved.length,1,'várias mudanças seguidas viram uma gravação');
  const chats=saved[0].inst;assert.deepEqual(Object.keys(chats).sort(),[lid,jidOf(1),jidOf(3),'120363@g.us'].sort());
  assert.equal(chats['120363@g.us'].archived,true);
  assert.equal(chats[jidOf(1)].archived,false);assert.equal(chats[jidOf(3)].archived,true);assert.ok(Number.isFinite(chats[lid].updatedAt));
  let body,status;const response={status(code) {status=code;return this;},json(value) {body=value;return this;}};
  await extension.archivedHandler(controller)({params:{instanceName:'teste'},query:{}},response);
  assert.equal(status,200);assert.equal(body.archiveSync,true);assert.equal(body.chats[jidOf(3)].archived,true);
  await extension.archivedHandler(controller)({params:{instanceName:'outra'},query:{}},response);assert.equal(status,503);
});

async function serverWith(t,routes,options={}) {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'whatsapp-local-archive-'));
  const fetchImpl=async(url,options={})=>{const route=new URL(url).pathname,input=options.body?JSON.parse(options.body):{};const handler=Object.entries(routes).find(([part])=>route.includes(part))?.[1];if(!handler) return new Response('{}',{status:404});return new Response(JSON.stringify(typeof handler==='function'?handler(input):handler));};
  const credentials={has:async()=>false,get:async()=>null,set:async()=>{},remove:async()=>{},close:async()=>{}};
  const server=createWhatsAppServer({config:{apiUrl:'http://127.0.0.1:1',apiKey:'x',instanceName:'t'},storeDir:dir,fetchImpl,credentials,disableWorkers:true,...options});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});await server.cleanup;await fs.rm(dir,{recursive:true,force:true});});
  const base='http://127.0.0.1:'+server.address().port,token=(await (await fetch(base)).text()).match(/content="([a-f0-9]{64})"/)[1];
  const call=async(route,method='GET',input)=>{const response=await fetch(base+route,{method,headers:{'Content-Type':'application/json','X-WhatsApp-Token':token},...(input===undefined?{}:{body:JSON.stringify(input)})});return {status:response.status,body:await response.json()};};
  return {call,server};
}
const chatRow=(jid,name,at=1793200000,alt)=>({remoteJid:jid,pushName:name,lastMessage:{key:{id:'m-'+jid,remoteJid:jid,fromMe:false,...(alt?{remoteJidAlt:alt}:{})},message:{conversation:'Oi'},messageTimestamp:at}});

test('arquivada: vale o mais recente entre o WhatsApp e a central; sem extensão, vale o que a central fez',async t=>{
  let remote={[jidOf(1)]:{archived:true,updatedAt:Date.now()-60_000},[jidOf(2)]:{archived:false,updatedAt:Date.now()-60_000}};
  const {call,server}=await serverWith(t,{'/findChats/':[chatRow(jidOf(1),'Arquivada no celular'),chatRow(jidOf(2),'Normal'),chatRow(jidOf(3),'Sem registro')],'/findContacts/':[],'/localArchived/':()=>({extensionVersion:1,archiveSync:true,chats:remote}),'/archiveChat/':input=>({chatId:input.chat,archived:true})});
  const state=async()=>Object.fromEntries((await call('/api/chats')).body.map(chat=>[chat.jid,chat.archived]));
  assert.deepEqual(await state(),{[jidOf(1)]:true,[jidOf(2)]:false,[jidOf(3)]:false});
  assert.equal((await call('/api/chat-state?jid='+encodeURIComponent(jidOf(1)),'PATCH',{archived:false})).body.archived,false);
  assert.equal((await state())[jidOf(1)],false,'desarquivar pela central vale até o WhatsApp informar algo mais novo');
  remote={...remote,[jidOf(1)]:{archived:true,updatedAt:Date.now()+1000}};server.invalidateChats();
  assert.equal((await state())[jidOf(1)],true,'arquivar de novo no celular volta a valer');
});

test('extensão guarda fixar/desafixar do celular e fixa no WhatsApp pelo pedido da central',async()=>{
  const handlers={},saved=[],modified=[];
  const extension=createExtension({load:()=>({}),save:()=>{}},{load:()=>({}),save:value=>saved.push(structuredClone(value)),delayMs:5});
  const service={instanceId:'inst',client:{ev:{on(event,handler){(handlers[event] ||= []).push(handler);}},chatModify:async(mod,jid)=>{modified.push([mod,jid]);}}},controller={waMonitor:{waInstances:{teste:service}}};
  extension.observe(service);
  const at=Date.now()-60_000;
  for(const handler of handlers['messaging-history.set']) handler({chats:[{id:jidOf(1),pinned:Math.floor(at/1000)},{id:jidOf(2)},{id:jidOf(4),pinned:0}]});
  for(const handler of handlers['chats.update']) handler([{id:'120363@g.us',pinned:at},{id:jidOf(3),pinned:null}]);
  await wait(30);
  const chats=saved.at(-1).inst;
  assert.equal(chats[jidOf(1)].pinned,true);assert.equal(chats[jidOf(1)].pinAt,Math.floor(at/1000)*1000,'histórico informa em segundos');
  assert.equal(chats['120363@g.us'].pinned,true);assert.equal(chats['120363@g.us'].pinAt,at);
  assert.equal(chats[jidOf(3)].pinned,false,'desafixar no celular chega como pinned null');
  assert.equal(chats[jidOf(2)],undefined);assert.equal(chats[jidOf(4)],undefined,'histórico sem fixação não desfaz nada');
  let body,status;const response={status(code) {status=code;return this;},json(value) {body=value;return this;}};
  await extension.pinHandler(controller)({params:{instanceName:'teste'},body:{chat:jidOf(1),pinned:false}},response);
  assert.equal(status,200);assert.equal(body.pinned,false);assert.deepEqual(modified,[[{pin:false},jidOf(1)]]);
  await extension.archivedHandler(controller)({params:{instanceName:'teste'},query:{}},response);
  assert.equal(body.pinSync,true);assert.equal(body.chats[jidOf(1)].pinned,false);
  await extension.pinHandler(controller)({params:{instanceName:'teste'},body:{chat:'abc',pinned:true}},response);assert.equal(status,422);
  service.client.chatModify=async()=>{throw new Error('sem chave');};
  await extension.pinHandler(controller)({params:{instanceName:'teste'},body:{chat:jidOf(1),pinned:true}},response);assert.equal(status,502);
});

test('fixadas: a central mostra as mesmas do WhatsApp e fixar pela central fixa no WhatsApp',async t=>{
  const group='120363123@g.us',now=Date.now(),pins=[];
  let remote={[jidOf(1)]:{pinned:true,pinAt:now-60_000},[group]:{pinned:true,pinAt:now-60_000}},pinsSnapshotAt=now-30_000;
  const {call,server}=await serverWith(t,{
    '/findChats/':[chatRow(jidOf(1),'Fixada no celular'),chatRow(jidOf(2),'Fixada só na central'),chatRow(jidOf(3),'Normal'),chatRow(group,'Grupo fixado')],'/findContacts/':[],
    '/localGroups/':{groups:[{id:group,subject:'Grupo fixado'}]},
    '/localArchived/':()=>({archiveSync:true,pinSync:true,pinsSnapshotAt,chats:remote}),
    '/localPin/':input=>{pins.push(input);remote={...remote,[input.chat]:{pinned:input.pinned,pinAt:Date.now()}};return {success:true,chat:input.chat,pinned:input.pinned,pinAt:Date.now()};}
  });
  const state=async()=>Object.fromEntries((await call('/api/chats')).body.filter(chat=>!chat.isGroup).map(chat=>[chat.jid,chat.pinned===true]));
  assert.deepEqual(await state(),{[jidOf(1)]:true,[jidOf(2)]:false,[jidOf(3)]:false});
  assert.deepEqual((await call('/api/group-presentation')).body.pinned,[group],'grupo fixado no celular vai para o topo');
  // Fixar pela central chama o WhatsApp e vale também na lista.
  assert.equal((await call('/api/chat-state?jid='+encodeURIComponent(jidOf(2)),'PATCH',{pinned:true})).status,200);
  assert.deepEqual(pins.at(-1),{chat:jidOf(2),pinned:true});
  assert.equal((await state())[jidOf(2)],true);
  const fourth=await call('/api/chat-state?jid='+encodeURIComponent(jidOf(3)),'PATCH',{pinned:true});
  assert.equal(fourth.status,409,'limite de 3 soma contatos e grupos, como no WhatsApp');assert.equal(pins.length,1);
  // Desafixar no celular depois vale aqui.
  remote={...remote,[jidOf(1)]:{pinned:false,pinAt:Date.now()+1000},[group]:{pinned:false,pinAt:Date.now()+1000}};server.invalidateChats();
  assert.equal((await state())[jidOf(1)],false);
  assert.deepEqual((await call('/api/group-presentation')).body.pinned,[]);
  const pinnedGroup=await call("/api/group-presentation/pin","PATCH",{jid:group,pinned:true});assert.equal(pinnedGroup.status,200,JSON.stringify(pinnedGroup.body));assert.equal(pinnedGroup.body.pinned[0],group);
  assert.deepEqual(pins.at(-1),{chat:group,pinned:true});
});

test('não lidas: reações depois da leitura não contam e grupo aberto na central fica lido',async t=>{
  const group='120363123@g.us',other='120363456@g.us',at=1793200000;
  const msg=(jid,id,ts,message,status='DELIVERY_ACK',participant)=>({key:{id,remoteJid:jid,fromMe:false,...(participant?{participant}:{})},message,messageTimestamp:ts,status,messageType:Object.keys(message)[0]});
  const histories={
    [group]:[msg(group,'g3',at+20,{conversation:'Nova'},'DELIVERY_ACK',jidOf(9)),msg(group,'g2',at+10,{conversation:'Outra'},'DELIVERY_ACK',jidOf(9)),msg(group,'g1',at,{conversation:'Lida'},'READ',jidOf(9))],
    [other]:[msg(other,'r2',at+30,{reactionMessage:{key:{id:'o1'},text:'👍'}}),msg(other,'r1',at+20,{reactionMessage:{key:{id:'o1'},text:'❤️'}}),msg(other,'o1',at,{conversation:'Lida no celular'},'READ',jidOf(8))],
    [jidOf(1)]:[msg(jidOf(1),'p2',at+10,{reactionMessage:{key:{id:'p1'},text:'😂'}}),msg(jidOf(1),'p1',at+5,{conversation:'Nova de verdade'})]
  };
  const row=(jid,unread)=>({remoteJid:jid,pushName:'X',unreadCount:unread,lastMessage:histories[jid][0]});
  let groupUnread=2;
  const {call,server}=await serverWith(t,{
    '/findChats/':()=>[row(group,groupUnread),row(other,2),row(jidOf(1),2)],'/findContacts/':[],
    '/findMessages/':input=>({messages:{total:3,pages:1,currentPage:1,records:histories[input.where.key.remoteJid] || []}})
  });
  const unread=async()=>Object.fromEntries((await call('/api/chats')).body.map(chat=>[chat.jid,chat.unread]));
  assert.deepEqual(await unread(),{[group]:2,[other]:0,[jidOf(1)]:1},'reações não contam; mensagem de verdade conta');
  assert.equal((await call('/api/read','POST',{jid:group,keys:[],lastSeenId:'g3'})).status,200);
  assert.equal((await unread())[group],0,'grupo aberto na central fica lido');
  assert.equal((await call('/api/read','POST',{jid:group,keys:[{id:'g3',remoteJid:group,fromMe:false}]})).status,422,'grupo não envia confirmação ao WhatsApp');
  histories[group].unshift(msg(group,'g4',at+40,{conversation:'Chegou depois'},'DELIVERY_ACK',jidOf(9)));groupUnread=3;server.invalidateChats();
  assert.equal((await call('/api/chats')).body.find(chat=>chat.jid===group).unread,1,'mensagem nova depois da leitura volta a contar');
});

test('contatos: agenda e conversas juntas, sem duplicar telefone e identificador privado, com busca e páginas',async t=>{
  const {call}=await serverWith(t,{
    '/findChats/':[chatRow(lid,'Ana LID',1793200100,jidOf(1)),chatRow(jidOf(2),'Bruno',1793200000)],
    '/findContacts/':[{remoteJid:lid,pushName:'Ana Souza',lid:null},{remoteJid:jidOf(1),pushName:'Ana Souza'},{remoteJid:jidOf(4),pushName:'Carla Agenda'},{remoteJid:jidOf(5)},{remoteJid:'status@broadcast',pushName:'Status'}]
  });
  await call('/api/contact?jid='+encodeURIComponent(jidOf(4)),'PATCH',{labels:['VIP']});
  const all=(await call('/api/contacts')).body;
  assert.deepEqual({total:all.total,withChat:all.withChat},{total:3,withChat:2},'agenda sem nome e broadcast ficam de fora');
  assert.deepEqual(all.contacts.map(row=>[row.name,row.hasChat]),[['Ana Souza',true],['Bruno',true],['Carla Agenda',false]]);
  assert.equal(all.contacts[0].jid,lid);assert.equal(all.contacts[0].phone,jidOf(1).split('@')[0],'identificador privado mostra o telefone conhecido');
  assert.deepEqual(all.contacts[2].labels,['VIP']);assert.equal(all.contacts[2].notesCount,0);assert.equal(all.contacts[2].notes,undefined);
  assert.deepEqual((await call('/api/contacts?search=carla')).body.contacts.map(row=>row.name),['Carla Agenda']);
  const page=(await call('/api/contacts?limit=1&offset=1')).body;assert.deepEqual([page.total,page.contacts.length,page.contacts[0].name],[3,1,'Bruno']);
  assert.equal((await call('/api/contacts?limit=0')).status,422);assert.equal((await call('/api/contacts?status=x')).status,422);
});

// Baileys de mentira com a mesma interface usada pela extensão (consulta, decodificação de snapshot e de patches).
function fakeBaileys(rounds,collection='regular_low') {
  let call=0;
  return {
    library:{
      S_WHATSAPP_NET:'@s.whatsapp.net',newLTHashState:()=>({version:0,hash:Buffer.alloc(128),indexValueMap:{}}),
      extractSyncdPatches:async()=>({[collection]:rounds[call++]}),
      decodeSyncdSnapshot:async(name,snapshot)=>({state:{version:snapshot.version},mutationMap:Object.fromEntries(snapshot.mutations.map((item,i)=>['s'+i,item]))}),
      decodePatches:async(name,patches,state)=>({state:{version:state.version+patches.length},mutationMap:Object.fromEntries(patches.flatMap(patch=>patch.mutations).map((item,i)=>['p'+i,item]))})
    }
  };
}

test('lê listas personalizadas de regular e aplica remoções sem alterar a sessão',async()=>{
  const group='120363@g.us',m=(index,value)=>({index,syncAction:{value}});
  const edit=(id,name,type,extra={})=>m(['label_edit',id],{labelEditAction:{name,type,...extra}});
  const link=(id,jid,labeled=true)=>m(['label_jid',id,jid],{labelAssociationAction:{labeled}});
  const rounds=[{snapshot:{version:4,mutations:[
    edit('1','Trabalho',5,{orderIndex:2}),edit('2','Família',5,{orderIndex:1}),edit('3','Grupos',2),
    edit('4','Apagada',5,{deleted:true}),link('1',group),link('1',lid),link('3',group),link('4',group)
  ]},hasMorePatches:true},{patches:[{version:{version:5},mutations:[link('1',lid,false),link('2',jidOf(1)),link('2','status@broadcast')]}]}];
  const {library}=fakeBaileys(rounds,'regular'),queries=[];
  const key=Buffer.alloc(32,1),decodePatches=library.decodePatches;
  library.decodePatches=async(name,patches,state,getKey)=>{
    assert.deepEqual((await getKey('fixture')).keyData,key);
    return decodePatches(name,patches,state);
  };
  const extension=createExtension({},{},{loadBaileys:async()=>library});
  const service={instanceId:'inst',client:{query:async node=>{queries.push(node.content[0].content[0].attrs);return {};},authState:{keys:{get:async()=>({fixture:{keyData:key.toString('base64')}})}}}};
  const response={status(code) {assert.equal(code,200);return this;},json(value) {return value;}};
  const result=await extension.listsHandler({waMonitor:{waInstances:{teste:service}}})({params:{instanceName:'teste'}},response);
  assert.deepEqual(result.lists,[{id:'2',name:'Família',jids:[jidOf(1)]},{id:'1',name:'Trabalho',jids:[group]}]);
  assert.deepEqual(queries.map(({name,version})=>[name,version]),[['regular','0'],['regular','4']]);
});

test('snapshot preserva trancamento de grupos e contatos junto do estado de arquivo',async()=>{
  const at=Date.now(),group='120363123@g.us';
  const mutation=(type,jid,value)=>({index:[type,jid],syncAction:{value:{timestamp:at,...value}}});
  const {library}=fakeBaileys([{snapshot:{version:1,mutations:[
    mutation('lock',group,{lockChatAction:{locked:true}}),
    mutation('archive',group,{archiveChatAction:{archived:true}}),
    mutation('lock',jidOf(1),{lockChatAction:{locked:true}}),
    mutation('lock',jidOf(2),{lockChatAction:{locked:false}})
  ]}}]);
  const saved=[];
  const extension=createExtension({load:()=>({}),save:()=>{}},{load:()=>({}),save:value=>saved.push(structuredClone(value)),delayMs:5},{loadBaileys:async()=>library});
  const service={instanceId:'inst',client:{ev:{on(){}},query:async()=>({}),authState:{keys:{get:async()=>({})}}}};
  await extension.archiveSnapshot(service);
  await wait(30);
  const state=saved.at(-1).inst;
  assert.equal(state[group].locked,true);
  assert.equal(state[group].archived,true);
  assert.equal(state[jidOf(1)].locked,true);
  assert.equal(state[jidOf(1)].archived,undefined);
  assert.equal(state[jidOf(2)].locked,false);
  extension.rememberArchive(service,group,false,at+1);
  await wait(30);
  assert.equal(saved.at(-1).inst[group].locked,true);
  assert.equal(saved.at(-1).inst[group].archived,false);
});

test('Central recebe trancamento mesmo quando a conversa nunca teve registro de arquivo',async t=>{
  const group='120363123@g.us',at=Date.now();
  const {call}=await serverWith(t,{
    '/findChats/':[chatRow(group,'Grupo trancado'),chatRow(jidOf(1),'Contato trancado')],
    '/findContacts/':[], '/localGroups/':{groups:[{id:group,subject:'Grupo trancado'}]},
    '/localArchived/':{archiveSync:true,chats:{
      [group]:{locked:true,lockedAt:at},
      [jidOf(1)]:{locked:true,lockedAt:at}
    }}
  });
  const {body}=await call('/api/chats');
  assert.equal(body.find(chat=>chat.jid===group).locked,true);
  assert.equal(body.find(chat=>chat.jid===jidOf(1)).locked,true);
});

test('extensão lê as arquivadas antigas do WhatsApp sem alterar a sessão e sem apagar o que é mais novo',async()=>{
  const at=Date.now(),m=(type,jid,value,timestamp)=>({index:[type,jid],syncAction:{value:{timestamp:{toNumber:()=>timestamp},...value}}});
  const rounds=[
    {snapshot:{version:5,mutations:[m('archive',jidOf(1),{archiveChatAction:{archived:true,messageRange:{lastMessageTimestamp:{toNumber:()=>1700000000}}}},at-86400_000),m('archive',jidOf(2),{archiveChatAction:{archived:true}},at-86400_000),m('archive','120363@g.us',{archiveChatAction:{archived:true}},at),m('pin_v1',jidOf(3),{pinAction:{pinned:true}},at)]},patches:[],hasMorePatches:true},
    {patches:[{mutations:[m('archive',lid,{archiveChatAction:{archived:true}},at-1000),m('setting_unarchiveChats',undefined,{unarchiveChatsSetting:{unarchiveChats:true}},at)]}],hasMorePatches:false}
  ];
  const {library}=fakeBaileys(rounds),queries=[],saved=[];
  const extension=createExtension({load:()=>({}),save:()=>{}},{load:()=>({inst:{[jidOf(2)]:{archived:false,updatedAt:at}}}),save:value=>saved.push(structuredClone(value)),delayMs:5},{loadBaileys:async()=>library});
  const writes=[],socket={ev:{on(){}},query:async node=>{queries.push(node.content[0].content[0].attrs);return {};},authState:{creds:{},keys:{get:async()=>({}),set:async()=>writes.push(1)}}};
  const service={instanceId:'inst',client:socket},controller={waMonitor:{waInstances:{teste:service}}};
  let body,status;const response={status(code) {status=code;return this;},json(value) {body=value;return this;}};
  await extension.archiveSnapshotHandler(controller)({params:{instanceName:'teste'},query:{}},response);
  assert.equal(status,200);assert.deepEqual({archived:body.archived,changed:body.changed,unarchiveChats:body.unarchiveChats},{archived:4,changed:3,unarchiveChats:true});
  assert.deepEqual(queries,[{name:'regular_low',version:'0',return_snapshot:'true'},{name:'regular_low',version:'5',return_snapshot:'false'}],'pede o snapshot e depois as mudanças seguintes');
  assert.equal(writes.length,0,'nunca grava no estado de sincronização da sessão');
  await wait(30);const chats=saved.at(-1).inst;
  assert.equal(chats[jidOf(1)].archived,true);assert.equal(chats[jidOf(1)].lastMessageAt,1700000000_000);
  assert.equal(chats[jidOf(2)].archived,false,'desarquivar registrado depois vale mais que o snapshot antigo');
  assert.equal(chats[lid].archived,true);assert.equal(chats['120363@g.us'].archived,true);
  assert.deepEqual(chats[jidOf(3)],{pinned:true,pinAt:at},'fixação do snapshot fica registrada, sem estado de arquivo');
  await extension.archivedHandler(controller)({params:{instanceName:'teste'},query:{}},response);
  assert.equal(body.snapshot,true);assert.ok(body.snapshotAt>=at);assert.equal(body.unarchiveChats,true);
  await extension.archiveSnapshotHandler({waMonitor:{waInstances:{}}})({params:{instanceName:'teste'},query:{}},response);assert.equal(status,503);
  const failing=createExtension({load:()=>({}),save:()=>{}},{load:()=>({}),save:()=>{}},{loadBaileys:async()=>({...library,extractSyncdPatches:async()=>{throw new Error('failed to find key "abc" to decode mutation');}})});
  await failing.archiveSnapshotHandler(controller)({params:{instanceName:'teste'},query:{}},response);assert.equal(status,200);assert.equal(body.success,false);assert.equal(body.reason,'missing-key');assert.match(body.error,/chaves/);assert.match(body.detail,/failed to find key/);
});

test('grupos arquivados no celular aparecem na pasta, inclusive sem conversa na Evolution',async t=>{
  const group='120363123@g.us',unknown='120363456@g.us',now=Date.now();
  let remote={[group]:{archived:true,updatedAt:now-1000},[unknown]:{archived:true,updatedAt:now-1000}};
  const {call,server}=await serverWith(t,{'/findChats/':[chatRow(group,'Grupo do celular')],'/findContacts/':[],'/localGroups/':{groups:[{id:group,subject:'Grupo do celular'}]},'/localArchived/':()=>({archiveSync:true,snapshot:true,snapshotAt:now,unarchiveChats:false,chats:remote}),'/archiveChat/':()=>({archived:true})});
  const chats=(await call('/api/chats')).body;
  assert.equal(chats.find(chat=>chat.jid===group)?.archived,true);
  assert.equal(chats.find(chat=>chat.jid===unknown)?.isGroup,true);
  assert.deepEqual((await call('/api/group-presentation')).body.archived.sort(),[group,unknown].sort());
  remote={...remote,[group]:{archived:false,updatedAt:Date.now()+1000}};server.invalidateChats();
  assert.equal((await call('/api/group-presentation')).body.archived.includes(group),false);
  const changed=await call('/api/group-presentation/archive','PATCH',{jid:unknown,archived:false});
  assert.equal(changed.status,200);assert.equal(changed.body.archived.includes(unknown),false);
});

test('central busca as arquivadas antigas, avisa extensão desatualizada e aplica "mensagem nova desarquiva"',async t=>{
  const now=Date.now(),seconds=ms=>Math.floor(ms/1000);let remote={},snapshotAt=null,snapshots=0,unarchiveChats=false;
  const routes={
    '/findChats/':[chatRow(jidOf(1),'Antiga arquivada',seconds(now-3*86400_000)),chatRow(jidOf(2),'Arquivada e respondida',seconds(now-60_000))],'/findContacts/':[],
    '/localArchivedSnapshot/':()=>{snapshots++;remote={[jidOf(1)]:{archived:true,updatedAt:now-5*86400_000,lastMessageAt:now-3*86400_000},[jidOf(2)]:{archived:true,updatedAt:now-5*86400_000,lastMessageAt:now-4*86400_000}};snapshotAt=now;return {success:true,archived:2,changed:2,snapshotAt};},
    '/localArchived/':()=>({extensionVersion:2,archiveSync:true,snapshot:true,snapshotAt,unarchiveChats,chats:remote})
  };
  const {call,server}=await serverWith(t,routes);
  const state=async()=>Object.fromEntries((await call('/api/chats')).body.map(chat=>[chat.jid,chat.archived]));
  assert.deepEqual(await state(),{[jidOf(1)]:false,[jidOf(2)]:false});assert.equal(snapshots,0,'nos testes a leitura automática fica desligada');
  const result=await call('/api/archived/sync','POST',{});assert.equal(result.status,200);assert.equal(result.body.archived,2);
  assert.deepEqual(await state(),{[jidOf(1)]:true,[jidOf(2)]:true},'"Manter arquivadas" ligado: ficam arquivadas');
  unarchiveChats=true;server.invalidateChats();
  assert.deepEqual(await state(),{[jidOf(1)]:true,[jidOf(2)]:false},'com mensagem depois de arquivar, sai das arquivadas como no celular');
  delete routes['/localArchivedSnapshot/'];const old=await call('/api/archived/sync','POST',{});assert.equal(old.status,409);assert.match(old.body.error,/Iniciar WhatsApp Local/);
});

test('central sobe a leitura automática uma vez quando a extensão ainda não leu as arquivadas',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'whatsapp-local-archive-auto-'));let snapshotAt=null,snapshots=0;
  const fetchImpl=async url=>{const route=new URL(url).pathname;let body={};
    if(route.includes('/localArchivedSnapshot/')) {snapshots++;snapshotAt=Date.now();body={success:true,archived:0,changed:0,snapshotAt};}
    else if(route.includes('/localArchived/')) body={extensionVersion:2,archiveSync:true,snapshot:true,snapshotAt,chats:{}};
    else if(route.includes('/findChats/')) body=[chatRow(jidOf(1),'Ana')];else if(route.includes('/findContacts/')) body=[];
    return new Response(JSON.stringify(body),{status:200});};
  const credentials={has:async()=>false,get:async()=>null,set:async()=>{},remove:async()=>{},close:async()=>{}};
  const server=createWhatsAppServer({config:{apiUrl:'http://127.0.0.1:1',apiKey:'x',instanceName:'t'},storeDir:dir,fetchImpl,credentials,disableWorkers:true,autoArchiveSnapshot:true});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});await server.cleanup;await fs.rm(dir,{recursive:true,force:true});});
  const base='http://127.0.0.1:'+server.address().port,token=(await (await fetch(base)).text()).match(/content="([a-f0-9]{64})"/)[1];
  const chats=()=>fetch(base+'/api/chats',{headers:{'X-WhatsApp-Token':token}}).then(response=>response.json());
  await Promise.all([chats(),chats(),chats()]);await wait(30);await chats();await chats();
  assert.equal(snapshots,1,'uma leitura só, mesmo com várias telas abertas');
});

test('atualização importa grupos mesmo após snapshot antigo e não repete leitura parcial em cada polling',async t=>{
  for(const partial of [false,true]) {
    let snapshots=0,groupsSnapshotAt=null;
    const {call}=await serverWith(t,{
      '/findChats/':[], '/findContacts/':[],
      '/localArchived/':()=>({archiveSync:true,snapshot:true,snapshotAt:1,groupArchiveSync:true,groupsSnapshotAt,chats:{}}),
      '/localArchivedSnapshot/':()=>{snapshots++;if(!partial) groupsSnapshotAt=Date.now();return {success:true,partial,snapshotAt:Date.now()};}
    },{autoArchiveSnapshot:true});
    await call('/api/chats');await wait(30);await call('/api/chats');await wait(30);await call('/api/chats');
    assert.equal(snapshots,1,'o snapshot antigo é atualizado uma vez; leitura parcial aguarda antes de repetir');
  }
});

test('renova um snapshot de grupos expirado e corrige a caixa de entrada sem repetir a consulta',async t=>{
  const group='120363123@g.us';
  let now=Date.now(),snapshotAt=now,snapshots=0,remote={};
  const {call,server}=await serverWith(t,{
    '/findChats/':[chatRow(group,'Grupo arquivado no WhatsApp')],'/findContacts/':[],
    '/localGroups/':{groups:[{id:group,subject:'Grupo arquivado no WhatsApp'}]},
    '/localArchived/':()=>({archiveSync:true,snapshot:true,snapshotAt,groupArchiveSync:true,groupsSnapshotAt:snapshotAt,chats:remote}),
    '/localArchivedSnapshot/':()=>{snapshots++;snapshotAt=now;remote={[group]:{archived:true,updatedAt:now-1000}};return {success:true,archived:1,snapshotAt};}
  },{autoArchiveSnapshot:true,now:()=>now});
  const state=async()=> (await call('/api/chats')).body.find(chat=>chat.jid===group)?.archived;
  assert.equal(await state(),false);
  assert.equal(snapshots,0);
  now+=6*60_000;server.invalidateChats();
  await Promise.all([state(),state(),state()]);
  assert.equal(await state(),true);
  assert.equal(snapshots,1);
});

test('health informa a versão do código em execução para o iniciador reiniciar uma central antiga',async t=>{
  const {buildId}=require('../lib/build-id.cjs');
  const {server}=await serverWith(t,{'/findChats/':[],'/findContacts/':[]});
  const base='http://127.0.0.1:'+server.address().port,health=await (await fetch(base+'/health')).json();
  assert.equal(health.service,'whatsapp-local');assert.equal(health.build,buildId());assert.equal(health.stale,false);assert.equal(health.pid,process.pid);
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'whatsapp-local-build-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  await fs.mkdir(path.join(dir,'lib'));await fs.writeFile(path.join(dir,'server.cjs'),'a');const first=buildId(dir);
  await fs.writeFile(path.join(dir,'lib','x.cjs'),'b');assert.notEqual(buildId(dir),first,'qualquer arquivo novo da central muda a versão');
});

test('arquivada por identificador privado (@lid) também vale para o telefone da conversa',async()=>{
  const rounds=[{snapshot:{version:1,mutations:[{index:['archive',lid],syncAction:{value:{timestamp:{toNumber:()=>Date.now()-1000},archiveChatAction:{archived:true}}}}]},patches:[],hasMorePatches:false}];
  const {library}=fakeBaileys(rounds),saved=[],handlers={};
  const extension=createExtension({load:()=>({}),save:()=>{}},{load:()=>({}),save:value=>saved.push(structuredClone(value)),delayMs:5},{loadBaileys:async()=>library});
  const socket={ev:{on(event,handler){(handlers[event] ||= []).push(handler);}},query:async()=>({}),authState:{creds:{},keys:{get:async()=>({})}},signalRepository:{lidMapping:{getPNForLID:async jid=>jid===lid?jidOf(7).replace('@',':0@'):jid==='999999999999999@lid'?jidOf(8).replace('@',':3@'):null}}};
  const service={instanceId:'inst',client:socket};
  const result=await extension.archiveSnapshot(service);
  assert.deepEqual({archived:result.archived,lid:result.lid,linked:result.linked},{archived:1,lid:1,linked:1});
  extension.observe(service);for(const handler of handlers['chats.update']) handler([{id:'999999999999999@lid',archived:true}]);
  await wait(40);const chats=saved.at(-1).inst;
  assert.equal(chats[lid].archived,true);assert.equal(chats[jidOf(7)].archived,true,'telefone ganha o mesmo estado, sem o :dispositivo');
  assert.equal(chats[jidOf(8)].archived,true,'atualização ao vivo por @lid também chega ao telefone');
});

test('arquivadas sem conversa na Evolution entram em Arquivadas, sem duplicar telefone e @lid',async t=>{
  const now=Date.now(),remote={
    [jidOf(1)]:{archived:true,updatedAt:now-1000},
    [jidOf(5)]:{archived:true,updatedAt:now-1000,alias:'555555555555555@lid'},'555555555555555@lid':{archived:true,updatedAt:now-1000,alias:jidOf(5)},
    '666666666666666@lid':{archived:true,updatedAt:now-1000},[jidOf(6)]:{archived:false,updatedAt:now-1000},[jidOf(7)]:{archived:true,updatedAt:now-1000}
  };
  const {call}=await serverWith(t,{'/findChats/':[chatRow(jidOf(1),'Na lista')],'/findContacts/':[{remoteJid:jidOf(5),pushName:'Agenda Cinco'}],'/localArchived/':()=>({extensionVersion:2,archiveSync:true,snapshot:true,snapshotAt:now,unarchiveChats:false,chats:remote}),'/archiveChat/':input=>({chatId:input.chat,archived:true})});
  await call('/api/chat-state?jid='+encodeURIComponent(jidOf(7)),'PATCH',{archived:false});
  const chats=(await call('/api/chats')).body,byJid=Object.fromEntries(chats.map(chat=>[chat.jid,chat]));
  assert.deepEqual(chats.map(chat=>chat.jid).sort(),[jidOf(1),jidOf(5),'666666666666666@lid'].sort(),'telefone e @lid da mesma pessoa viram uma conversa; desarquivada pela central some');
  assert.equal(byJid[jidOf(5)].name,'Agenda Cinco');assert.equal(byJid[jidOf(5)].archived,true);assert.deepEqual(byJid[jidOf(5)].aliasJids,['555555555555555@lid']);
  assert.equal(byJid['666666666666666@lid'].name,'Conversa arquivada');assert.equal(byJid['666666666666666@lid'].lastMessage,null);
});

test('leitura das arquivadas: falha depois do snapshot guarda o que já leu; motivo da falha chega à central',async t=>{
  const at=Date.now(),m=(jid,archived)=>({index:['archive',jid],syncAction:{value:{timestamp:{toNumber:()=>at-1000},archiveChatAction:{archived}}}});
  let call=0;const library={S_WHATSAPP_NET:'@s.whatsapp.net',newLTHashState:()=>({version:0}),
    extractSyncdPatches:async()=>{call++;if(call===1) return {regular_low:{snapshot:{version:3,mutations:[m(jidOf(1),true)]},patches:[],hasMorePatches:true}};throw new Error('Timed Out');},
    decodeSyncdSnapshot:async(name,snapshot)=>({state:{version:snapshot.version},mutationMap:{a:snapshot.mutations[0]}}),decodePatches:async()=>{throw new Error('nunca');}};
  const saved=[],extension=createExtension({load:()=>({}),save:()=>{}},{load:()=>({}),save:value=>saved.push(structuredClone(value)),delayMs:5},{loadBaileys:async()=>library});
  const service={instanceId:'inst',client:{ev:{on(){}},query:async()=>({}),authState:{creds:{},keys:{get:async()=>({})}}}};
  const result=await extension.archiveSnapshot(service);assert.equal(result.partial,true);assert.equal(result.archived,1);
  await wait(30);assert.equal(saved.at(-1).inst[jidOf(1)].archived,true);
  const {call:api}=await serverWith(t,{'/findChats/':[],'/findContacts/':[],'/localArchivedSnapshot/':()=>({success:false,reason:'timeout',error:'O WhatsApp não respondeu à leitura das arquivadas.',detail:'Timed Out'})});
  const failed=await api('/api/archived/sync','POST',{});assert.equal(failed.status,502);assert.match(failed.body.error,/motivo informado: Timed Out/);
});
