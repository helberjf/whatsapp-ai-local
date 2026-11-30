const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {createStore}=require('../lib/store.cjs');
const {parseAgendaMessage}=require('../lib/agenda-parser.cjs');
const {createAgendaService}=require('../lib/agenda.cjs');
// Segunda-feira, 30/11/2026, 12:00 em Brasília.
const NOW=Date.parse('2026-11-30T15:00:00Z'),jid='120363000001@g.us';
const local=iso=>new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}).format(new Date(iso));

test('robô entende as formas comuns de escrever um compromisso',()=>{
  const cases=[
    ['almoço sexta-feira ao meio-dia','04/12, 12:00',60,'Almoço'],
    ['Reunião segunda que vem às 10h','07/12, 10:00',60,'Reunião'],
    ['reunião próxima segunda 10h','07/12, 10:00',60,'Reunião'],
    ['Call amanhã às 8 da manhã','01/12, 08:00',60,'Call'],
    ['Jantar amanhã às 8 da noite','01/12, 20:00',60,'Jantar'],
    ['cabeleireiro quinta às 4 da tarde','03/12, 16:00',60,'Cabeleireiro'],
    ['Ligar para cliente daqui a 2 horas','30/11, 14:00',60,'Ligar para cliente'],
    ['Reunião em 30 minutos','30/11, 12:30',60,'Reunião'],
    ['Reunião terça 10 horas','01/12, 10:00',60,'Reunião'],
    ['Reunião 14h','30/11, 14:00',60,'Reunião'],
    ['Reunião seg 10h','07/12, 10:00',60,'Reunião'],
    ['Reunião qua 14h','02/12, 14:00',60,'Reunião'],
    ['Consulta dia 1º às 8h','01/12, 08:00',60,'Consulta'],
    ['Jogo hoje à noite 21h','30/11, 21:00',60,'Jogo'],
    ['Reunião amanhã às 14h, sala 3','01/12, 14:00',60,'Reunião, sala 3'],
    ['Marcar dentista amanhã 14h','01/12, 14:00',60,'Dentista'],
    ['Curso sábado das 9h às 12h','05/12, 09:00',180,'Curso'],
    ['reunião amanhã 15h durante 45 min','01/12, 15:00',45,'Reunião'],
    ['Futebol domingo 7h por 2 horas','06/12, 07:00',120,'Futebol']
  ];
  for(const [text,start,minutes,title] of cases) {
    const event=parseAgendaMessage(text,{now:NOW});
    assert.ok(event && !event.error,text+' → '+JSON.stringify(event));
    assert.equal(local(event.start),start,text);assert.equal(event.durationMinutes,minutes,text);assert.equal(event.title,title,text);
  }
  // Data sem ano: este ano; já passada, ano que vem; passada há poucos dias, avisa que já passou.
  assert.equal(local(parseAgendaMessage('Médico 05/12 às 9h',{now:NOW}).start),'05/12, 09:00');
  assert.equal(parseAgendaMessage('Médico 10/01 às 9h',{now:NOW}).start.slice(0,4),'2027');
  assert.equal(parseAgendaMessage('Viagem 20 de março às 6h',{now:NOW}).start.slice(0,4),'2027');
  assert.match(parseAgendaMessage('Médico 29/11 às 9h',{now:NOW}).error,/já passou/);
  assert.match(parseAgendaMessage('Dentista amanhã às 14h e academia às 18h',{now:NOW}).error,/um compromisso por mensagem/);
  assert.match(parseAgendaMessage('Treino amanhã de manhã',{now:NOW}).error,/horário exato/);
  assert.equal(parseAgendaMessage('Remarcar dentista para sexta 10h',{now:NOW}),null);
});

