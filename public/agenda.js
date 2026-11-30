(() => {
  'use strict';
  const C=globalThis.WhatsAppCentral;if(!C) return;
  const {$,el,api}=C,TIMEZONE='America/Sao_Paulo',DAY=86400000;
  const PRIORITY={low:'Baixa',medium:'Média',high:'Alta',urgent:'Urgente'},RANK={low:0,medium:1,high:2,urgent:3};
  let events=[],routines={weekday:'',weekend:''},loaded=false,loading=null,visible=false,request=null,timer=null,routineRevision=0;
  const drafts=new Map();let kind=new Intl.DateTimeFormat('en-US',{timeZone:TIMEZONE,weekday:'short'}).format(new Date()).match(/Sat|Sun/)?'weekend':'weekday';
  const dateKey=value=>new Intl.DateTimeFormat('en-CA',{timeZone:TIMEZONE,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));
  const keyLabel=key=>{const [y,m,d]=key.split('-').map(Number);return new Intl.DateTimeFormat('pt-BR',{timeZone:'UTC',weekday:'long',day:'numeric',month:'long'}).format(new Date(Date.UTC(y,m-1,d)));};
  const clock=value=>new Intl.DateTimeFormat('pt-BR',{timeZone:TIMEZONE,hour:'2-digit',minute:'2-digit'}).format(new Date(value));
  const addDays=(key,days)=>{const [y,m,d]=key.split('-').map(Number);return new Date(Date.UTC(y,m-1,d+days)).toISOString().slice(0,10);};
  const priorityOf=event=>PRIORITY[event.priority]?event.priority:'medium';
  const status=(id,text='',error=false)=>{const target=$(id);target.textContent=text;target.classList.toggle('agenda-error',error);};
  let selectedDay=dateKey(Date.now()),month=selectedDay.slice(0,7);

  function card(event) {
    const priority=priorityOf(event),item=el('article','agenda-event priority-'+priority),head=el('div','agenda-event-head');
    const time=el('time','',clock(event.start)+' – '+clock(event.end));time.dateTime=event.start;
    if(dateKey(event.start)!==dateKey(event.end)) time.textContent+=' ('+new Intl.DateTimeFormat('pt-BR',{timeZone:TIMEZONE,day:'2-digit',month:'2-digit'}).format(new Date(event.end))+')';
    const badge=el('span','agenda-priority '+priority,PRIORITY[priority]);
    const remove=el('button','text-button','Cancelar');remove.type='button';remove.setAttribute('aria-label','Cancelar '+event.title);
    remove.addEventListener('click',async()=>{if(!confirm('Cancelar “'+event.title+'”?')) return;remove.disabled=true;try {await api('/agenda/events/'+encodeURIComponent(event.id),'DELETE');await refresh();}catch(error) {status('agenda-status',error.message,true);}finally {remove.disabled=false;}});
    const left=el('div','agenda-event-when');left.append(time,badge);head.append(left,remove);
    item.append(head,el('h3','',event.title),el('p','',event.durationMinutes+' min · '+(event.source==='whatsapp'?'Grupo '+event.groupName:'Adicionado na Central')));
    if(['sending','uncertain'].includes(event.confirmation)) item.append(el('p','agenda-warning','Compromisso salvo. A confirmação no WhatsApp ficou sem confirmação de envio; confira o grupo.'));
    return item;
  }
  function empty(title,text) {const box=el('div','agenda-empty');box.append(el('strong','',title),el('span','',text));return box;}
  // Próximos 3 dias: de agora até o fim de depois de amanhã (horário de Brasília).
  function renderUpcoming() {
    const today=dateKey(Date.now()),last=addDays(today,2),list=events.filter(event=>Date.parse(event.end)>Date.now() && dateKey(event.start)<=last);
    $('agenda-upcoming-count').textContent=String(list.length);$('nav-agenda-count').textContent=String(list.length);
    const fragment=document.createDocumentFragment();let previous='';
    for(const event of list) {
      const key=dateKey(event.start);
      if(key!==previous) {fragment.append(el('h3','agenda-day',key===today?'Hoje · '+keyLabel(key):key===addDays(today,1)?'Amanhã · '+keyLabel(key):keyLabel(key)));previous=key;}
      fragment.append(card(event));
    }
    if(!list.length) fragment.append(empty('Nada nos próximos 3 dias','Envie uma data e um horário no grupo Agenda ou adicione um compromisso ao lado.'));
    $('agenda-upcoming').replaceChildren(fragment);
  }
  function renderCalendar() {
    const [year,monthNumber]=month.split('-').map(Number),first=new Date(Date.UTC(year,monthNumber-1,1)),today=dateKey(Date.now());
    const monthName=new Intl.DateTimeFormat('pt-BR',{timeZone:'UTC',month:'long',year:'numeric'}).format(first);
    $('agenda-month-title').textContent=monthName.charAt(0).toUpperCase()+monthName.slice(1);
    const byDay=new Map();for(const event of events) {const key=dateKey(event.start);if(!byDay.has(key)) byDay.set(key,[]);byDay.get(key).push(event);}
    const start=addDays(month+'-01',-first.getUTCDay()),fragment=document.createDocumentFragment();
    for(let i=0;i<42;i++) {
      const key=addDays(start,i),dayEvents=byDay.get(key) || [],button=el('button','agenda-cell');button.type='button';button.dataset.day=key;
      button.classList.toggle('other-month',key.slice(0,7)!==month);button.classList.toggle('today',key===today);button.classList.toggle('selected',key===selectedDay);button.classList.toggle('past',key<today);
      button.setAttribute('aria-pressed',String(key===selectedDay));
      button.setAttribute('aria-label',keyLabel(key)+(dayEvents.length?', '+dayEvents.length+(dayEvents.length===1?' compromisso':' compromissos'):', sem compromissos'));
      const dots=el('span','agenda-dots');
      for(const event of [...dayEvents].sort((a,b)=>RANK[priorityOf(b)]-RANK[priorityOf(a)]).slice(0,4)) dots.append(el('span','priority-dot '+priorityOf(event)));
      if(dayEvents.length>4) dots.append(el('span','agenda-more','+'+(dayEvents.length-4)));
      button.append(el('span','agenda-number',String(Number(key.slice(8)))),dots);
      button.addEventListener('click',()=>{selectedDay=key;if(key.slice(0,7)!==month) month=key.slice(0,7);renderCalendar();});
      fragment.append(button);
    }
    $('agenda-calendar').replaceChildren(fragment);
    const list=byDay.get(selectedDay) || [];
    $('agenda-day-title').textContent=(selectedDay===today?'Hoje · ':'')+keyLabel(selectedDay);$('agenda-day-count').textContent=String(list.length);
    const dayFragment=document.createDocumentFragment();for(const event of list) dayFragment.append(card(event));
    if(!list.length) dayFragment.append(empty('Dia livre','Nenhum compromisso neste dia.'));
    $('agenda-day-events').replaceChildren(dayFragment);
  }
  function render() {renderUpcoming();renderCalendar();}
  function renderRoutine() {$('agenda-routine-kind').value=kind;$('agenda-routine-text').value=drafts.has(kind)?drafts.get(kind):routines[kind];}
  function groups() {
    const matches=C.chats().filter(chat=>chat.isGroup && String(chat.name || '').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim()==='agenda');
    $('agenda-create-group').hidden=matches.length>0 || C.connection()?.state!=='connected';
    $('agenda-group-status').textContent=matches.length?`${matches.length===1?'Grupo Agenda encontrado.':matches.length+' grupos Agenda encontrados.'} Mensagens enviadas pelo celular com a Central fechada são agendadas quando ela abrir.`:'Crie um grupo chamado Agenda no WhatsApp. Mensagens enviadas pelo celular com a Central fechada são agendadas quando ela abrir.';
  }
  let settingsSaving=false;
  function renderSettings(settings,aiAvailable) {
    if(settingsSaving || !settings) return;
    $('agenda-mode').value=settings.ai?'ai':'robot';
    $('agenda-mode').querySelector('option[value="ai"]').disabled=!aiAvailable && !settings.ai;
    $('agenda-mode-help').textContent=settings.ai?'A IA lê frases livres e vários compromissos por mensagem. Se ela falhar, o robô assume.':aiAvailable?'O robô entende data, hora, duração, prioridade, cancelar e remarcar.':'O robô entende data, hora, duração, prioridade, cancelar e remarcar. Para usar a IA, configure o Assistente de IA.';
    $('agenda-summary-enabled').checked=settings.summary.enabled;$('agenda-summary-hour').value=String(settings.summary.hour);$('agenda-summary-hour').disabled=!settings.summary.enabled;
  }
  async function saveSettings(input,message) {
    settingsSaving=true;for(const id of ['agenda-mode','agenda-summary-enabled','agenda-summary-hour']) $(id).disabled=true;
    try {const settings=await api('/agenda/settings','PUT',input);settingsSaving=false;renderSettings(settings,true);status('agenda-settings-status',message);}
    catch(error) {status('agenda-settings-status',error.message,true);}
    finally {settingsSaving=false;$('agenda-mode').disabled=false;$('agenda-summary-enabled').disabled=false;await refresh();}
  }
  $('agenda-mode').addEventListener('change',()=>{const ai=$('agenda-mode').value==='ai';saveSettings({ai},ai?'IA da agenda ligada.':'Robô de regras ligado.');});
  $('agenda-summary-enabled').addEventListener('change',()=>{const enabled=$('agenda-summary-enabled').checked;saveSettings({summary:{enabled}},enabled?'Resumo da véspera ligado.':'Resumo da véspera desligado.');});
  $('agenda-summary-hour').addEventListener('change',()=>{const hour=Number($('agenda-summary-hour').value);saveSettings({summary:{hour}},'Resumo às '+hour+'h da véspera.');});
  function refresh() {
    if(loading) return loading;
    const revision=routineRevision;
    loading=api('/agenda').then(result=>{events=result.events;if(revision===routineRevision) routines=result.routines;loaded=true;render();renderRoutine();groups();renderSettings(result.settings,result.aiAvailable);status('agenda-status',result.lastError || result.lastAiError || '',!!(result.lastError || result.lastAiError));}).catch(error=>status('agenda-status',error.message,true)).finally(()=>{loading=null;});return loading;
  }
  function poll() {clearTimeout(timer);timer=setTimeout(async()=>{await refresh();poll();},visible?5000:60000);}
  $('nav-agenda').addEventListener('click',()=>C.showView('page-agenda','nav-agenda'));
  C.hooks.view.push(view=>{visible=view==='page-agenda';if(visible) {selectedDay=dateKey(Date.now());month=selectedDay.slice(0,7);if(loaded) render();refresh();}poll();});
  C.hooks.sync.push(()=>{if(visible) groups();});
  $('agenda-refresh').addEventListener('click',refresh);
  $('agenda-create-group').addEventListener('click',async()=>{
    const button=$('agenda-create-group');if(button.disabled) return;button.disabled=true;status('agenda-status','Criando o grupo Agenda no WhatsApp…');
    try {
      const group=await api('/agenda/group','POST');
      status('agenda-status',group.created?'Grupo Agenda criado no seu WhatsApp. Envie seus compromissos por lá.':'O grupo Agenda já existe no seu WhatsApp.');
      button.hidden=true;$('agenda-group-status').textContent='Grupo Agenda encontrado. Mensagens enviadas pelo celular com a Central fechada são agendadas quando ela abrir.';
      C.sync?.(true);
    } catch(error) {status('agenda-status',error.message,true);}finally {button.disabled=false;}
  });
  $('agenda-prev-month').addEventListener('click',()=>{month=addDays(month+'-01',-1).slice(0,7);renderCalendar();});
  $('agenda-next-month').addEventListener('click',()=>{month=addDays(month+'-28',7).slice(0,7);renderCalendar();});
  $('agenda-today').addEventListener('click',()=>{selectedDay=dateKey(Date.now());month=selectedDay.slice(0,7);renderCalendar();});
  $('agenda-routine-kind').addEventListener('change',()=>{kind=$('agenda-routine-kind').value;renderRoutine();status('agenda-routine-status');});
  $('agenda-routine-text').addEventListener('input',()=>{drafts.set(kind,$('agenda-routine-text').value);status('agenda-routine-status','Alterações ainda não salvas.');});
  $('agenda-routine-form').addEventListener('submit',async event=>{
    event.preventDefault();if(!loaded) {status('agenda-routine-status','Aguarde a agenda carregar.',true);return;}
    const selected=kind,text=$('agenda-routine-text').value,button=$('agenda-routine-save');if(button.disabled) return;button.disabled=true;routineRevision++;
    try {routines=await api('/agenda/routine','PUT',{kind:selected,text});routineRevision++;if(drafts.get(selected)===text) drafts.delete(selected);renderRoutine();status('agenda-routine-status','Rotina de '+(selected==='weekday'?'dia de semana':'fim de semana')+' salva.');}
    catch(error) {status('agenda-routine-status',error.message,true);}finally {button.disabled=false;}
  });
  const fields=['agenda-event-title','agenda-event-start','agenda-event-duration','agenda-event-priority'];
  $('agenda-event-form').addEventListener('input',()=>{request=null;status('agenda-event-status');});
  $('agenda-event-form').addEventListener('submit',async event=>{
    event.preventDefault();const button=$('agenda-event-save');if(button.disabled) return;
    const input={title:$('agenda-event-title').value,start:$('agenda-event-start').value,durationMinutes:Number($('agenda-event-duration').value),priority:$('agenda-event-priority').value};
    request ||= crypto.randomUUID();button.disabled=true;for(const id of fields) $(id).disabled=true;
    try {
      const created=await api('/agenda/events','POST',{...input,requestId:request});request=null;$('agenda-event-form').reset();status('agenda-event-status','Compromisso adicionado.');
      selectedDay=dateKey(created.start);month=selectedDay.slice(0,7);await refresh();
    } catch(error) {status('agenda-event-status',error.message,true);}finally {button.disabled=false;for(const id of fields) $(id).disabled=false;}
  });
  window.addEventListener('pagehide',()=>{visible=false;clearTimeout(timer);});
  renderRoutine();refresh();poll();
})();
