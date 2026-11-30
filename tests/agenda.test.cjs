const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {createStore}=require('../lib/store.cjs');
const {parseAgendaMessage}=require('../lib/agenda-parser.cjs');
const {createAgendaService}=require('../lib/agenda.cjs');
const NOW=Date.parse('2026-11-30T12:00:00Z'),jid='120363000001@g.us';
const parse=text=>parseAgendaMessage(text,{now:NOW});

test('datas em português usam São Paulo e duração padrão de uma hora',()=>{
  const event=parse('Dentista amanhã às 14h');
  assert.equal(event.start,'2026-12-01T17:00:00.000Z');
  assert.equal(event.end,'2026-12-01T18:00:00.000Z');
  assert.equal(event.title,'Dentista');
  assert.equal(parse('Reunião 02/12/2026 às 10:30').start,'2026-12-02T13:30:00.000Z');
  assert.equal(parse('Treino sexta às 18h').start,'2026-12-04T21:00:00.000Z');
  assert.equal(parse('Consulta dia 2 de dezembro às 9h').start,'2026-12-02T12:00:00.000Z');
});
test('duração explícita em minutos, horas e intervalo substitui o padrão',()=>{
  for(const [suffix,minutes] of [['por 90 minutos',90],['durante 2 horas',120],['por 1h30',90],['por uma hora e meia',90],['por meia hora',30],['com duração de 45 min',45]]) {
    const event=parse('Reunião amanhã às 14h '+suffix);assert.equal(event.durationMinutes,minutes,suffix);
  }
  assert.equal(parse('Reunião amanhã das 14h às 16h').durationMinutes,120);
});
test('duração antes da hora, dia do mês e horário por extenso não confundem o início',()=>{
  assert.equal(parse('Reunião por 2 horas amanhã às 14h').durationMinutes,120);
  assert.equal(parse('Dentista dia 2 às 14 horas').start,'2026-12-02T17:00:00.000Z');
  assert.equal(parse('Reunião amanhã às 14h30 por 45 minutos').start,'2026-12-01T17:30:00.000Z');
  assert.equal(parse('Reunião amanhã às 14h por dois dias')?.error?.length>0,true);
});
test('horários ambíguos e minutos inválidos não são silenciosamente corrigidos',()=>{
  for(const text of ['Dentista amanhã às 14:90','Dentista amanhã às 14h5','Reunião amanhã às 10h ou às 14h','Reunião amanhã às 14h por 2h90','Reunião amanhã 14h e 16h','Reunião amanhã das 14h às 16:999']) assert.ok(parse(text)?.error,text);
});
test('não inventa datas, rejeita datas impossíveis/passadas e durações inválidas',()=>{
  assert.equal(parse('Bom dia pessoal'),null);
  assert.equal(parse('Dentista às 14h').start,'2026-11-30T17:00:00.000Z','sem data: hoje, se o horário ainda não passou');
  assert.equal(parse('Dentista às 8h').start,'2026-12-01T11:00:00.000Z','sem data e horário já passado: amanhã');
  for(const text of ['Dentista amanhã','Consulta 31/02/2027 às 10h','Reunião hoje às 8h','Reunião amanhã às 25h','Reunião amanhã às 14h por 0 minutos','Reunião amanhã às 14h por -2 horas']) assert.ok(parse(text)?.error,text);
  assert.equal(parse('Cancelar reunião amanhã às 14h'),null);
  assert.equal(parse('Não marcar reunião amanhã às 14h'),null);
});

