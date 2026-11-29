const {ApiError}=require('./evolution.cjs');

// Follow-up automático: quando a última mensagem da conversa é sua e o cliente fica sem responder,
// a central retoma o contato depois do intervalo escolhido, até o número de mensagens cadastradas.
// Só vale para conversas individuais cuja sua última mensagem saiu depois de ligar o recurso, nunca para
// contatos com automações pausadas, negócios concluídos ou perdidos, nem para quem tem compromisso marcado
// (esses recebem os lembretes da agenda). Os envios só acontecem nos dias e horários de atendimento.
// Cada tentativa é reservada antes do envio: se o envio falhar ou a central cair, ela não é repetida.
const individual=/^[1-9]\d{5,19}@(s\.whatsapp\.net|lid)$/;
const HOUR=3600_000,MAX_PER_TICK=5;
const defaults=()=>({
  enabled:false,enabledSince:null,delayHours:24,days:[1,2,3,4,5,6],start:'09:00',end:'19:00',timezone:'America/Sao_Paulo',
  messages:['Oi{nome}! Passando para saber se ficou alguma dúvida. Posso ajudar em algo?','Oi{nome}! Só retomando a nossa conversa: se ainda tiver interesse, é só me responder por aqui.']
});
const settingsOf=data=>({...defaults(),...data.followUp?.settings});
const stateOf=data=>{data.followUp ||= {};data.followUp.settings ||= defaults();data.followUp.contacts ||= {};data.followUp.log ||= [];return data.followUp;};
const fail=message=>{throw new ApiError(message,422);};
const minutesOf=value=>Number(value.slice(0,2))*60+Number(value.slice(3));

