const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {createStore}=require('../lib/store.cjs');
const {createAssistantService}=require('../lib/assistant.cjs');
const core=require('../lib/assistant-core.cjs');

const jid='5511998765432@s.whatsapp.net';
const message=(id,text,fromMe,timestamp)=>({id,jid,text,fromMe,timestamp,type:'text',key:{id,remoteJid:jid,fromMe}});
const records=Array.from({length:10},(_,index)=>message(String(index+1),`Mensagem ${index+1}`,index%2===1,index+1));

async function fixture(t) {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'whatsapp-assistant-style-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const store=createStore(dir),calls=[],searches=[];let catalogReads=0;
  const client={messages:async()=>({messages:records,pages:1}),chats:async()=>[{jid,lastMessage:records.at(-1)}],sendText:async()=>{}};
  const ai={config:async()=>({configured:true}),complete:async options=>{calls.push(options);return 'Beleza, já vejo isso pra você.';}};
  const service=createAssistantService({store,client,ai,retrieve:async query=>{searches.push(query);return [{docName:'precos.md',text:'Produto A custa R$ 10.',relevance:1,confidence:'alta'}];},catalogText:async()=>{catalogReads++;return 'PRODUTOS\n- Produto A (R$ 10,00)';}});
  t.after(()=>service.stop());
  const call=(method,route,input)=>service.handle({method},route,null,async()=>input);
  return {calls,searches,catalogReads:()=>catalogReads,call,draft:()=>call('POST','/api/assistant/draft',{jid})};
}

test('padrão: consulta a base e o catálogo, lê 14 mensagens e usa tom profissional',async t=>{
  const f=await fixture(t),view=(await f.call('GET','/api/assistant')).body;
  assert.deepEqual([view.source,view.history,view.tone],['base',14,'formal']);
  await f.draft();
  assert.equal(f.searches.length,1);assert.equal(f.catalogReads(),1);
  assert.match(f.calls[0].system,/<contexto>[\s\S]*Produto A custa/);
  assert.doesNotMatch(f.calls[0].system,/pessoa de verdade/);
});

test('só a conversa: nenhuma busca na base nem catálogo, e a IA lê só as últimas mensagens escolhidas',async t=>{
  const f=await fixture(t);
  const saved=(await f.call('PUT','/api/assistant',{source:'conversation',history:4})).body;
  assert.deepEqual([saved.source,saved.history],['conversation',4]);
  const response=await f.draft();
  assert.equal(response.status,200);assert.deepEqual(response.body.sources,[]);
  assert.deepEqual([f.searches.length,f.catalogReads()],[0,0]);
  const system=f.calls[0].system;
  assert.match(system,/apenas com base nas mensagens desta conversa/);assert.match(system,/Nunca invente preços/);
  assert.doesNotMatch(system,/<catalogo>|<contexto>|Produto A/);
  const history=f.calls[0].messages.filter(turn=>!turn.content.startsWith('Pedido do atendente:')).map(turn=>turn.content).join('\n');
  assert.equal(history,'Mensagem 7\nMensagem 8\nMensagem 9\nMensagem 10','Lê só as 4 últimas.');
});

test('tom natural entra no prompt nos dois modos, sem tirar os limites de conteúdo',async t=>{
  const f=await fixture(t);
  await f.call('PUT','/api/assistant',{tone:'natural'});await f.draft();
  assert.match(f.calls[0].system,/pessoa de verdade[\s\S]*Prezado/);assert.match(f.calls[0].system,/<catalogo>/);
  await f.call('PUT','/api/assistant',{source:'conversation'});await f.draft();
  assert.match(f.calls[1].system,/pessoa de verdade/);assert.match(f.calls[1].system,/Nunca invente/);
  const rules=[{title:'Tom',text:'Seja breve.',enabled:true}];
  for(const suggestion of [false,true]) assert.match(core.buildSystem({rules,source:'conversation',tone:'natural',suggestion}),/Seja breve[\s\S]*$/,'As regras da empresa continuam valendo.');
});

test('sugestão destaca a última mensagem recebida como o que deve ser respondido',async t=>{
  const f=await fixture(t);await f.draft();
  const asked=f.calls[0].messages.at(-1);
  assert.equal(asked.role,'user');assert.match(asked.content,/^Pedido do atendente:/);
  // A última mensagem (10) foi enviada por mim; a última recebida é a 9.
  assert.match(asked.content,/Trecho final da conversa[\s\S]*Cliente: Mensagem 9\nEu: Mensagem 10\n/);
  assert.match(asked.content,/última mensagem recebida do cliente foi:\n«Mensagem 9»\nDepois dela eu já enviei:\n«Mensagem 10»\n[\s\S]*acompanhamento/);
  assert.match(f.calls[0].system,/responda diretamente a ela/);
  assert.doesNotMatch(f.calls[0].system,/\[\[HUMANO\]\]/,'Na sugestão quem envia é uma pessoa: a IA não devolve pedido de atendente.');
});

test('tom pessoal: escreve como o dono da conta, sem base, catálogo, regras da empresa nem trava de dados',async t=>{
  const f=await fixture(t);
  const saved=(await f.call('PUT','/api/assistant',{tone:'pessoal',style:'  Chamo todo mundo de "mano".  '})).body;
  assert.deepEqual([saved.tone,saved.style],['pessoal','Chamo todo mundo de "mano".']);
  const response=await f.draft();
  assert.equal(response.body.handoff,false);
  assert.deepEqual([f.searches.length,f.catalogReads()],[0,0]);
  const system=f.calls[0].system;
  assert.match(system,/conta pessoal, em primeira pessoa/);assert.match(system,/Jeito de escrever desta conta[\s\S]*"mano"/);
  assert.doesNotMatch(system,/<catalogo>|Regras de atendimento da empresa|assistente de atendimento/);
  assert.match(f.calls[0].messages.at(-1).content,/recebida do contato/);
});

test('jeito de escrever entra também no tom profissional',async t=>{
  const f=await fixture(t);
  await f.call('PUT','/api/assistant',{style:'Assine como Equipe de Suporte.'});await f.draft();
  assert.match(f.calls[0].system,/Tom profissional de suporte[\s\S]*Assine como Equipe de Suporte/);
});

test('valores inválidos são recusados e não mudam a configuração',async t=>{
  const f=await fixture(t);
  for(const input of [{source:'internet'},{tone:'gírias'},{history:1},{history:31},{history:'10'},{style:5},{style:'x'.repeat(1501)}]) assert.equal((await f.call('PUT','/api/assistant',input).catch(error=>({status:error.status}))).status,422,JSON.stringify(input));
  const view=(await f.call('GET','/api/assistant')).body;
  assert.deepEqual([view.source,view.history,view.tone],['base',14,'formal']);
});
