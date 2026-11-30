// Robô de regras da agenda: entende mensagens em português (data, hora, duração, prioridade) sem IA.
const TIMEZONE='America/Sao_Paulo';
// Mantém o mesmo comprimento do texto em NFC, para que as posições encontradas valham também no texto original.
const normalize=text=>String(text || '').normalize('NFC').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[ºª°]/g,' ');
const parts=at=>Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:TIMEZONE,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(at)).map(part=>[part.type,Number(part.value)]));
function localInstant(year,month,day,hour,minute) {
  if(![year,month,day,hour,minute].every(Number.isInteger) || year<2000 || year>2200 || month<1 || month>12 || day<1 || hour<0 || hour>23 || minute<0 || minute>59) return NaN;
  const wanted=Date.UTC(year,month-1,day,hour,minute),date=new Date(wanted);
  if(date.getUTCMonth()!==month-1 || date.getUTCDate()!==day) return NaN;
  let guess=wanted;
  for(let i=0;i<3;i++) {const p=parts(guess);guess-=Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute)-wanted;}
  const seen=parts(guess);return seen.year===year && seen.month===month && seen.day===day && seen.hour===hour && seen.minute===minute?guess:NaN;
}
function parseLocalInput(value) {
  const match=typeof value==='string' && value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  return match?localInstant(...match.slice(1).map(Number)):NaN;
}
const shiftDate=({year,month,day},days)=>{const date=new Date(Date.UTC(year,month-1,day+days));return {year:date.getUTCFullYear(),month:date.getUTCMonth()+1,day:date.getUTCDate()};};
const dateKeyOf=({year,month,day})=>`${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
const PRIORITIES=['low','medium','high','urgent'];
const PRIORITY_LABELS={low:'Baixa',medium:'Média',high:'Alta',urgent:'Urgente'};
const PRIORITY_WORDS={baixa:'low',baixo:'low',media:'medium',medio:'medium',normal:'medium',alta:'high',alto:'high',urgente:'urgent'};
const months='janeiro fevereiro marco abril maio junho julho agosto setembro outubro novembro dezembro'.split(' ');
const weekdays=['domingo','segunda','terca','quarta','quinta','sexta','sabado'];
const shortDays=['dom','seg','ter','qua','qui','sex','sab'];
const NUMBER_WORDS={um:1,uma:1,dois:2,duas:2,tres:3,quatro:4,cinco:5,seis:6,sete:7,oito:8,nove:9,dez:10,onze:11,doze:12};
const CANCEL_RE=/^\s*(?:por favor,?\s+)?(?:cancelar|cancela|cancele|desmarcar|desmarca|desmarque|apagar|apaga|apague|excluir|exclui|exclua|remover|remove|remova)\b\s*(.*)$/;
const RESCHEDULE_RE=/^\s*(?:por favor,?\s+)?(?:remarcar|remarca|remarque|mudar|muda|mude|mover|move|mova|adiar|adia|adie|transferir|transfere|transfira)\s+(.+?)\s+(?:para|pra|p\/)\s+(.+)$/;
const COMMAND_START=/^\s*(?:por favor,?\s+)?(?:cancelar|cancela|cancele|desmarcar|desmarca|desmarque|apagar|apaga|apague|excluir|exclui|exclua|remover|remove|remova|remarcar|remarca|remarque)\b/;

// Lê data, hora, duração, prioridade e intervalo de um texto já normalizado. Não decide se o horário é válido.
function extract(clean,reference) {
  const today=parts(reference),spans=[],out={spans,priority:'medium',date:null,time:null,period:null,endTime:null,durationMinutes:null,relativeMinutes:null,error:null};
  const inSpan=(from,to)=>spans.some(([a,b])=>from<b && to>a);
  const keep=match=>{spans.push([match.index,match.index+match[0].length]);return match;};
  const masked=()=>{let value=clean;for(const [from,to] of [...spans].sort((a,b)=>b[0]-a[0])) value=value.slice(0,from)+' '.repeat(to-from)+value.slice(to);return value;};
  out.masked=masked;
  // Prioridade: “prioridade alta”, “prioridade: baixa”, “urgente” ou “[urgente]”. Sem indicação, fica média.
  const priority=clean.match(/[[(]?\bprioridade\s*:?\s*(baixa|baixo|media|medio|normal|alta|alto|urgente)\b[\])]?/) || clean.match(/[[(]?\burgente\b[\])]?/);
  if(priority) {keep(priority);out.priority=PRIORITY_WORDS[priority[1] || 'urgente'];}
  // Tempo relativo: “daqui a 2 horas”, “em 30 minutos”, “daqui a meia hora”.
  const relative=clean.match(/\b(?:daqui a|daqui|dentro de|em)\s+(\d{1,3}|uma?|meia)\s*(minutos?|min|horas?|h)\b/);
  if(relative) {keep(relative);const amount=relative[1]==='meia'?.5:/^uma?$/.test(relative[1])?1:Number(relative[1]);out.relativeMinutes=Math.round(/^h/.test(relative[2])?amount*60:amount);}
  // Data.
  const todayDate={year:today.year,month:today.month,day:today.day},todayWeekday=new Date(Date.UTC(today.year,today.month-1,today.day)).getUTCDay();
  // Sem ano: este ano; se a data já passou, o ano que vem. Data que passou há até 7 dias fica neste ano
  // (provável engano), e a resposta avisa que já passou em vez de marcar para daqui a um ano.
  const rollYear=(day,month)=>{const passedDays=(Date.UTC(today.year,today.month-1,today.day)-Date.UTC(today.year,month-1,day))/86400000;return today.year+(passedDays>7?1:0);};
  const weekday=(index,match,next)=>{keep(match);let offset=(index-todayWeekday+7)%7;if(offset===0 && next) offset=7;out.date={...shiftDate(todayDate,offset),weekday:true,sameDay:offset===0};};
  let m;
  if((m=clean.match(/\b(\d{4})-(\d{2})-(\d{2})\b/))) {keep(m);out.date={year:+m[1],month:+m[2],day:+m[3]};}
  else if((m=clean.match(/\b(?:dia\s+)?(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/))) {
    keep(m);const day=+m[1],month=+m[2];let year=m[3]?+m[3]:rollYear(day,month);if(year<100) year+=2000;out.date={year,month,day};
  } else if((m=clean.match(new RegExp('\\b(?:dia\\s+)?(\\d{1,2})\\s+de\\s+('+months.join('|')+')(?:\\s+de\\s+(\\d{4}))?\\b')))) {
    keep(m);const day=+m[1],month=months.indexOf(m[2])+1;out.date={year:m[3]?+m[3]:rollYear(day,month),month,day};
  } else if((m=clean.match(/\bdia\s+(\d{1,2})\b/))) {
    keep(m);const day=+m[1];let {year,month}=todayDate;if(day<today.day) {month++;if(month>12) {month=1;year++;}}out.date={year,month,day};
  } else if((m=clean.match(/\b(depois de amanha|amanha|hoje)\b/))) {
    keep(m);out.date=shiftDate(todayDate,m[1]==='hoje'?0:m[1]==='amanha'?1:2);out.date.relativeDay=m[1];
  } else if((m=clean.match(/\b(?:(proxim[oa]|nest[ea]|ness[ea]|est[ea]|ess[ea])\s+)?(domingo|segunda|terca|quarta|quinta|sexta|sabado)(?:[- ]feira)?(\s+(?:que vem|da semana que vem|da proxima semana))?\b/))) {
    weekday(weekdays.indexOf(m[2]),m,Boolean(m[3] || /^proxim/.test(m[1] || '')));
  } else if((m=clean.match(/\b(?:(proxim[oa])\s+)?([2-6])\s*a?\s*-?\s*feira(\s+que vem)?\b/))) {
    weekday(+m[2]-1,m,Boolean(m[1] || m[3]));
  } else if((m=clean.match(/\b(seg|ter|qua|qui|sex|sab|dom)\.?(?=\s+(?:as\s+|das\s+)?\d)/))) {
    weekday(shortDays.indexOf(m[1]),m,false);
  }
  // Hora: “às 14h”, “14:30”, “14h30”, “10 horas”, “meio-dia”. Um número solto não vira horário.
  const noon=clean.match(/\b(?:ao\s+|as\s+)?(meio[- ]dia|meia[- ]noite)(\s+e\s+meia)?\b/);
  const candidates=[];
  if(noon && !inSpan(noon.index,noon.index+noon[0].length)) candidates.push({match:noon,hour:noon[1].startsWith('meio')?12:0,minute:noon[2]?30:0,rank:0});
  for(const match of clean.matchAll(/\b(?:a partir das|as|das)\s+(\d{1,2})(?:(?::|h)(\d{2})?h?|\s*horas?)?(\s+e\s+meia)?(?![\w:])/g)) candidates.push({match,hour:+match[1],minute:match[3]?30:+(match[2] || 0),rank:1});
  const durationBefore=index=>/(?:\bpor|\bdurante|\bde|\bem|\bdaqui a|\bduracao(?: de)?|\bcom duracao de)\s*$/.test(clean.slice(0,index));
  // “14:30”, “14h30”, “9 h”, “10hs”, “10hrs”, “10 e meia”, “7 da manhã”.
  for(const match of clean.matchAll(/\b(\d{1,2})(?::(\d{2})(?:\s?h(?:rs?|s)?)?|\s?h(?:rs?|s)?(\d{2})?|\s+e\s+(meia)|(?=\s+(?:da|de)\s+(?:manha|tarde|noite|madrugada)\b))(?![\w:])/g)) if(!durationBefore(match.index)) candidates.push({match,hour:+match[1],minute:match[4]?30:+(match[2] || match[3] || 0),rank:2});
  for(const match of clean.matchAll(/\b(\d{1,2})\s*horas?\b/g)) if(!durationBefore(match.index)) candidates.push({match,hour:+match[1],minute:0,rank:3});
  const free=candidates.filter(item=>!inSpan(item.match.index,item.match.index+item.match[0].length)).sort((a,b)=>a.rank-b.rank || a.match.index-b.match.index);
  const chosen=free[0];
  if(chosen) {
    const end=chosen.match.index+chosen.match[0].length;
    if(/^[h:\d]/.test(clean.slice(end))) {out.error='Horário inválido. Use, por exemplo, às 14:30.';return out;}
    keep(chosen.match);out.time={hour:chosen.hour,minute:chosen.minute};
    // Intervalo: “das 14h às 16h”, “14h-16h”, “das 9 até 12”.
    const range=clean.slice(end).match(/^\s*(?:(?:as|ate(?:\s+as)?|a)\s+|-\s*)(\d{1,2})(?:(?::|h)(\d{2})?h?|\s*horas?)?(?![\w:])/);
    if(range) {spans.push([end,end+range[0].length]);out.endTime={hour:+range[1],minute:+(range[2] || 0)};}
    else if(/^\s*(?:(?:as|ate(?:\s+as)?)\s+|-\s*)\d/.test(clean.slice(end))) {out.error='Horário de término inválido. Use, por exemplo, das 14h às 16:30.';return out;}
  }
  // Período do dia: “às 4 da tarde”, “8 da noite”, “hoje à noite”.
  const period=clean.match(/\b(?:da|de|a|pela|na)\s+(manha|tarde|noite|madrugada)\b/);
  if(period && !inSpan(period.index,period.index+period[0].length)) {
    keep(period);out.period=period[1];
    const pm=['tarde','noite'].includes(period[1]);
    if(out.time && pm && out.time.hour>=1 && out.time.hour<12) out.time.hour+=12;
    if(out.endTime && pm && out.endTime.hour>=1 && out.endTime.hour<12) out.endTime.hour+=12;
  }
  if(out.time && (out.time.hour>23 || out.time.minute>59)) {out.error='Horário inválido. Use, por exemplo, às 14:30.';return out;}
  if(out.endTime && (out.endTime.hour>23 || out.endTime.minute>59)) {out.error='Horário de término inválido. Use, por exemplo, das 14h às 16:30.';return out;}
  // Outro horário além do escolhido significa mais de um compromisso na mesma mensagem.
  if(out.time && free.some(item=>item!==chosen && item.rank<=2 && !inSpan(item.match.index,item.match.index+item.match[0].length))) out.multiple=true;
  // Duração: “por 2 horas”, “durante 45 min”, “1h30”, “meia hora”.
  const durationText=masked();
  if(/\b(?:por|durante|duracao(?: de)?)\s+(?:-|\S+\s+dias?\b)/.test(durationText)) {out.error='Use uma duração entre 1 minuto e 24 horas, por exemplo: por 2 horas.';return out;}
  const duration=durationText.match(/(?:\b(?:por|durante|com duracao de|duracao(?: de)?)\s+)?(?:\d+(?:[.,]\d+)?\s*(?:horas?|h)(?:\s*(?:e\s*)?(?:\d+\s*(?:minutos?|min)?|meia))?|\d+\s*(?:minutos?|min)\b|(?:uma?|duas?|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze)\s+horas?(?:\s+e meia)?|meia hora)/);
  if(duration) {
    let value=duration[0].replace(/^(?:por|durante|com duracao de|duracao(?: de)?)\s+/,'').replace(/^(um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze)\b/,word=>NUMBER_WORDS[word]);
    let minutes;
    if(value==='meia hora') minutes=30;
    else if(/^\d+\s*(?:minutos?|min)\b/.test(value)) minutes=parseInt(value,10);
    else {const hours=value.match(/^(\d+(?:[.,]\d+)?)\s*(?:horas?|h)(.*)$/),tail=hours?.[2] || '',extra=/meia/.test(tail)?30:Number(tail.match(/\d+/)?.[0] || 0);minutes=hours && extra<60?Math.round(Number(hours[1].replace(',','.'))*60+extra):NaN;}
    spans.push([duration.index,duration.index+duration[0].length]);out.durationMinutes=minutes;
  } else if(/\b(por|durante|duracao)\s+\d/.test(durationText)) {out.error='Não entendi a duração. Informe, por exemplo, por 45 minutos ou por 2 horas.';return out;}
  return out;
}
// Converte o que foi lido em um instante. fallback: hora usada quando só a data foi informada (ao remarcar).
function resolveStart(x,{reference,fallback=null}) {
  if(x.relativeMinutes!==null && !x.date && !x.time) return Math.ceil(reference/60000)*60000+x.relativeMinutes*60000;
  const time=x.time || fallback;if(!time) return NaN;
  const today=parts(reference);let date=x.date || {year:today.year,month:today.month,day:today.day};
  let start=localInstant(date.year,date.month,date.day,time.hour,time.minute);
  // Sem data: hoje, ou amanhã se o horário de hoje já passou. Dia da semana de hoje que já passou: semana que vem.
  if(Number.isFinite(start) && start<=reference && (!x.date || (x.date.weekday && x.date.sameDay))) {date=shiftDate(date,x.date?7:1);start=localInstant(date.year,date.month,date.day,time.hour,time.minute);}
  return start;
}
function durationOf(x,start) {
  let minutes=x.durationMinutes ?? 60;
  if(x.endTime) {
    const p=parts(start),range=x.endTime.hour*60+x.endTime.minute-(p.hour*60+p.minute);
    if(range<=0) return {error:'Informe um horário de término válido, depois do início.'};
    if(x.durationMinutes!=null && x.durationMinutes!==range) return {error:'A duração informada não corresponde ao horário de término. Envie apenas uma das opções.'};
    minutes=range;
  }
  if(!Number.isInteger(minutes) || minutes<1 || minutes>1440) return {error:'Use uma duração entre 1 minuto e 24 horas.'};
  return {minutes};
}
function cleanTitle(source,spans) {
  let title=source;for(const [from,to] of [...spans].sort((a,b)=>b[0]-a[0])) title=title.slice(0,from)+' '+title.slice(to);
  title=title.replace(/(^|\s)[ºª°](?=\s|$)/g,' ').replace(/\s+/g,' ').replace(/\s+([,.;:!?])/g,'$1').trim();
  title=title.replace(/^(?:por favor,?\s+)?(?:(?:agende|agendar|agenda|marque|marcar|marca|anote|anotar|me lembre de|me lembra de|lembrete(?: de)?)\s*[:,-]?\s+)/i,'');
  const edge=/^(?:(?:no dia|no|na|em|para|pra|dia|de|da|do|e|às|as|à|a|o)\s+|[,.;:\-–]+\s*)+|(?:\s+(?:no dia|no|na|em|para|pra|dia|de|da|do|e|às|as|à|a|o)|\s*[,.;:\-–]+)+\s*$/gi;
  for(let i=0;i<3;i++) title=title.replace(edge,'').trim();
  title=title.replace(/^(?:uma?|o|a)\s+(?=\S)/i,'').trim();
  return title?title.charAt(0).toLocaleUpperCase('pt-BR')+title.slice(1):'';
}
function parseAgendaMessage(text,{now=Date.now(),reference=now}={}) {
  const source=String(text || '').normalize('NFC').trim(),clean=normalize(source);
  if(!source || source.length>500 || COMMAND_START.test(clean) || RESCHEDULE_RE.test(clean) || /\b(nao|talvez)\b/.test(clean)) return null;
  const x=extract(clean,reference);
  if(x.error) return {error:x.error};
  if(!x.date && !x.time && x.relativeMinutes===null) return null;
  if(x.multiple) return {error:'Envie um compromisso por mensagem (ou ligue a IA da agenda na Central para mandar vários de uma vez).'};
  if(!x.time && x.relativeMinutes===null) return {error:x.period?`Informe o horário exato, por exemplo: Treino amanhã às 7h.`:'Informe o horário do compromisso, por exemplo: Dentista amanhã às 14h.',incomplete:true};
  const start=resolveStart(x,{reference});
  if(!Number.isFinite(start)) return {error:'Data ou horário inválido. Use, por exemplo, 02/12/2026 às 14:30.'};
  if(start<=now) return {error:'Esse horário já passou. Envie uma data e um horário no futuro.'};
  const duration=durationOf(x,start);if(duration.error) return {error:duration.error};
  const title=cleanTitle(source,x.spans);
  return {title:(title || 'Compromisso').slice(0,200),start:new Date(start).toISOString(),end:new Date(start+duration.minutes*60000).toISOString(),durationMinutes:duration.minutes,priority:x.priority,...(title?{}:{untitled:true})};
}
// Alvo de cancelar/remarcar: palavras do título e, se houver, dia e hora.
const STOP_WORDS=new Set('o a os as de da do das dos com na no em para pra meu minha meus minhas compromisso compromissos evento agendamento e um uma que ja hoje'.split(' '));
function parseTarget(clean,reference) {
  const x=extract(clean,reference),words=x.masked().split(/[^a-z0-9]+/).filter(word=>word.length>1 && !STOP_WORDS.has(word));
  return {words,dateKey:x.date?dateKeyOf(x.date):null,time:x.time};
}
function parseAgendaCommand(text,{now=Date.now(),reference=now}={}) {
  const clean=normalize(String(text || '').normalize('NFC').trim());
  if(!clean || clean.length>500) return null;
  const reschedule=clean.match(RESCHEDULE_RE);
  if(reschedule) {
    const x=extract(reschedule[2],reference);
    if(x.error) return {action:'reschedule',error:x.error};
    if(!x.date && !x.time && x.relativeMinutes===null) return {action:'reschedule',error:'Diga a nova data ou horário, por exemplo: Remarcar dentista para sexta às 10h.'};
    return {action:'reschedule',target:parseTarget(reschedule[1],reference),when:x};
  }
  const cancel=clean.match(CANCEL_RE);
  if(cancel) {
    const target=parseTarget(cancel[1],reference);
    if(!target.words.length && !target.dateKey) return {action:'cancel',error:'Diga qual compromisso cancelar, por exemplo: Cancelar dentista amanhã.'};
    return {action:'cancel',target};
  }
  return null;
}
module.exports={PRIORITIES,PRIORITY_LABELS,parseAgendaMessage,parseAgendaCommand,resolveStart,durationOf,localInstant,parseLocalInput,dateKeyOf,parts,TIMEZONE,normalize};