function localTime(at,timezone) {
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:timezone,weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(at)).map(part=>[part.type,part.value]));
  return {day:['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].indexOf(parts.weekday),minutes:Number(parts.hour)*60+Number(parts.minute)};
}
function insideHours(settings,at) {
  const local=localTime(at,settings.timezone);
  return settings.days.includes(local.day) && local.minutes>=minutesOf(settings.start) && local.minutes<minutesOf(settings.end);
}
// "{nome}" vira ", Ana" com o primeiro nome do contato, ou some quando o nome não parece um nome.
function personalize(template,name) {
  const first=String(name || '').trim().split(/\s+/)[0] || '';
  const looksLikeName=/^\p{L}[\p{L}'-]{1,30}$/u.test(first);
  return template.replace(/\{nome\}/g,looksLikeName?', '+first:'').trim();
}

function validate(input,current) {
  const allowed=['enabled','delayHours','days','start','end','messages'];
  if(!input || typeof input!=='object' || Array.isArray(input) || !Object.keys(input).length || Object.keys(input).some(key=>!allowed.includes(key))) fail('Informe configurações válidas para o follow-up.');
  const next={...current};
  if(input.enabled!==undefined) {if(typeof input.enabled!=='boolean') fail('Escolha ligar ou desligar o follow-up.');next.enabled=input.enabled;}
  if(input.delayHours!==undefined) {if(!Number.isInteger(input.delayHours) || input.delayHours<1 || input.delayHours>168) fail('O intervalo sem resposta deve ficar entre 1 e 168 horas.');next.delayHours=input.delayHours;}
  if(input.days!==undefined) {if(!Array.isArray(input.days) || !input.days.length || input.days.some(day=>!Number.isInteger(day) || day<0 || day>6)) fail('Escolha ao menos um dia para enviar.');next.days=[...new Set(input.days)].sort();}
  for(const key of ['start','end']) if(input[key]!==undefined) {if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(input[key] || '')) fail('Informe horários válidos.');next[key]=input[key];}
  if(minutesOf(next.start)>=minutesOf(next.end)) fail('O horário final precisa ser depois do inicial.');
  if(input.messages!==undefined) {
    if(!Array.isArray(input.messages)) fail('Cadastre de 1 a 3 mensagens.');
    const messages=input.messages.map(text=>{if(typeof text!=='string' || text.length>1000) fail('Cada mensagem deve ter até 1.000 caracteres.');return text.trim();}).filter(Boolean);
    if(!messages.length || messages.length>3) fail('Cadastre de 1 a 3 mensagens.');
    next.messages=messages;
  }
  return next;
}

function createFollowUpService({store,client,now=Date.now}) {
  let ticking=null;
  const log=(state,entry)=>{state.log=[{at:new Date(now()).toISOString(),...entry},...state.log].slice(0,80);};
  // Decide, só com dados já gravados, se a conversa pede a próxima tentativa agora.
  function eligible(data,settings,chat) {
    const last=chat.lastMessage,since=Date.parse(settings.enabledSince || '');
    if(!individual.test(chat.jid || '') || !last || last.fromMe!==true || !Number.isFinite(last.timestamp) || !(last.timestamp>since)) return null;
    const contact=data.contacts?.[chat.jid] || {},stage=contact.crm?.stage;
    if(contact.automationPaused===true || ['won','lost'].includes(stage) || chat.archived===true || chat.locked===true) return null;
    if((data.sales?.appointments || []).some(item=>item.jid===chat.jid && item.status==='confirmed' && Date.parse(item.end)>now())) return null;
    const entry=data.followUp?.contacts?.[chat.jid];
    // A última mensagem é o próprio follow-up (pelo identificador ou, sem ele, pelo horário do envio)?
    const ours=entry && (last.id===entry.lastSentId || (!entry.lastSentId && last.timestamp<=Date.parse(entry.lastAt)+120_000));
    const attempts=ours?entry.attempts:0;
    if(ours && entry.uncertain) return null;
    if(attempts>=settings.messages.length || now()-last.timestamp<settings.delayHours*HOUR) return null;
    return {attempts,anchor:last.id || String(last.timestamp)};
  }
  async function run() {
    const snapshot=await store.read(),settings=settingsOf(snapshot);
    if(!settings.enabled || !insideHours(settings,now())) return;
    let online;try {online=client.connection?(await client.connection()).state==='connected':true;}catch {online=false;}
    if(!online) return;
    const all=await client.chats(),chats=all.filter(chat=>eligible(snapshot,settings,chat)).sort((a,b)=>a.lastMessage.timestamp-b.lastMessage.timestamp);
    let sent=0;
    for(const chat of chats) {
      if(sent>=MAX_PER_TICK) break;
      // Reserva: a tentativa é gravada antes do envio e nunca repetida.
      const claim=await store.update(data=>{
        const current=settingsOf(data);if(!current.enabled) return null;
        const due=eligible(data,current,chat);if(!due) return null;
        const state=stateOf(data),attempt=due.attempts+1;
        state.contacts[chat.jid]={attempts:attempt,anchor:due.anchor,lastAt:new Date(now()).toISOString(),lastSentId:null,uncertain:true};
        return {attempt,text:personalize(current.messages[attempt-1],chat.name)};
      });
      if(!claim) continue;
      sent++;
      try {
        const result=await client.sendText(chat.jid,claim.text,{delay:1200});
        await store.update(data=>{const state=stateOf(data),entry=state.contacts[chat.jid];if(entry) Object.assign(entry,{lastSentId:result?.id || null,uncertain:false});log(state,{jid:chat.jid,action:'sent',detail:`Follow-up ${claim.attempt} de ${settingsOf(data).messages.length} enviado.`});});
      } catch {
        await store.update(data=>{const state=stateOf(data);log(state,{jid:chat.jid,action:'error',detail:`Follow-up ${claim.attempt} sem confirmação de envio. Confira a conversa; ele não será repetido.`});});
      }
    }
    // Limpa o acompanhamento de quem respondeu: a contagem recomeça na próxima vez que o cliente sumir.
    const tracked=(await store.read()).followUp?.contacts || {},replied=all.filter(chat=>tracked[chat.jid] && chat.lastMessage?.fromMe===false).map(chat=>chat.jid);
    if(replied.length) await store.update(data=>{const state=stateOf(data);for(const jid of replied) delete state.contacts[jid];});
  }
  async function view() {
    const data=await store.read(),settings=settingsOf(data);
    return {...settings,log:(data.followUp?.log || []).slice(0,30),active:Object.keys(data.followUp?.contacts || {}).length};
  }
  async function save(input) {
    const current=settingsOf(await store.read()),next=validate(input,current);
    await store.update(data=>{const state=stateOf(data);if(next.enabled && !current.enabled) next.enabledSince=new Date(now()).toISOString();if(!next.enabled) next.enabledSince=null;state.settings=next;});
    return view();
  }
  async function handle(req,route,url,readBody) {
    if(route!=='/api/follow-up') return undefined;
    if(req.method==='GET') return {status:200,body:await view()};
    if(req.method==='PUT') return {status:200,body:await save(await readBody(req))};
    return undefined;
  }
  function tick() {if(!ticking) ticking=run().catch(()=>{}).finally(()=>{ticking=null;});return ticking;}
  return {view,save,handle,tick,idle:()=>ticking || Promise.resolve()};
}
module.exports={createFollowUpService,personalize,insideHours};
