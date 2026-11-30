const TIMEZONE='America/Sao_Paulo';
const normalize=text=>String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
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
const PRIORITIES=['low','medium','high','urgent'];
const PRIORITY_LABELS={low:'Baixa',medium:'Média',high:'Alta',urgent:'Urgente'};
const PRIORITY_WORDS={baixa:'low',baixo:'low',media:'medium',medio:'medium',normal:'medium',alta:'high',alto:'high',urgente:'urgent'};
const months='janeiro fevereiro marco abril maio junho julho agosto setembro outubro novembro dezembro'.split(' ');
const weekdays=['domingo','segunda','terca','quarta','quinta','sexta','sabado'];
function parseAgendaMessage(text,{now=Date.now(),reference=now}={}) {
  const source=String(text || '').trim(),clean=normalize(source);
  if(!source || /\b(cancelar|cancele|cancela|desmarcar|desmarque|remarcar|remarque|nao|talvez)\b/.test(clean)) return null;
  const today=parts(reference),spans=[];
  const keep=match=>{spans.push([match.index,match.index+match[0].length]);return match;};
  // Prioridade: “prioridade alta”, “prioridade: baixa”, “urgente” ou “[urgente]”. Sem indicação, fica média.
  let priority='medium';
  const priorityMatch=clean.match(/[[(]?\bprioridade\s*:?\s*(baixa|baixo|media|medio|normal|alta|alto|urgente)\b[\])]?/) || clean.match(/[[(]?\burgente\b[\])]?/);
  if(priorityMatch) {keep(priorityMatch);priority=PRIORITY_WORDS[priorityMatch[1] || 'urgente'];}
  let year=today.year,month=today.month,day=today.day,dateMatch;
  if((dateMatch=clean.match(/\b(\d{4})-(\d{2})-(\d{2})\b/))) {keep(dateMatch);[year,month,day]=dateMatch.slice(1).map(Number);}
  else if((dateMatch=clean.match(/\b(?:dia\s+)?(\d{1,2})[\/-](\d{1,2})(?:[\/-](\d{2,4}))?\b/))) {
    keep(dateMatch);day=Number(dateMatch[1]);month=Number(dateMatch[2]);if(dateMatch[3]) {year=Number(dateMatch[3]);if(year<100) year+=2000;}
    else if(month<today.month || (month===today.month && day<today.day)) year++;
  } else if((dateMatch=clean.match(new RegExp('\\b(?:dia\\s+)?(\\d{1,2}) de ('+months.join('|')+')(?: de (\\d{4}))?\\b')))) {
    keep(dateMatch);day=Number(dateMatch[1]);month=months.indexOf(dateMatch[2])+1;year=dateMatch[3]?Number(dateMatch[3]):year+(month<today.month || (month===today.month && day<today.day)?1:0);
  } else if((dateMatch=clean.match(/\bdia\s+(\d{1,2})\b/))) {
    keep(dateMatch);day=Number(dateMatch[1]);if(day<today.day) {month++;if(month>12) {month=1;year++;}}
  } else if((dateMatch=clean.match(/\b(depois de amanha|amanha|hoje|domingo|segunda(?:-feira)?|terca(?:-feira)?|quarta(?:-feira)?|quinta(?:-feira)?|sexta(?:-feira)?|sabado)\b/))) {
    keep(dateMatch);const name=dateMatch[1],base=new Date(Date.UTC(year,month-1,day));
    const offset=name==='hoje'?0:name==='amanha'?1:name==='depois de amanha'?2:(weekdays.indexOf(name.replace('-feira',''))-base.getUTCDay()+7)%7;
    base.setUTCDate(base.getUTCDate()+offset);year=base.getUTCFullYear();month=base.getUTCMonth()+1;day=base.getUTCDate();
  }
  // A hora precisa ser identificada por “às”, “das”, dois pontos ou h; um número solto não vira horário.
  const time=clean.match(/\b(?:as|das)\s+(\d{1,2})(?:(?::|h)(\d{2})?)?(?:\s*horas)?\b/) || clean.match(/\b(\d{1,2})(?::(\d{2})|h(\d{2})?)\b/);
  if(!dateMatch && !time) return null;
  if(!dateMatch) return {error:'Informe a data do compromisso, por exemplo: Dentista amanhã às 14h.'};
  if(!time) return {error:'Informe o horário do compromisso, por exemplo: Dentista amanhã às 14h.'};
  if(/^[h:\d]/.test(clean.slice(time.index+time[0].length))) return {error:'Horário inválido. Use, por exemplo, às 14:30.'};
  keep(time);const hour=Number(time[1]),minute=Number(time[2] || time[3] || 0),start=localInstant(year,month,day,hour,minute);
  if(!Number.isFinite(start)) return {error:'Data ou horário inválido. Use, por exemplo, 02/12/2026 às 14:30.'};
  if(start<=now) return {error:'Esse horário já passou. Envie uma data e um horário no futuro.'};
  let durationMinutes=60;
  const remaining=clean.slice(time.index+time[0].length);
  const range=remaining.match(/^\s*(?:as|ate(?: as)?)\s+(\d{1,2})(?:(?::|h)(\d{2})?)?(?:\s*horas)?\b/);
  if(range) {
    if(/^[h:\d]/.test(remaining.slice(range[0].length))) return {error:'Horário de término inválido. Use, por exemplo, das 14h às 16:30.'};
    const endHour=Number(range[1]),endMinute=Number(range[2] || 0);
    durationMinutes=endHour*60+endMinute-hour*60-minute;
    if(endHour>23 || endMinute>59 || durationMinutes<=0) return {error:'Informe um horário de término válido, depois do início.'};
    spans.push([time.index+time[0].length,time.index+time[0].length+range[0].length]);
  }
  const masked=()=>{let value=clean;for(const [from,to] of [...spans].sort((a,b)=>b[0]-a[0])) value=value.slice(0,from)+' '.repeat(to-from)+value.slice(to);return value;};
  const durationText=masked();
  if(/\b(?:as|das)\s+\d/.test(durationText) || /\bou\b/.test(remaining) || /^\s*e\s+\d{1,2}(?:h|:)/.test(remaining)) return {error:'Informe apenas uma data e um horário de início por mensagem.'};
  const duration=durationText.match(/(?:\b(?:por|durante|com duracao de|duracao(?: de)?)\s+)?(?:-?\d+(?:[.,]\d+)?\s*(?:horas?|h)(?:\s*(?:e\s*)?(?:\d+\s*(?:minutos?|min)?|meia))?|-?\d+\s*(?:minutos?|min)\b|(?:uma?|duas?|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze)\s+horas?(?:\s+e meia)?|meia hora)/);
  if(duration) {
    let value=duration[0].replace(/^(?:por|durante|com duracao de|duracao(?: de)?)\s+/,'');
    const words={um:1,uma:1,dois:2,duas:2,tres:3,quatro:4,cinco:5,seis:6,sete:7,oito:8,nove:9,dez:10,onze:11,doze:12};
    value=value.replace(/^(um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze)\b/,word=>words[word]);
    if(value==='meia hora') durationMinutes=30;
    else if(/^-?\d+\s*(?:minutos?|min)\b/.test(value)) durationMinutes=parseInt(value,10);
    else {const hours=value.match(/^(-?\d+(?:[.,]\d+)?)\s*(?:horas?|h)(.*)$/);const tail=hours?.[2] || '',minutes=/meia/.test(tail)?30:Number(tail.match(/\d+/)?.[0] || 0);durationMinutes=hours && minutes<60?Number(hours[1].replace(',','.'))*60+minutes:NaN;}
    if(range && durationMinutes!==Number(range[1])*60+Number(range[2] || 0)-hour*60-minute) return {error:'A duração informada não corresponde ao horário de término. Envie apenas uma das opções.'};
    spans.push([duration.index,duration.index+duration[0].length]);
  } else if(/\b(por|durante|duracao)\b/.test(durationText)) return {error:'Não entendi a duração. Informe, por exemplo, por 45 minutos ou por 2 horas.'};
  if(!Number.isInteger(durationMinutes) || durationMinutes<1 || durationMinutes>1440) return {error:'Use uma duração entre 1 minuto e 24 horas.'};
  let title=source;for(const [from,to] of spans.sort((a,b)=>b[0]-a[0])) title=title.slice(0,from)+' '+title.slice(to);
  title=title.replace(/^[\s,.:;-]*(?:(?:agende|agendar|marque|marcar|marca)\s+)?(?:uma?\s+)?/i,'').replace(/\s+/g,' ').replace(/^[\s,.:;-]+|[\s,.:;-]+$/g,'').replace(/\s+(?:no dia|dia|para|na|no)$/i,'').trim();
  return {title:(title || 'Compromisso').slice(0,200),start:new Date(start).toISOString(),end:new Date(start+durationMinutes*60000).toISOString(),durationMinutes,priority};
}
module.exports={PRIORITIES,PRIORITY_LABELS,parseAgendaMessage,parseLocalInput,TIMEZONE,normalize};
