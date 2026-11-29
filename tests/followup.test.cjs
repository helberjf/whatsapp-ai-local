const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {createStore}=require('../lib/store.cjs');
const {createFollowUpService,personalize}=require('../lib/followup.cjs');
// Segunda-feira, 16/11/2026, 10:00 em São Paulo.
const START=Date.parse('2026-11-16T13:00:00Z'),HOUR=3600_000,MIN=60_000;
const ana='5511998765432@s.whatsapp.net';
async function fixture(t) {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'whatsapp-followup-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const store=createStore(dir),sent=[],time={value:START},chats=[];
  const client={chats:async()=>chats.map(chat=>({...chat})),sendText:async(to,text)=>{sent.push({to,text});const id='f'+sent.length;
    // A conversa passa a terminar com o follow-up, como no WhatsApp.
    const chat=chats.find(item=>item.jid===to);if(chat) chat.lastMessage={id,fromMe:true,timestamp:time.value};return {id};}};
  const followUp=createFollowUpService({store,client,now:()=>time.value});
  const say=(jid,fromMe,extra={})=>{let chat=chats.find(item=>item.jid===jid);if(!chat) chats.push(chat={jid,name:'Ana Souza',...extra});chat.lastMessage={id:'m'+Math.random(),fromMe,timestamp:time.value};};
  return {store,client,followUp,sent,time,chats,say,advance:ms=>{time.value+=ms;}};
}

test('personaliza com o primeiro nome só quando parece um nome',()=>{
  assert.equal(personalize('Oi{nome}! Tudo bem?','Ana Souza'),'Oi, Ana! Tudo bem?');
  assert.equal(personalize('Oi{nome}! Tudo bem?','+55 11 99999-8888'),'Oi! Tudo bem?');
  assert.equal(personalize('Oi{nome}!',''),'Oi!');
});
test('começa desligado e valida a configuração',async t=>{
  const f=await fixture(t);f.say(ana,true);f.advance(48*HOUR);await f.followUp.tick();assert.equal(f.sent.length,0);
  const view=await f.followUp.view();assert.equal(view.enabled,false);assert.equal(view.messages.length,2);
  for(const input of [{},{other:1},{delayHours:0},{delayHours:200},{days:[]},{start:'19:00',end:'09:00'},{messages:[]},{messages:['a','b','c','d']},{messages:['x'.repeat(1001)]},{enabled:'sim'}]) await assert.rejects(f.followUp.save(input),error=>error.status===422);
});
test('retoma conversa sem resposta depois do intervalo, uma mensagem por vez, até acabar a lista',async t=>{
  const f=await fixture(t);
  f.say('5511900000001@s.whatsapp.net',true);// conversa anterior a ligar o recurso
  await f.followUp.save({enabled:true,delayHours:24});
  f.advance(MIN);f.say(ana,true);
  f.say('5511900000002@s.whatsapp.net',false);// cliente falou por último
  f.say('5511900000003@s.whatsapp.net',true);f.say('5511900000004@s.whatsapp.net',true);f.say('120363000000000001@g.us',true);
  await f.store.update(data=>{data.contacts={'5511900000003@s.whatsapp.net':{automationPaused:true},'5511900000004@s.whatsapp.net':{crm:{stage:'won'}}};});
  f.advance(23*HOUR);await f.followUp.tick();assert.equal(f.sent.length,0);
  f.advance(HOUR);await f.followUp.tick();await f.followUp.tick();
  assert.deepEqual(f.sent,[{to:ana,text:'Oi, Ana! Passando para saber se ficou alguma dúvida. Posso ajudar em algo?'}]);
  f.advance(24*HOUR);await f.followUp.tick();
  assert.deepEqual(f.sent.map(item=>item.text),['Oi, Ana! Passando para saber se ficou alguma dúvida. Posso ajudar em algo?','Oi, Ana! Só retomando a nossa conversa: se ainda tiver interesse, é só me responder por aqui.']);
  f.advance(72*HOUR);await f.followUp.tick();assert.equal(f.sent.length,2);
  const view=await f.followUp.view();assert.deepEqual(view.log.map(entry=>entry.detail),['Follow-up 2 de 2 enviado.','Follow-up 1 de 2 enviado.']);
});
test('cliente responde: contagem recomeça quando você volta a falar e ele some de novo',async t=>{
  const f=await fixture(t);await f.followUp.save({enabled:true,delayHours:2,messages:['Oi{nome}, conseguiu ver?']});
  f.advance(MIN);f.say(ana,true);f.advance(2*HOUR);await f.followUp.tick();assert.equal(f.sent.length,1);
  f.advance(HOUR);f.say(ana,false);await f.followUp.tick();assert.equal((await f.followUp.view()).active,0);
  f.advance(10*MIN);f.say(ana,true);f.advance(2*HOUR);await f.followUp.tick();assert.equal(f.sent.length,2);
  f.advance(10*HOUR);await f.followUp.tick();assert.equal(f.sent.length,2);
});
test('só envia nos dias e horários escolhidos e pula quem tem compromisso marcado',async t=>{
  const f=await fixture(t);await f.followUp.save({enabled:true,delayHours:10,start:'09:00',end:'18:00',days:[1,2,3,4,5]});f.advance(MIN);
  f.say(ana,true);
  // Segunda 20:00: fora do horário.
  f.advance(10*HOUR);await f.followUp.tick();assert.equal(f.sent.length,0);
  // Terça 09:00: dentro do horário.
  f.advance(13*HOUR);await f.followUp.tick();assert.equal(f.sent.length,1);
  const g=await fixture(t);await g.followUp.save({enabled:true,delayHours:1});g.advance(MIN);g.say(ana,true);
  await g.store.update(data=>{data.sales={appointments:[{id:'a1',jid:ana,status:'confirmed',start:new Date(START+5*HOUR).toISOString(),end:new Date(START+6*HOUR).toISOString()}]};});
  g.advance(2*HOUR);await g.followUp.tick();assert.equal(g.sent.length,0);
});
test('envio sem confirmação não é repetido e desligar interrompe',async t=>{
  const f=await fixture(t);let attempts=0;f.client.sendText=async()=>{attempts++;throw Error('falhou');};
  await f.followUp.save({enabled:true,delayHours:1});f.advance(MIN);f.say(ana,true);f.advance(HOUR);
  await f.followUp.tick();f.advance(5*HOUR);await f.followUp.tick();assert.equal(attempts,1);
  assert.match((await f.followUp.view()).log[0].detail,/não será repetido/);
  const g=await fixture(t);await g.followUp.save({enabled:true,delayHours:1});g.advance(MIN);g.say(ana,true);await g.followUp.save({enabled:false});g.advance(2*HOUR);await g.followUp.tick();assert.equal(g.sent.length,0);
});