async function fixture(t,{ai=null,now=()=>NOW}={}) {
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'wa-agenda-robot-')),store=createStore(directory),sends=[],messages=[];
  const client={inboxChats:async()=>[{jid,name:'Agenda',isGroup:true}],messages:async()=>({messages,pages:1}),sendText:async(...args)=>{sends.push(args);return {id:'r'+sends.length};}};
  const service=createAgendaService({store,client,ai,now});
  t.after(async()=>{service.stop();await service.idle();await fs.rm(directory,{recursive:true,force:true});});
  await service.read();
  let id=0;const say=async text=>{messages.push({id:'m'+(++id),type:'text',fromMe:true,timestamp:NOW+id,text});await service.tick();return sends.at(-1)?.[1];};
  return {service,sends,say,store};
}
test('cancelar e remarcar pelo grupo, com pedido de detalhe quando há vários',async t=>{
  const f=await fixture(t);
  assert.match(await f.say('Dentista amanhã às 14h'),/✅ Agendado: Dentista/);
  assert.match(await f.say('Dentista sexta às 10h'),/✅ Agendado: Dentista/);
  assert.match(await f.say('Academia amanhã às 14h30'),/⚠️ Choca com: Dentista/);
  assert.match(await f.say('Cancelar dentista'),/encontrei 2 compromissos/);
  assert.match(await f.say('Cancelar dentista sexta'),/❌ Cancelado: Dentista/);
  assert.match(await f.say('Remarcar dentista para quinta 16h'),/🔁 Remarcado: Dentista/);
  assert.match(await f.say('adiar academia para 19h'),/🔁 Remarcado: Academia[\s\S]*19:00/);
  assert.match(await f.say('Cancelar natação amanhã'),/não encontrei/);
  const {events}=await f.service.read();
  assert.deepEqual(events.map(event=>[event.title,local(event.start)]),[['Academia','01/12, 19:00'],['Dentista','03/12, 16:00']]);
  const before=f.sends.length;await f.service.tick();assert.equal(f.sends.length,before,'as respostas da Central não são lidas de novo');
});
test('mensagens em partes se juntam e os formatos do dia a dia funcionam',async t=>{
  const f=await fixture(t);
  assert.match(await f.say('hoje'),/Informe o horário/);
  assert.match(await f.say('18h'),/O que será marcado/);
  assert.match(await f.say('prospecção'),/✅ Agendado: Prospecção[\s\S]*30\/11\/2026, 18:00/);
  assert.match(await f.say('Dentista amanhã'),/Informe o horário/);
  assert.match(await f.say('14h'),/✅ Agendado: Dentista[\s\S]*01\/12\/2026, 14:00/);
  for(const [text,at] of [['entregar documentos amanha 9 h','09:00'],['amanha 10 e meia banco','10:30'],['dentista amanhã 16:30hs','16:30'],['academia amanha 7 da manha','07:00'],['ir na erasmo braga amanha as 08:30h','08:30']]) assert.match(await f.say(text),new RegExp('✅ Agendado[\\s\\S]*01/12/2026, '+at),text);
  assert.equal((await f.service.read()).events.length,7);
});
test('IA ligada cria vários compromissos e o robô assume quando ela falha',async t=>{
  let fail=false,lastSystem='';
  const ai={config:async()=>({configured:true}),complete:async({system})=>{lastSystem=system;if(fail) throw new Error('timeout');return JSON.stringify({acao:'criar',compromissos:[{titulo:'Dentista',data:'2026-12-01',hora:'14:00',duracaoMinutos:60,prioridade:'alta'},{titulo:'Academia',data:'2026-12-01',hora:'18:00',duracaoMinutos:90,prioridade:'media'}]});}};
  const f=await fixture(t,{ai});
  await assert.rejects(createAgendaService({store:f.store,client:{},ai:{config:async()=>({configured:false})},now:()=>NOW}).saveSettings({ai:true}),{status:409});
  assert.equal((await f.service.saveSettings({ai:true})).ai,true);
  const reply=await f.say('dentista amanhã às 14h e academia às 18h por 1h30');
  assert.match(reply,/✅ Agendados 2 compromissos/);assert.match(lastSystem,/segunda-feira, 30\/11\/2026/);
  const {events}=await f.service.read();assert.deepEqual(events.map(event=>[event.title,event.durationMinutes,event.priority]),[['Dentista',60,'high'],['Academia',90,'medium']]);
  fail=true;assert.match(await f.say('Reunião sexta às 10h'),/✅ Agendado: Reunião/);
  assert.match((await f.service.read()).lastAiError,/robô de regras assumiu/);
});
test('resumo da véspera sai uma vez, na hora escolhida, com rotina e compromissos de amanhã',async t=>{
  let clock=Date.parse('2026-11-30T23:30:00Z');// 20:30 em Brasília
  const f=await fixture(t,{now:()=>clock});
  await f.service.saveRoutine({kind:'weekday',text:'07:00 — Academia\n09:00 — Trabalho'});
  await f.service.create({title:'Dentista',start:'2026-12-01T14:00',priority:'urgent',requestId:'summary-01'});
  await f.service.create({title:'Outro dia',start:'2026-12-03T14:00',requestId:'summary-02'});
  await assert.rejects(f.service.saveSettings({summary:{hour:19}}),{status:422});
  await f.service.tick();assert.equal(f.sends.length,0,'padrão: 21h');
  clock=Date.parse('2026-12-01T00:05:00Z');// 21:05
  await f.service.tick();await f.service.tick();
  assert.equal(f.sends.length,1);const text=f.sends[0][1];
  assert.match(text,/Agenda de amanhã — terça-feira, 01\/12/);assert.match(text,/14:00–15:00 Dentista \(urgente\)/);assert.doesNotMatch(text,/Outro dia/);assert.match(text,/07:00 — Academia/);
  await f.service.saveSettings({summary:{enabled:false}});clock=Date.parse('2026-12-02T00:30:00Z');await f.service.tick();assert.equal(f.sends.length,1);
});
