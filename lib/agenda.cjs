const {randomUUID}=require('node:crypto');
const {ApiError,groupJid}=require('./evolution.cjs');
const {parseAgendaMessage,parseLocalInput,TIMEZONE,normalize,PRIORITIES,PRIORITY_LABELS}=require('./agenda-parser.cjs');
const stateOf=(data,now)=>data.agenda ||= {activatedAt:now,events:[],processed:{},routines:{weekday:'',weekend:''}};
const agendaGroup=chat=>groupJid(chat.jid || '') && normalize(chat.name).replace(/[^a-z0-9]+/g,' ').trim()==='agenda';
const format=at=>new Intl.DateTimeFormat('pt-BR',{timeZone:TIMEZONE,dateStyle:'short',timeStyle:'short'}).format(new Date(at));
const clock=at=>new Intl.DateTimeFormat('pt-BR',{timeZone:TIMEZONE,hour:'2-digit',minute:'2-digit'}).format(new Date(at));

function createAgendaService({store,client,now=Date.now}) {
  let running=null,stopped=false,lastError=null;
  const activatedAt=now();
  const ready=store.update(data=>{stateOf(data,activatedAt);});
  // Observed separately so initialization errors remain reportable by read/tick without an unhandled rejection.
  ready.catch(()=>{});
  async function read() {
    await ready;const state=(await store.read()).agenda;
    return {timezone:TIMEZONE,events:state.events.filter(event=>!event.cancelledAt).sort((a,b)=>Date.parse(a.start)-Date.parse(b.start)),routines:state.routines,lastError};
  }
  async function process(chat,message) {
    if(stopped || !message.id || message.deleted || message.type!=='text' || !message.text || (message.fromMe && /^(?:✅ Agendado:|📅 Agenda:)/.test(message.text))) return;
    const key=chat.jid+'|'+message.id,snapshot=(await store.read()).agenda;
    if(!Number.isFinite(message.timestamp) || message.timestamp<snapshot.activatedAt || Object.hasOwn(snapshot.processed,key)) return;
    // Mensagens enviadas com a Central fechada são lidas quando ela abre; “já passou” vale para o momento do envio.
    const parsed=parseAgendaMessage(message.text,{now:Math.min(now(),message.timestamp),reference:message.timestamp});
    const result=await store.update(data=>{
      const state=stateOf(data,activatedAt);if(Object.hasOwn(state.processed,key)) return null;
      state.processed[key]={at:message.timestamp,status:parsed?'sending':'ignored'};
      if(!parsed) return null;
      if(parsed.error) return {text:'📅 Agenda: '+parsed.error};
      const event={...parsed,id:randomUUID(),source:'whatsapp',groupJid:chat.jid,groupName:chat.name,messageId:message.id,createdAt:new Date(now()).toISOString(),confirmation:'sending'};
      state.events.push(event);
      return {id:event.id,text:`✅ Agendado: ${event.title}\n${format(event.start)} até ${clock(event.end)} · ${event.durationMinutes} min · Prioridade ${PRIORITY_LABELS[event.priority].toLowerCase()}\nHorário de Brasília.`};
    });
    if(!result) return;
    let status='sent';
    try {await client.sendText(chat.jid,result.text,{allowGroup:true,quotedId:message.id});}catch {status='uncertain';}
    await store.update(data=>{const state=data.agenda;state.processed[key].status=status;const event=state.events.find(item=>item.id===result.id);if(event) event.confirmation=status;});
  }
  async function cycle() {
    await ready;if(stopped) return;
    const chats=(await client.inboxChats()).filter(agendaGroup),state=(await store.read()).agenda;
    let failed=false;
    for(const chat of chats) {
      if(stopped) break;
      try {
        const messages=[];
        // Read back to activation or a previously processed page; no old history becomes appointments.
        for(let page=1;page<=100;page++) {
          const result=await client.messages(chat.jid,page),rows=result.messages || [];messages.push(...rows);
          if(!rows.length || page>=result.pages || rows.some(message=>message.timestamp<state.activatedAt) || rows.every(message=>Object.hasOwn(state.processed,chat.jid+'|'+message.id))) break;
        }
        for(const message of messages.sort((a,b)=>a.timestamp-b.timestamp)) await process(chat,message);
      } catch(error) {failed=true;console.error('Agenda: falha ao ler o grupo',error?.message || error);lastError='Não foi possível atualizar o grupo Agenda. A Central tentará novamente.';}
    }
    // Um ciclo bem-sucedido limpa o aviso, mesmo sem grupo Agenda (antes a falha do início ficava presa na tela).
    if(!failed) lastError=null;
  }
  let creatingGroup=null;
  async function createGroup() {
    const existing=(await client.inboxChats()).find(agendaGroup);
    if(existing) return {jid:existing.jid,name:existing.name,created:false};
    const group=await client.createGroup('Agenda',[]);
    try {await client.sendText(group.jid,'📅 Agenda: envie aqui seus compromissos com data e horário, por exemplo “Dentista amanhã às 14h” ou “Reunião sexta às 10h por 30 minutos urgente”. Eu marco e respondo. Duração padrão: 1 hora.',{allowGroup:true});}catch {}
    tick();
    return {jid:group.jid,name:group.name,created:true};
  }
  return {
    read,
    async create(input) {
      await ready;const title=typeof input.title==='string'?input.title.trim():'';
      const start=parseLocalInput(input.start),durationMinutes=input.durationMinutes ?? 60,priority=input.priority ?? 'medium';
      if(!PRIORITIES.includes(priority)) throw new ApiError('Escolha a prioridade: baixa, média, alta ou urgente.',422);
      if(!title || title.length>200 || !Number.isFinite(start) || start<=now() || !Number.isInteger(durationMinutes) || durationMinutes<1 || durationMinutes>1440 || typeof input.requestId!=='string' || !/^[a-zA-Z0-9_-]{8,100}$/.test(input.requestId)) throw new ApiError('Informe um título, data futura e duração entre 1 e 1440 minutos.',422);
      return store.update(data=>{
        const state=stateOf(data,activatedAt),previous=state.events.find(event=>event.requestId===input.requestId);
        if(previous) {if(previous.title!==title || previous.start!==new Date(start).toISOString() || previous.durationMinutes!==durationMinutes || (previous.priority || 'medium')!==priority) throw new ApiError('Identificador reutilizado com outro compromisso.',409);return previous;}
        const event={id:randomUUID(),requestId:input.requestId,title,start:new Date(start).toISOString(),end:new Date(start+durationMinutes*60000).toISOString(),durationMinutes,priority,source:'manual',createdAt:new Date(now()).toISOString()};state.events.push(event);return event;
      });
    },
    async remove(id) {await ready;return store.update(data=>{const event=data.agenda.events.find(item=>item.id===id);if(!event) throw new ApiError('Compromisso não encontrado.',404);event.cancelledAt=new Date(now()).toISOString();return {ok:true};});},
    async saveRoutine(input) {
      await ready;if(!['weekday','weekend'].includes(input.kind) || typeof input.text!=='string' || input.text.length>10000) throw new ApiError('Escolha o tipo de dia e escreva uma rotina de até 10.000 caracteres.',422);
      return store.update(data=>{data.agenda.routines[input.kind]=input.text.trim();return data.agenda.routines;});
    },
    async createGroup() {await ready;if(!creatingGroup) creatingGroup=createGroup().finally(()=>{creatingGroup=null;});return creatingGroup;},
    tick,
    stop() {stopped=true;},
    async idle() {await ready.catch(()=>{});if(running) await running;}
  };
  function tick() {if(stopped) return Promise.resolve();if(!running) running=cycle().catch(error=>{console.error('Agenda: falha ao consultar',error?.message || error);lastError='Não foi possível consultar a agenda. A Central tentará novamente.';}).finally(()=>{running=null;});return running;}
}
module.exports={createAgendaService,agendaGroup};