async function fixture(t,{failSend=false}={}) {
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'wa-agenda-test-')),store=createStore(directory),sends=[];
  const messages=[],chats=[{jid,name:'📅 Agenda',isGroup:true}];
  const client={inboxChats:async()=>chats,messages:async()=>({messages,pages:1}),sendText:async(...args)=>{sends.push(args);if(failSend) throw Error('offline');return {id:'reply-1'};}};
  const service=createAgendaService({store,client,now:()=>NOW});
  t.after(async()=>{service.stop();await service.idle();assert.equal(path.dirname(directory),os.tmpdir());assert.match(path.basename(directory),/^wa-agenda-test-/);await fs.rm(directory,{recursive:true,force:true});});
  await service.read();
  return {service,store,client,sends,messages,chats,directory};
}
test('grupo Agenda cria, salva antes de responder e deduplica inclusive após reinício',async t=>{
  const f=await fixture(t);f.messages.push({id:'m1',type:'text',fromMe:true,timestamp:NOW,text:'Dentista amanhã às 14h'});
  f.client.sendText=async(...args)=>{assert.equal((await f.store.read()).agenda.events.length,1);f.sends.push(args);return {id:'reply-1'};};
  await Promise.all([f.service.tick(),f.service.tick()]);await f.service.tick();
  const state=await f.service.read();assert.equal(state.events.length,1);assert.equal(f.sends.length,1);
  assert.match(f.sends[0][1],/Agendado.*Dentista/s);assert.match(f.sends[0][1],/14:00.*15:00/s);assert.equal(f.sends[0][2].allowGroup,true);assert.equal(f.sends[0][2].quotedId,'m1');
  const restarted=createAgendaService({store:createStore(f.directory),client:f.client,now:()=>NOW+1000});await restarted.tick();restarted.stop();await restarted.idle();assert.equal(f.sends.length,1);
});
test('ignora histórico, mensagens apagadas, outros grupos e as próprias confirmações',async t=>{
  const f=await fixture(t);f.messages.push({id:'old',type:'text',timestamp:NOW-1000,text:'Dentista amanhã às 14h'},{id:'deleted',type:'text',timestamp:NOW,deleted:true,text:'Dentista amanhã às 14h'},{id:'reply',type:'text',timestamp:NOW,fromMe:true,text:'✅ Agendado: Dentista amanhã às 14h'});
  await f.service.tick();assert.equal((await f.service.read()).events.length,0);assert.equal(f.sends.length,0);
  f.chats[0].name='Família';f.messages.push({id:'other',type:'text',timestamp:NOW,text:'Dentista amanhã às 14h'});await f.service.tick();assert.equal(f.sends.length,0);
});
test('mensagens enviadas com a Central fechada são agendadas ao abrir, mesmo se o horário já passou',async t=>{
  const f=await fixture(t);
  f.messages.push({id:'off1',type:'text',fromMe:true,timestamp:NOW+60000,text:'Barbeiro hoje às 10h'},{id:'off2',type:'text',fromMe:true,timestamp:NOW+120000,text:'Treino urgente amanhã às 7h por 45 minutos'});
  const later=createAgendaService({store:f.store,client:f.client,now:()=>NOW+2*86400000});
  await later.tick();later.stop();await later.idle();
  const {events}=await f.service.read();assert.equal(events.length,2);assert.equal(f.sends.length,2);
  const treino=events.find(event=>event.title==='Treino');assert.equal(treino.durationMinutes,45);assert.equal(treino.priority,'urgent');
  assert.match(f.sends[1][1],/Prioridade urgente/);
});
test('prioridade do texto e do formulário',async t=>{
  const now=NOW;
  assert.equal(parseAgendaMessage('Pagar boleto prioridade alta amanhã às 10h',{now}).priority,'high');
  assert.equal(parseAgendaMessage('Pagar boleto prioridade alta amanhã às 10h',{now}).title,'Pagar boleto');
  assert.equal(parseAgendaMessage('Revisão prioridade: baixa amanhã às 11h por 30 min',{now}).priority,'low');
  assert.equal(parseAgendaMessage('Dentista amanhã às 14h',{now}).priority,'medium');
  const f=await fixture(t);
  assert.equal((await f.service.create({title:'Prova',start:'2026-12-02T09:00',priority:'urgent',requestId:'manual-prio-1'})).priority,'urgent');
  await assert.rejects(f.service.create({title:'Prova',start:'2026-12-02T09:00',priority:'altissima',requestId:'manual-prio-2'}),{status:422});
});
test('erro de envio não perde evento nem repete confirmação incerta',async t=>{
  const f=await fixture(t,{failSend:true});f.messages.push({id:'m1',type:'text',timestamp:NOW,text:'Reunião amanhã às 14h por 2 horas'});await f.service.tick();await f.service.tick();
  assert.equal((await f.service.read()).events[0].confirmation,'uncertain');assert.equal(f.sends.length,1);
});
test('dados incompletos recebem orientação sem criar evento',async t=>{
  const f=await fixture(t);f.messages.push({id:'m1',type:'text',timestamp:NOW,text:'Dentista amanhã'});await f.service.tick();
  assert.equal((await f.service.read()).events.length,0);assert.match(f.sends[0][1],/horário/i);
});
test('rotinas persistem separadas e eventos manuais validam, deduplicam e cancelam',async t=>{
  const f=await fixture(t);await f.service.saveRoutine({kind:'weekday',text:'08:00 — Academia'});await f.service.saveRoutine({kind:'weekend',text:'09:00 — Caminhada'});
  assert.deepEqual((await f.service.read()).routines,{weekday:'08:00 — Academia',weekend:'09:00 — Caminhada'});
  await assert.rejects(f.service.saveRoutine({kind:'other',text:'x'}),{status:422});
  const input={title:'Consulta',start:'2026-12-01T14:00',durationMinutes:60,requestId:'manual-001'},event=await f.service.create(input);
  assert.equal(event.start,'2026-12-01T17:00:00.000Z');assert.equal((await f.service.create(input)).id,event.id);
  await assert.rejects(f.service.create({...input,requestId:'manual-002',start:'2026-02-30T14:00'}),{status:422});
  await assert.rejects(f.service.create({...input,requestId:'manual-003',durationMinutes:0}),{status:422});
  await f.service.remove(event.id);assert.equal((await f.service.read()).events.length,0);assert.equal(f.sends.length,0);
});
