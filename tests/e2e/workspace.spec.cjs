const {test:base,expect}=require('@playwright/test');
const path=require('node:path');
const {createDemo,wave}=require('../../scripts/demo.cjs');
const test=base.extend({demo:async({},use)=>{const demo=await createDemo({port:0});try {await use(demo);}finally {await demo.close();}}});
const screenshotDir=path.join(__dirname,'..','..','docs','screenshots');
const capturePath=name=>process.env.WHATSAPP_CAPTURE_DOCS==='1'?path.join(screenshotDir,name):test.info().outputPath(name);
test('listas locais criam, persistem, filtram e excluem sem apagar conversas',async({page})=>{
  await page.getByRole('button',{name:'Listas',exact:true}).click();
  await page.getByRole('button',{name:'Criar lista',exact:true}).click();
  await page.getByRole('textbox',{name:'Nome da lista',exact:true}).fill('Clientes especiais');
  await page.getByRole('checkbox',{name:'Alex Morgan',exact:true}).check();
  await page.getByRole('button',{name:'Salvar lista'}).click();
  await page.getByRole('button',{name:'Clientes especiais',exact:true}).click();
  await expect(page.locator('#chat-list .chat-item')).toHaveCount(1);
  await page.reload();
  await page.getByRole('button',{name:'Listas',exact:true}).click();
  await expect(page.getByRole('button',{name:'Clientes especiais',exact:true})).toBeVisible();
  page.once('dialog',dialog=>dialog.accept());
  await page.getByRole('button',{name:'Excluir lista',exact:true}).click();
  await expect(page.getByRole('button',{name:'Clientes especiais',exact:true})).toHaveCount(0);
});
async function openChat(page) {await page.locator('.chat-item').filter({hasText:'Alex Morgan'}).click();await expect(page.locator('#conversation-content')).toBeVisible();}

test('audio menu prioritizes transcription and the queue card updates without resetting settings',async({page})=>{
  await openChat(page);
  const audio=page.locator('.message').filter({has:page.locator('.audio-transcription')}).first();
  await audio.locator('.message-menu-toggle').click();
  const request=page.waitForRequest(req=>req.url().endsWith('/api/transcriptions') && req.method()==='POST');
  await audio.getByRole('button',{name:'Priorizar transcrição',exact:true}).click();
  expect((await request).postDataJSON().priority).toBe(true);
  await expect(audio.locator('.transcription-text')).toContainText('Transcrição');
  await page.locator('#transcription-settings').click();
  await expect(page.locator('#transcription-queue-card')).toBeVisible();
  await expect(page.locator('#transcription-queue-summary')).toContainText('concluída');
  await page.locator('#transcription-model').selectOption('tiny');
  await expect.poll(()=>page.locator('#transcription-queue-card').getAttribute('data-refresh'),{timeout:10000}).not.toBe('1');
  await expect(page.locator('#transcription-model')).toHaveValue('tiny');
});

test('transcription queue card shows activity and clears loading when work ends',async({page})=>{
  let pending=true;
  await page.route('**/api/transcriptions/queue',route=>route.fulfill({json:{running:pending?1:0,queued:pending?2:0,completed:pending?3:6,failed:0,drafts:0,current:pending?[{jid:'5511000000000@s.whatsapp.net'}]:[],waiting:pending?[{jid:'5511000000001@s.whatsapp.net',prioritized:true}]:[]}}));
  await page.locator('#transcription-settings').click();
  const card=page.locator('#transcription-queue-card');
  await expect(card).toContainText('1 em andamento · 2 aguardando');await expect(card.locator('progress')).toBeVisible();await expect(card).toContainText('Prioridade');
  await page.setViewportSize({width:390,height:844});await card.scrollIntoViewIfNeeded();await insideViewport(card);
  await page.screenshot({path:test.info().outputPath('transcription-queue.png')});
  pending=false;await expect(card).toContainText('6 concluídas');await expect(card.locator('progress')).toBeHidden();
  await expect(card.locator('li')).toHaveCount(0);
});

test('priority waits for job details even while another transcription load is pending',async({page})=>{
  let release,loads=0;const gate=new Promise(resolve=>release=resolve);
  const job={id:'pending-ai',jid:'5511000000000@s.whatsapp.net',messageId:'demo-audio',provider:'ai',status:'queued',createdAt:1,updatedAt:1};
  await page.route('**/api/transcriptions?*',async route=>{if(++loads===1) await gate;await route.fulfill({json:[job]});});
  await page.route('**/api/transcriptions',route=>route.fulfill({status:202,json:job}));
  try {
    await openChat(page);
    const audio=page.locator('.message').filter({has:page.locator('.audio-transcription')}).first();
    await audio.locator('.message-menu-toggle').click();
    const request=page.waitForRequest(req=>req.url().endsWith('/api/transcriptions') && req.method()==='POST');
    await audio.getByRole('button',{name:'Priorizar transcrição',exact:true}).click();
    expect((await request).postDataJSON().provider).toBe('ai');
  } finally {release();}
});
test('mostra um tique no envio e dois após entrega e leitura confirmadas',async({page})=>{
  let deliveryStatus='sent';
  await page.route('**/api/messages?**',route=>route.fulfill({json:{page:1,pages:1,messages:[{id:'receipt',fromMe:true,type:'text',text:'Teste de entrega',timestamp:Date.now(),deliveryStatus}]}}));
  await openChat(page);
  const receipt=page.locator('[data-id="receipt"] .message-receipt');
  await expect(receipt).toHaveAttribute('aria-label','Enviada');
  await expect(receipt.locator('path')).toHaveCount(1);
  deliveryStatus='delivered';await page.locator('#refresh-top').click();
  await expect(receipt).toHaveAttribute('aria-label','Entregue');
  await expect(receipt.locator('path')).toHaveCount(2);
  deliveryStatus='read';await page.locator('#refresh-top').click();
  await expect(receipt).toHaveAttribute('aria-label','Visualizada');
  await expect(receipt).toHaveClass(/receipt-read/);
});
async function insideViewport(locator) {await locator.scrollIntoViewIfNeeded();const box=await locator.boundingBox();expect(box).not.toBeNull();const viewport=locator.page().viewportSize();expect(box.x).toBeGreaterThanOrEqual(-1);expect(box.y).toBeGreaterThanOrEqual(-1);expect(box.x+box.width).toBeLessThanOrEqual(viewport.width+1);expect(box.y+box.height).toBeLessThanOrEqual(viewport.height+1);}

test('filtra grupos e listas personalizadas e envia texto no grupo aberto',async({page})=>{
  const group={jid:'123@g.us',name:'Grupo da família',isGroup:true,status:'open',labels:[],unread:2};
  const contact={jid:'5511998765432@s.whatsapp.net',aliasJids:['123456789@lid'],name:'Contato individual',status:'open',labels:[],unread:0};
  let listsAvailable=true;
  await page.route(/\/api\/(?:chats|chat-lists|messages|send)(?:\?|$)/,route=>{
    const url=new URL(route.request().url());
    if(url.pathname==='/api/chats') return route.fulfill({json:[group,contact]});
    if(url.pathname==='/api/chat-lists') return route.fulfill({json:{
      whatsappListsAvailable:listsAvailable,
      lists:listsAvailable?[{id:'1',name:'Família',jids:[group.jid,...contact.aliasJids]}]:[]
    }});
    if(url.pathname==='/api/messages') {
      if(url.searchParams.get('jid')!==group.jid) return route.continue();
      return route.fulfill({json:{messages:[{id:'hi',type:'text',text:'Almoço de domingo',fromMe:false}],page:1,pages:1}});
    }
    const {jid,text}=route.request().postDataJSON();
    expect(jid).toBe(group.jid);
    return route.fulfill({json:{id:'out-group',jid,text,fromMe:true,type:'text',timestamp:Date.now(),deliveryStatus:'sent'}});
  });
  await page.locator('#refresh-top').click();
  const filter=page.getByRole('combobox',{name:'Filtrar por lista'});
  const rows=page.locator('#chat-list .chat-item');
  await expect(rows).toHaveText([/Grupo da família/,/Contato individual/]);
  await expect(page.locator('#filter-unread-count')).toHaveText('1');
  await filter.selectOption({label:'Família'});
  await expect(rows).toHaveText([/Grupo da família/,/Contato individual/]);
  await page.getByRole('button',{name:'Grupos',exact:true}).click();
  await expect(rows).toHaveText([/Grupo da família/]);
  await page.locator('#chat-list .chat-item').filter({hasText:'Grupo da família'}).click();
  await expect(page.locator('#messages')).toContainText('Almoço de domingo');
  await expect(page.locator('#composer')).toBeVisible();
  await expect(page.locator('#attachment-toggle')).toBeHidden();
  await expect(page.locator('#record-audio')).toBeHidden();
  await page.locator('#message-text').fill('Confirmado para domingo');
  await page.locator('#send').click();
  await expect(page.locator('#messages .message.mine')).toContainText('Confirmado para domingo');
  await page.locator('#filter-all').click();
  await expect(rows).toHaveText([/Grupo da família/,/Contato individual/]);
  await page.getByRole('button',{name:'Listas',exact:true}).click();
  const lists=page.getByRole('dialog',{name:'Listas'});
  await expect(lists.getByRole('button',{name:'Família'})).toBeVisible();
  await lists.getByRole('button',{name:'Fechar listas'}).click();
  listsAvailable=false;
  await Promise.all([page.waitForResponse('**/api/chat-lists'),page.locator('#refresh-top').click()]);
  await page.getByRole('button',{name:'Listas',exact:true}).click();
  await expect(lists.getByText('Não foi possível atualizar as listas do WhatsApp.')).toBeVisible();
  await lists.getByRole('button',{name:'Família'}).click();
  await expect(rows).toHaveText([/Grupo da família/,/Contato individual/]);
});

test('Tudo mostra grupos e contatos, com as conversas fixadas no topo',async({page})=>{
  const group={jid:'123@g.us',name:'Grupo da família',isGroup:true,status:'open',labels:[],unread:2};
  const person={jid:'5511998765432@s.whatsapp.net',name:'Ana Souza',status:'open',labels:[],unread:0,pinned:true,pinnedAt:'2026-11-24T10:00:00Z'};
  const recent={...person,jid:'5511998765433@s.whatsapp.net',name:'Contato recente',pinned:false};
  await page.route('**/api/chats?**',route=>route.fulfill({json:[recent,group,person]}));
  await page.route('**/api/group-presentation',route=>route.fulfill({json:{version:2,pinned:[group.jid],normal:[],archived:[]}}));
  await page.locator('#refresh-top').click();
  const names=page.locator('#chat-list .chat-title strong');
  await expect(names).toHaveText(['Ana Souza','Grupo da família','Contato recente']);
  await expect(page.locator('#chat-list .chat-flag.pin')).toHaveCount(2);
  const groups=page.getByRole('button',{name:'Grupos',exact:true});
  await groups.click();
  await expect(names).toHaveText(['Grupo da família']);
  await expect(groups).toHaveAttribute('aria-pressed','true');
  await page.getByRole('button',{name:'Tudo',exact:true}).click();
  await expect(names).toHaveCount(3);
  await page.locator('#search').fill('família');await expect(page.locator('.chat-item')).toContainText('Grupo da família');
});

test('conversas trancadas no WhatsApp ficam fora da caixa de entrada, busca, arquivos e listas',async({page})=>{
  const active={jid:'222@g.us',name:'Grupo ativo',isGroup:true,status:'open',labels:[],unread:0};
  const locked={...active,jid:'333@g.us',name:'Grupo trancado',locked:true};
  const archived={...locked,jid:'444@g.us',name:'Trancado e arquivado',archived:true};
  const person={jid:'5511998765432@s.whatsapp.net',name:'Pessoa trancada',status:'open',labels:[],locked:true,unread:3};
  await page.route('**/api/chats?**',route=>route.fulfill({json:[active,locked,archived,person]}));
  await page.route('**/api/chat-lists',route=>route.fulfill({json:{lists:[{id:'1',name:'Trabalho',jids:[active.jid,locked.jid,person.jid]}]}}));
  await page.locator('#refresh-top').click();
  const rows=page.locator('#chat-list .chat-item');
  await expect(rows).toHaveText([/Grupo ativo/]);
  await expect(page.locator('#filter-unread-count')).toHaveText('0');
  await page.locator('#search').fill('trancad');
  await expect(rows).toHaveCount(0);
  await page.locator('#search').fill('');
  await page.locator('#groups-row').click();
  await expect(rows).toHaveText([/Grupo ativo/]);
  await page.locator('#filter-all').click();
  await page.locator('#chat-list-filter').selectOption({label:'Trabalho'});
  await expect(rows).toHaveText([/Grupo ativo/]);
  await page.locator('#archived-row').click();
  await expect(rows).toHaveCount(0);
  await page.locator('#archive-groups-tab').click();
  await expect(rows).toHaveCount(0);
});

test('pasta de conversas trancadas reúne pessoas e grupos e permite voltar à lista anterior',async({page})=>{
  const active={jid:'222@g.us',name:'Grupo ativo',isGroup:true,status:'open',labels:[],unread:0};
  const locked={...active,jid:'333@g.us',name:'Grupo trancado',locked:true};
  const archived={...locked,jid:'444@g.us',name:'Trancado e arquivado',archived:true};
  const person={jid:'5511998765432@s.whatsapp.net',name:'Pessoa trancada',status:'open',labels:[],locked:true,unread:3};
  let items=[active,locked,archived,person];
  await page.route('**/api/chats?**',route=>route.fulfill({json:items}));
  await page.route('**/api/chat-lists',route=>route.fulfill({json:{lists:[{id:'1',name:'Trabalho',jids:[active.jid,locked.jid]}]}}));
  await page.route('**/api/messages?**',route=>route.fulfill({json:{messages:[],page:1,pages:1}}));
  await page.locator('#refresh-top').click();
  const folder=page.locator('#locked-row'),rows=page.locator('#chat-list .chat-item');
  await expect(folder).toHaveText('Conversas trancadas');
  await page.locator('#chat-list-filter').selectOption({label:'Trabalho'});
  await folder.click();
  await expect(folder).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('#inbox-title')).toHaveText('Conversas trancadas');
  await expect(rows).toHaveText([/Grupo trancado/,/Trancado e arquivado/,/Pessoa trancada/]);
  await expect(page.locator('#archived-row')).toBeHidden();
  await page.locator('#search').fill('Pessoa');
  await expect(rows).toHaveText([/Pessoa trancada/]);
  await rows.first().click();
  await expect(page.locator('#contact-name')).toHaveText('Pessoa trancada');
  await page.locator('#search').fill('');
  await page.setViewportSize({width:390,height:844});
  await page.locator('#back-to-chats').click();
  await folder.scrollIntoViewIfNeeded();
  await insideViewport(folder);
  await folder.click();
  await expect(page.locator('#chat-list-filter')).toHaveValue('list:1');
  await expect(rows).toHaveText([/Grupo ativo/]);
  await page.locator('#groups-row').click();
  await folder.click();
  await folder.click();
  await expect(page.locator('#groups-row')).toHaveAttribute('aria-pressed','true');
  await folder.click();
  items=items.map(chat=>({...chat,locked:false}));
  await page.locator('#refresh-top').click();
  await expect(rows).toHaveCount(0);
  await expect(page.locator('#chat-list')).toContainText('Nenhuma conversa trancada');
  await page.locator('#filter-all').click();
  await expect(rows).toHaveCount(3);
  await expect(folder).toHaveAttribute('aria-pressed','false');
  items=[active,locked,archived,person];
  await page.locator('#refresh-top').click();
  await folder.click();
  await expect(rows).toHaveCount(3);
  await page.locator('#toggle-filters').click();
  await page.locator('#filter-waiting').click();
  await expect(folder).toHaveAttribute('aria-pressed','false');
  await expect(rows).toHaveCount(0);
});

test('Arquivadas separa pessoas e grupos sem contador',async({page})=>{
  const group={jid:'111@g.us',name:'Grupo arquivado no celular',isGroup:true,status:'open',labels:[],unread:24,archived:true};
  const normal={jid:'222@g.us',name:'Grupo ativo',isGroup:true,status:'open',labels:[],unread:3,archived:false};
  const person={jid:'5511998765432@s.whatsapp.net',name:'Pessoa arquivada',status:'open',labels:[],unread:1,archived:true};
  await page.route('**/api/chats?**',route=>route.fulfill({json:[group,normal,person]}));
  await page.route('**/api/group-presentation',route=>route.fulfill({json:{version:2,pinned:[],normal:[normal.jid],archived:[group.jid]}}));
  await page.locator('#refresh-top').click();
  await expect(page.locator('#archived-row')).toHaveText('Arquivadas');
  await page.locator('#groups-row').click();await expect(page.locator('#chat-list')).toContainText('Grupo ativo');
  await expect(page.locator('#chat-list')).not.toContainText('Grupo arquivado no celular');
  await page.locator('#group-archived-row').click();
  await expect(page.locator('#chat-list .chat-item')).toHaveCount(1);
  await expect(page.locator('#chat-list')).toContainText('Grupo arquivado no celular');
  await page.locator('#archived-row').click();
  await expect(page.locator('#chat-list .chat-item')).toHaveText([/Grupo ativo/]);
  await page.locator('#filter-all').click();
  await page.locator('#archived-row').click();
  const categories=page.getByRole('group',{name:'Tipo de conversa arquivada'});
  const people=categories.getByRole('button',{name:'Pessoas'});
  const groups=categories.getByRole('button',{name:'Grupos'});
  const rows=page.locator('#chat-list .chat-item');
  await expect(people).toHaveAttribute('aria-pressed','true');
  await expect(rows).toHaveText([/Pessoa arquivada/]);
  await groups.click();
  await expect(groups).toHaveAttribute('aria-pressed','true');
  await expect(rows).toHaveText([/Grupo arquivado no celular/]);
  await expect(page.locator('#archived-sync-button')).toBeVisible();
  await people.click();
  await expect(rows).toHaveText([/Pessoa arquivada/]);
});

test('grupos arquivados ficam em pasta própria e o hambúrguer controla as ações',async({page})=>{
  const fixed={jid:'111@g.us',name:'Grupo fixado',isGroup:true,status:'open',labels:[],unread:24};
  const normal={jid:'222@g.us',name:'Grupo normal',isGroup:true,status:'open',labels:[],unread:3};
  const person={jid:'5511998765432@s.whatsapp.net',name:'Contato individual',status:'open',labels:[],unread:0};
  let presentation={version:2,pinned:[fixed.jid],normal:[normal.jid],archived:[]},rejectNextOrder=false;
  await page.route('**/api/chats?**',route=>route.fulfill({json:[fixed,normal,person]}));
  await page.route('**/api/group-presentation**',route=>{
    const url=new URL(route.request().url()),method=route.request().method();
    if(method==='GET') return route.fulfill({json:presentation});
    const input=route.request().postDataJSON();
    if(url.pathname.endsWith('/archive')) {
      presentation={...presentation,pinned:presentation.pinned.filter(jid=>jid!==input.jid),normal:presentation.normal.filter(jid=>jid!==input.jid),archived:presentation.archived.filter(jid=>jid!==input.jid)};
      (input.archived?presentation.archived:presentation.normal).unshift(input.jid);
    } else if(url.pathname.endsWith('/pin')) {
      presentation={...presentation,pinned:presentation.pinned.filter(jid=>jid!==input.jid),normal:presentation.normal.filter(jid=>jid!==input.jid)};
      (input.pinned?presentation.pinned:presentation.normal).unshift(input.jid);
    } else if(method==='PUT' && rejectNextOrder) {
      rejectNextOrder=false;presentation={...presentation,normal:[normal.jid,fixed.jid]};
      return route.fulfill({status:409,json:{error:'Atualize a lista de grupos e tente novamente.'}});
    } else presentation=input;
    return route.fulfill({json:presentation});
  });
  await page.reload();
  await expect(page).toHaveTitle('Whats AI');await expect(page.locator('#metric-unread')).toHaveText('0');
  await page.locator('#groups-row').click();
  const fixedRow=page.locator('.group-chat-row').filter({hasText:'Grupo fixado'});
  await fixedRow.click({button:'right'});
  await expect(page.getByRole('menuitem',{name:'Arquivar grupo'})).toBeVisible();
  await page.keyboard.press('Escape');await expect(page.getByRole('menuitem',{name:'Arquivar grupo'})).toBeHidden();
  await fixedRow.getByRole('button',{name:'Opções do grupo Grupo fixado'}).click();
  await page.getByRole('menuitem',{name:'Arquivar grupo'}).click();
  await expect(page.locator('#group-archived-row')).toBeVisible();await expect(page.locator('#group-archived-row')).not.toContainText('24');
  await expect(page.locator('#chat-list')).not.toContainText('Grupo fixado');
  await page.reload();await expect(page.locator('#chat-list')).toContainText('Grupo normal');await page.locator('#groups-row').click();await page.locator('#group-archived-row').click();
  await expect(page.locator('#chat-list')).toContainText('Grupo fixado');await expect(page).toHaveTitle('Whats AI');
  const archivedRow=page.locator('.group-chat-row').filter({hasText:'Grupo fixado'});
  await archivedRow.getByRole('button',{name:'Opções do grupo Grupo fixado'}).click();
  await expect(page.getByRole('menuitem',{name:'Fixar grupo'})).toHaveCount(0);
  await page.getByRole('menuitem',{name:'Desarquivar grupo'}).click();
  await expect(page.locator('#chat-list')).not.toContainText('Grupo fixado');
  await page.locator('#groups-row').click();await expect(page.locator('#chat-list')).toContainText('Grupo fixado');
  rejectNextOrder=true;
  await page.locator('.group-chat-row').filter({hasText:'Grupo fixado'}).dragTo(page.locator('.group-chat-row').filter({hasText:'Grupo normal'}));
  await expect(page.locator('#chat-list .chat-title strong')).toHaveText(['Grupo normal','Grupo fixado']);
});

test('recording offers text preview before stopping manually',async({page})=>{
  await openChat(page);
  const sent=[];page.on('request',req=>{if(/\/api\/send(?:-voice|-media)?$/.test(req.url())) sent.push(req.url());});
  await page.locator('#record-audio').click();
  await expect(page.locator('#voice-status')).toContainText('Gravando');
  await expect(page.locator('#voice-send-text')).toBeVisible();
  await expect(page.locator('#voice-status')).toContainText('0:01');
  await page.locator('#voice-send-text').click();
  await expect(page.locator('#voice-text-dialog')).toBeVisible();
  await expect(page.locator('#voice-text-preview')).not.toHaveValue('');expect(sent).toEqual([]);
  await page.locator('#voice-text-cancel').click();await expect(page.locator('#voice-preview')).toBeVisible();
});

test('reopening a manually unread conversation clears the marker after polling',async({page})=>{
  await openChat(page);await page.locator('#show-contact').click();await page.locator('#chat-unread').click();
  await expect(page.locator('#notice')).toContainText('não lida');
  await page.locator('#hide-contact').click();await page.locator('.chat-item').filter({hasText:'Sam Rivera'}).click();
  await openChat(page);await page.locator('#refresh-top').click();
  await expect(page.locator('.chat-item').filter({hasText:'Alex Morgan'}).locator('.unread-count')).toHaveCount(0);
});

test('Enter sends text and Shift Enter preserves a new line',async({page})=>{
  await openChat(page);const editor=page.locator('#message-text');
  await editor.fill('Primeira linha');await editor.press('Shift+Enter');await editor.pressSequentially('Segunda linha');
  await expect(editor).toHaveValue('Primeira linha\nSegunda linha');
  await editor.press('Enter');await expect(editor).toHaveValue('');
  await expect(page.locator('.message.mine').filter({hasText:'Primeira linha'})).toHaveCount(1);
});
test('opening an unread conversation stays read after refresh',async({page})=>{
  await page.locator('.chat-item').filter({hasText:'Sam Rivera'}).click();await expect(page.locator('.chat-item').filter({hasText:'Sam Rivera'}).locator('.unread-count')).toHaveCount(0);
  await page.locator('#refresh-top').click();await expect(page.locator('.chat-item').filter({hasText:'Sam Rivera'}).locator('.unread-count')).toHaveCount(0);
});
test('reply menu quotes the selected message and sends its identifier',async({page})=>{
  await openChat(page);const message=page.locator('.message').filter({hasText:'Maneiro'});await message.locator('.message-menu-toggle').click();await message.getByRole('button',{name:'Responder',exact:true}).click();
  await expect(page.locator('#reply-bar')).toContainText('Maneiro');await page.screenshot({path:path.join(__dirname,'..','..','data','reply-preview.png')});await page.locator('#message-text').fill('Respondendo a esta mensagem');
  const request=page.waitForRequest(req=>req.url().endsWith('/api/send') && req.method()==='POST');await page.locator('#send').click();expect((await request).postDataJSON().quotedId).toBe('demo-short');await expect(page.locator('#reply-bar')).toBeHidden();await expect(page.locator('.message.mine .message-quote')).toContainText('Maneiro');
});
test('composer sends dictated text or a view-once audio from the media preview',async({page})=>{
  await openChat(page);
  const once=page.locator('#voice-view-once'),sendAsText=page.getByRole('button',{name:'Enviar como texto'});
  const input=page.locator('#attachment'),audio={name:'sample.wav',mimeType:'audio/wav',buffer:wave()};
  await expect(once).toBeHidden();await expect(sendAsText).toBeHidden();
  await input.setInputFiles(audio);
  for(const width of [1440,390]) {
    await page.setViewportSize({width,height:900});
    const panel=await page.locator('#voice-recorder').boundingBox();
    const cancel=await page.locator('#voice-cancel').boundingBox();
    expect(panel.x+panel.width-cancel.x-cancel.width).toBeLessThanOrEqual(10);
    await insideViewport(sendAsText);
  }
  await page.setViewportSize({width:1440,height:960});
  await page.locator('#message-text').fill('Rascunho separado');
  await sendAsText.click();
  const rows=page.locator('.message.mine');
  const preview=page.getByRole('dialog',{name:'Prévia da transcrição'});
  await expect(preview.getByRole('textbox')).toHaveValue('Transcrição automática de demonstração');
  await expect(rows.filter({hasText:'Transcrição automática de demonstração'})).toHaveCount(0);
  await preview.getByRole('button',{name:'Cancelar'}).click();
  await expect(preview).toBeHidden();
  await expect(page.locator('#voice-preview')).toBeVisible();
  await sendAsText.click();
  await expect(preview).toBeVisible();
  await preview.getByRole('textbox').fill('Texto revisado antes de enviar');
  await preview.getByRole('button',{name:'Enviar texto'}).click();
  await expect(rows.filter({hasText:'Texto revisado antes de enviar'})).toBeVisible();
  await expect(page.locator('#message-text')).toHaveValue('Rascunho separado');
  await expect(once).toBeHidden();
  await input.setInputFiles(audio);
  await expect(once).toHaveAttribute('aria-pressed','false');
  await once.click();
  await expect(once).toHaveAttribute('aria-pressed','true');
  await page.locator('#voice-send').click();
  const media=rows.filter({hasText:'Áudio de visualização única'});
  await expect(media).toBeVisible();
  await expect(media.locator('.view-once-badge')).toHaveText('1');
  await expect(media.locator('.audio-load')).toHaveCount(0);
  await expect(once).toBeHidden();
  await input.setInputFiles(audio);
  await expect(once).toHaveAttribute('aria-pressed','false');
  await input.setInputFiles({name:'photo.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aK9sAAAAASUVORK5CYII=','base64')});
  const photoOnce=page.locator('#attachment-view-once');
  await expect(once).toBeHidden();await expect(photoOnce).toHaveAttribute('aria-pressed','false');
  await photoOnce.click();await page.locator('#send').click();
  await expect(rows.filter({hasText:'Foto de visualização única'})).toBeVisible();
  await expect(photoOnce).toBeHidden();
});
test.beforeEach(async({page,demo})=>{const errors=[];page.on('pageerror',error=>errors.push(error.message));await page.route('**/api/transcriptions/discover',route=>route.fulfill({json:{discovered:0}}));await page.goto(demo.base);await expect(page.locator('#chat-list .chat-item'),()=>JSON.stringify(errors)).toHaveCount(10);expect(errors).toEqual([]);});

test('expõe marca e PWA sem guardar respostas privadas',async({page})=>{
  await expect(page.locator('.brand-logo')).toBeVisible();
  await page.evaluate(()=>navigator.serviceWorker.ready);
  const manifest=await page.evaluate(()=>fetch('/manifest.webmanifest').then(response=>response.json()));
  expect(manifest).toMatchObject({name:'Whats AI',display:'standalone'});
  await page.evaluate(()=>fetch('/api/chats').catch(()=>null));
  const cached=await page.evaluate(async()=>{const urls=[];for(const name of await caches.keys()) for(const request of await (await caches.open(name)).keys()) urls.push(new URL(request.url).pathname);return urls;});
  expect(cached.some(path=>path.startsWith('/api/'))).toBe(false);
  expect(cached).toContain('/offline.html');
});

for(const viewport of [{width:1440,height:960},{width:1133,height:637},{width:390,height:844}]) {
  test(`navigation and composer remain reachable at ${viewport.width}x${viewport.height}`,async({page})=>{
    await page.setViewportSize(viewport);
    for(const locator of await page.locator('.main-nav button').all()) await insideViewport(locator);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await openChat(page);for(const id of ['message-text','emoji-toggle','attachment-toggle','record-audio','send']) await insideViewport(page.locator('#'+id));
    await page.locator('#emoji-toggle').click();await expect(page.locator('#emoji-dialog')).toBeVisible();await page.getByRole('button',{name:'Feliz',exact:true}).click();await expect(page.locator('#message-text')).toHaveValue('😊');
    await page.locator('#show-contact').click();await expect(page.locator('#contact-info-open')).toBeVisible();await insideViewport(page.locator('#contact-info-open'));
  });
}
test('sidebar expands on hover and stays open when pinned',async({page})=>{
  await page.setViewportSize({width:1366,height:768});
  const sidebar=page.locator('#main-sidebar');
  const toggle=page.locator('#expand-navigation');
  const inbox=page.locator('.inbox');
  const inboxBefore=await inbox.boundingBox();
  await sidebar.hover({position:{x:20,y:70}});
  await expect(toggle).toHaveAttribute('aria-expanded','true');
  await expect(page.locator('#account-name')).toBeVisible();
  await page.mouse.move(180,220);
  await expect(toggle).toHaveAttribute('aria-expanded','true');
  expect(await inbox.boundingBox()).toEqual(inboxBefore);
  await page.mouse.move(350,220);
  await expect(toggle).toHaveAttribute('aria-expanded','false');

  await toggle.click();
  await page.mouse.move(350,220);
  await expect(toggle).toHaveAttribute('aria-expanded','true');
  await page.keyboard.press('Escape');
  await expect(toggle).toHaveAttribute('aria-expanded','false');
  await expect(toggle).toBeFocused();
});

test('conversation layout fills the window and details overlay the history',async({page})=>{
  await page.setViewportSize({width:1892,height:842});
  await page.locator('#expand-navigation').click();
  await expect(page.locator('#expand-navigation')).toHaveAttribute('aria-expanded','true');
  await expect(page.locator('#account-name')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#expand-navigation')).toBeFocused();
  await openChat(page);
  const inbox=await page.locator('.inbox').boundingBox();
  const conversation=await page.locator('.conversation').boundingBox();
  expect(inbox.x+inbox.width).toBeGreaterThanOrEqual(625);
  expect(inbox.x+inbox.width).toBeLessThanOrEqual(655);
  expect(conversation.width).toBeGreaterThanOrEqual(1200);
  await expect(page.locator('#metrics')).toBeHidden();
  await insideViewport(page.locator('#send'));
  await page.locator('#show-contact').click();
  await expect(page.locator('#contact-panel')).toBeVisible();
  expect(await page.locator('.conversation').boundingBox()).toEqual(conversation);
  await page.keyboard.press('Escape');
  await expect(page.locator('#contact-panel')).toBeHidden();
  await expect(page.locator('#show-contact')).toBeFocused();
  await page.locator('#nav-overview').click();
  await expect(page.locator('#metrics')).toBeVisible();
  await page.setViewportSize({width:390,height:844});
  await expect(page.locator('#metrics')).toBeVisible();
});

test('mobile back restores the filtered inbox and keeps the draft',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.locator('#search').fill('Alex');
  await openChat(page);
  await expect(page.locator('.inbox')).toBeHidden();
  await expect(page.locator('.sidebar')).toBeHidden();
  await page.locator('#message-text').fill('Rascunho no celular');
  await page.locator('#back-to-chats').click();
  await expect(page.locator('#search')).toHaveValue('Alex');
  await openChat(page);
  await expect(page.locator('#message-text')).toHaveValue('Rascunho no celular');
});

test('voice bubble shows the sender, compact transcription controls and inline result',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await openChat(page);
  const bubble=page.locator('.message').filter({has:page.locator('.audio-card')}).first();
  await expect(bubble.locator('.audio-avatar')).toContainText('AM');
  await expect(bubble.getByRole('button',{name:'Transcrever',exact:true})).toBeVisible();
  const provider=bubble.getByRole('combobox',{name:'Transcritor deste áudio'});
  await expect(provider).toBeHidden();
  await bubble.getByRole('button',{name:'Mais opções de transcrição'}).click();
  await expect(provider).toBeVisible();
  await bubble.getByRole('button',{name:'Mais opções de transcrição'}).click();
  await bubble.getByRole('button',{name:'Transcrever',exact:true}).click();
  await expect(bubble.locator('.transcription-text')).toHaveText('Transcrição automática de demonstração');
  await expect(bubble.getByRole('button',{name:'Copiar transcrição'})).toBeVisible();
  await expect(bubble.getByRole('button',{name:'Transcrever',exact:true})).toBeHidden();
  const dimensions=await bubble.evaluate(node=>({width:node.clientWidth,content:node.scrollWidth}));
  expect(dimensions.content).toBeLessThanOrEqual(dimensions.width+1);
});

test('media players, safe links and draft survive polling',async({page})=>{
  await page.setViewportSize({width:1536,height:1100});
  await openChat(page);await page.locator('#message-text').fill('Rascunho preservado');
  await expect(page.locator('.message-link')).toHaveCount(2);await expect(page.locator('.message-link').first()).toHaveAttribute('rel','noopener noreferrer');
  await expect(page.locator('.audio-player')).toHaveAttribute('src',/^blob:/);await expect(page.locator('.audio-card')).toHaveClass(/ready/);await page.locator('.audio-player').evaluate(async node=>{await node.play();node.pause();node.currentTime=1;});
  await page.locator('.audio-rate',{hasText:'1,5×'}).click();await expect(page.locator('.audio-rate',{hasText:'1,5×'})).toHaveAttribute('aria-pressed','true');expect(await page.locator('.audio-player').evaluate(node=>node.playbackRate)).toBe(1.5);
  const rates=await page.locator('.audio-rate').evaluateAll(nodes=>nodes.map(node=>node.getBoundingClientRect().top));expect(Math.max(...rates)-Math.min(...rates)).toBeLessThan(2);
  await page.locator('.audio-play').click();await expect(page.locator('.audio-play')).toHaveAttribute('aria-label','Pausar áudio');await page.locator('.audio-play').click();await expect(page.locator('.audio-play')).toHaveAttribute('aria-label','Reproduzir áudio');
  await page.locator('.video-load').click();await expect(page.locator('video')).toHaveAttribute('src',/^blob:/);await page.locator('video').evaluate(async node=>{await node.play();node.pause();node.currentTime=1;});
  await page.locator('#refresh-top').click();await expect.poll(()=>page.locator('video').evaluate(node=>node.currentTime)).toBeGreaterThan(.8);await expect(page.locator('#message-text')).toHaveValue('Rascunho preservado');
  await page.screenshot({path:capturePath('media.png')});
});
test('trigger editor saves against the real service and remains disabled until opted in',async({page})=>{
  await page.locator('#nav-triggers').click();await expect(page.locator('#triggers-dialog')).toBeVisible();await page.locator('#trigger-new').click();
  await page.locator('#trigger-name').fill('Boas-vindas');await page.locator('.trigger-message-text').first().fill('Olá, {nome}! Obrigado pelo contato.');
  await insideViewport(page.locator('#trigger-save'));await page.screenshot({path:capturePath('triggers.png')});await page.locator('#trigger-save').click();
  await expect(page.locator('#trigger-editor-dialog')).not.toBeVisible();await expect(page.locator('#triggers-list')).toContainText('Boas-vindas');await expect(page.locator('#triggers-enabled')).not.toBeChecked();
});
test('contact details, disappearing options and deletion are explicit',async({page})=>{
  await openChat(page);
  const contact=page.locator('#contact-header-info');
  await expect(contact).toBeVisible({timeout:5000});
  await contact.press('Enter');
  await expect(page.locator('#contact-panel')).toBeVisible();
  await expect(page.locator('#contact-media-preview')).toBeVisible();
  await page.locator('#contact-info-open').click();
  await expect(page.locator('#contact-info-data')).toContainText('Alex Morgan');
  await page.getByRole('button',{name:'Fechar dados do contato'}).click();
  await page.locator('#contact-avatar-open').click();
  await expect(page.locator('#notice')).toContainText('não possui foto');
  await page.locator('#disappearing-open').click();await expect(page.locator('#disappearing-save')).toBeEnabled();await page.locator('#disappearing-expiration').selectOption('86400');await page.locator('#disappearing-save').click();await expect(page.locator('#disappearing-dialog')).not.toBeVisible();await page.locator('#hide-contact').click();
  const own=page.locator('.message.mine').filter({hasText:'Conheça o catálogo'});await own.locator('.message-menu-toggle').click();await own.getByRole('button',{name:'Apagar para todos'}).click();await expect(page.locator('#delete-dialog')).toBeVisible();await expect(own).toContainText('Conheça o catálogo');await page.locator('#delete-confirm').click();await expect(page.locator('.message-deleted')).toContainText('Mensagem apagada');
});
test('conversation gains space and global search opens from the sidebar',async({page})=>{
  await page.setViewportSize({width:1440,height:960});await openChat(page);
  await expect(page.locator('.topbar')).toHaveCount(0);await expect(page.locator('#contact-panel')).not.toBeVisible();
  const workspace=await page.locator('#workspace').boundingBox(),conversation=await page.locator('.conversation').boundingBox();expect(conversation.width/workspace.width).toBeGreaterThan(.65);expect(conversation.height).toBeGreaterThan(750);
  await page.locator('#global-search-open').click();await page.locator('#global-search').fill('Studio');await expect(page.locator('#global-results')).toContainText('Studio Headphones');await page.getByRole('button',{name:/Studio Headphones/}).click();await expect(page.locator('#global-search-dialog')).not.toBeVisible();
});
test('image and PDF open inside the app and close back to the same draft',async({page})=>{
  await openChat(page);await page.locator('#message-text').fill('Meu rascunho');const url=page.url();
  await page.getByRole('button',{name:'Abrir imagem',exact:true}).click();await expect(page.locator('#media-viewer')).toBeVisible();await expect(page.locator('#media-viewer img')).toHaveJSProperty('naturalWidth',1);await page.locator('#media-zoom').click();await expect(page.locator('#media-viewer')).toHaveClass(/zoomed/);await page.keyboard.press('Escape');await expect(page.locator('#media-viewer')).not.toBeVisible();
  await page.getByRole('button',{name:'Abrir PDF',exact:true}).click();await expect(page.locator('#pdf-canvas')).toBeVisible();await expect(page.locator('#pdf-page-text')).toContainText('Whats AI - Sample document');await expect(page.locator('#pdf-page-count')).toHaveText('Página 1 de 2');await page.locator('#pdf-next').click();await expect(page.locator('#pdf-page-text')).toContainText('Second sample page');await page.locator('#pdf-previous').click();await expect(page.locator('#pdf-page-text')).toContainText('Whats AI - Sample document');await page.locator('#pdf-zoom-in').click();await expect(page.locator('#pdf-zoom-label')).toHaveText('125%');await page.locator('#pdf-zoom-out').click();await expect(page.locator('#pdf-zoom-label')).toHaveText('100%');await insideViewport(page.locator('#media-viewer-close'));await page.screenshot({path:capturePath('document-preview.png')});await page.locator('#media-viewer-close').click();expect(page.url()).toBe(url);await expect(page.locator('#message-text')).toHaveValue('Meu rascunho');
});
test('recorded audio is reviewed before explicit sending and cancel preserves the text draft',async({page,context})=>{
  await context.grantPermissions(['microphone']);await openChat(page);await page.locator('#message-text').fill('Texto preservado');
    const sent=[];page.on('request',req=>{if(req.url().endsWith('/api/send-voice')) sent.push(req.postDataJSON());});
    await page.locator('#record-audio').click();await expect(page.locator('#voice-status')).toContainText('Gravando');await expect.poll(()=>page.locator('#voice-status').textContent()).toMatch(/Gravando · (?!0:00)\d+:\d{2}/);await page.locator('#voice-stop').click();await expect(page.locator('#voice-preview')).toBeVisible();await page.locator('#voice-preview').evaluate(async audio=>{await audio.play();audio.pause();});expect(sent).toHaveLength(0);await page.screenshot({path:capturePath('voice-recorder.png')});
    await page.locator('#voice-cancel').click();await expect(page.locator('#attachment-info')).not.toBeVisible();await expect(page.locator('#message-text')).toHaveValue('Texto preservado');
    await page.locator('#record-audio').click();await expect.poll(()=>page.locator('#voice-status').textContent()).toMatch(/Gravando · (?!0:00)\d+:\d{2}/);await page.locator('#voice-stop').click();await expect(page.locator('#voice-preview')).toBeVisible();await page.locator('.chat-item').filter({hasText:'Alex Morgan'}).click();await expect(page.locator('#voice-recorder')).not.toBeVisible();await expect(page.locator('#attachment-info')).not.toBeVisible();
    await page.locator('#record-audio').click();await expect.poll(()=>page.locator('#voice-status').textContent()).toMatch(/Gravando · (?!0:00)\d+:\d{2}/);await page.locator('#voice-stop').click();await expect(page.locator('#voice-preview')).toBeVisible();await page.locator('#send').click();await expect.poll(()=>sent.length).toBe(1);expect(sent[0].mimeType).toMatch(/^audio\//);expect(sent[0].base64.length).toBeGreaterThan(100);expect(sent[0].caption).toBeUndefined();await expect(page.locator('#voice-recorder')).not.toBeVisible();await expect(page.locator('#message-text')).toHaveValue('Texto preservado');
    await page.locator('#record-audio').click();await expect(page.locator('#voice-status')).toContainText('Gravando');await page.locator('.chat-item').filter({hasText:'Sam Rivera'}).click();await expect(page.locator('#voice-recorder')).not.toBeVisible();await expect(page.locator('#attachment-info')).not.toBeVisible();expect(sent).toHaveLength(1);
    // Enviar fácil: o botão do próprio gravador envia depois da revisão ou para e envia direto.
    await page.locator('.chat-item').filter({hasText:'Alex Morgan'}).click();
    await page.locator('#record-audio').click();await expect(page.locator('#voice-send')).toContainText('Parar e enviar');await expect.poll(()=>page.locator('#voice-status').textContent()).toMatch(/Gravando · (?!0:00)\d+:\d{2}/);
    await page.locator('#voice-stop').click();await expect(page.locator('#voice-send')).toContainText('Enviar áudio');await expect(page.locator('#voice-send')).toBeFocused();await insideViewport(page.locator('#voice-send'));
    await page.locator('#voice-send').click();await expect.poll(()=>sent.length).toBe(2);await expect(page.locator('#voice-recorder')).not.toBeVisible();
    await page.locator('#record-audio').click();await expect.poll(()=>page.locator('#voice-status').textContent()).toMatch(/Gravando · (?!0:00)\d+:\d{2}/);
  await page.locator('#voice-view-once').click();
  await page.locator('#voice-send').click();await expect.poll(()=>sent.length).toBe(3);expect(sent[2].base64.length).toBeGreaterThan(100);expect(sent[2].viewOnce).toBe(true);await expect(page.locator('#voice-recorder')).not.toBeVisible();await expect(page.locator('#message-text')).toHaveValue('Texto preservado');
});
test('microphone denial keeps the conversation usable and spoofed PDF stays out of the viewer',async({page})=>{
  await openChat(page);await page.evaluate(()=>{navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException('Permission denied','NotAllowedError');};});await page.locator('#record-audio').click();await expect(page.locator('#notice')).toContainText('Permita o acesso ao microfone');await expect(page.locator('#record-audio')).toBeEnabled();await expect(page.locator('#voice-recorder')).not.toBeVisible();
  await page.route('**/api/media?**',route=>route.fulfill({json:{base64:Buffer.from('<script>window.__unsafe=true</script>').toString('base64'),mimeType:'application/pdf',fileName:'unsafe.pdf'}}));
  await page.getByRole('button',{name:'Abrir PDF',exact:true}).click();await expect(page.locator('#notice')).toContainText('Este formato não pode ser exibido');await expect(page.locator('#media-viewer')).not.toBeVisible();expect(await page.evaluate(()=>window.__unsafe)).toBeUndefined();await page.locator('#message-text').fill('Ainda posso escrever');await expect(page.locator('#message-text')).toHaveValue('Ainda posso escrever');
});
test('portfolio screenshots show only fictional data and real app surfaces',async({page})=>{
  await page.setViewportSize({width:1536,height:1024});await openChat(page);await page.screenshot({path:capturePath('workspace.png')});await page.locator('#nav-knowledge').click();await expect(page.locator('#page-knowledge')).toBeVisible();await expect(page.locator('#page-knowledge')).toContainText('Product guide.txt');await page.screenshot({path:capturePath('knowledge.png')});
});
test('trigger audio preview and footer work in a small window',async({page})=>{
  await page.setViewportSize({width:390,height:844});await page.locator('#nav-triggers').click();await page.locator('#trigger-new').click();await page.locator('#trigger-name').fill('Fora do horário');await page.locator('#trigger-type-absence').click();await page.locator('#trigger-message-audio-0').click();
  await page.locator('#trigger-media-file-0').setInputFiles({name:'sample.wav',mimeType:'audio/wav',buffer:wave()});await expect.poll(async()=>String(await page.locator('.trigger-media-preview').getAttribute('src')).startsWith('blob:')).toBe(true);await page.locator('.trigger-media-preview').evaluate(async node=>{await node.play();node.pause();});
  await insideViewport(page.locator('#trigger-save'));await page.locator('#trigger-save').click();await expect(page.locator('#trigger-editor-dialog')).not.toBeVisible();await expect(page.locator('#triggers-list')).toContainText('Fora do horário');
});
test('local AI starts from the assistant page without enabling automatic replies',async({page})=>{
  const startLocal=async()=>{const response=page.waitForResponse(value=>value.url().endsWith('/api/ai/local/start') && value.request().method()==='POST');await page.locator('#ai-local-start').click();expect((await response).status()).toBe(200);};
  await page.locator('#nav-ai').click();await expect(page.locator('#ai-local-start')).toBeVisible();await expect(page.locator('#assistant-enabled')).not.toBeChecked();
  await startLocal();await expect(page.locator('#ai-local-state')).toHaveText('Pronta para usar');await expect(page.locator('#ai-local-start')).toBeDisabled();await expect(page.locator('#assistant-enabled')).not.toBeChecked();
  await page.locator('#ai-local-cpu').check();await expect(page.locator('#ai-local-start')).toBeEnabled();await startLocal();await expect(page.locator('#ai-local-description')).toContainText('CPU');await expect(page.locator('#ai-local-cpu')).toBeChecked();await expect(page.locator('#assistant-enabled')).not.toBeChecked();
  await page.screenshot({path:capturePath('local-ai.png')});
});
test('short-message arrow menu stays visible inside the conversation',async({page})=>{
  await page.setViewportSize({width:1133,height:637});await openChat(page);const row=page.locator('.message').filter({hasText:'Maneiro'});await row.locator('.message-menu-toggle').click();const menu=row.locator('.message-menu');await expect(menu).toBeVisible();
  const region=await page.locator('#messages').boundingBox(),box=await menu.boundingBox();expect(box.x).toBeGreaterThanOrEqual(region.x+2);expect(box.y+box.height).toBeLessThanOrEqual(region.y+region.height-2);
  expect(await menu.evaluate(node=>{const r=node.getBoundingClientRect();return Boolean(document.elementFromPoint(r.left+20,r.top+20)?.closest('.message-menu'));})).toBe(true);
  await page.screenshot({path:capturePath('message-menu.png')});await page.locator('#message-text').click();await expect(menu).not.toBeVisible();
});
test('one attachment button handles files and Enter sends while Shift+Enter adds a line',async({page})=>{
  await openChat(page);await expect(page.locator('.composer-tools .attach-button')).toHaveCount(0);await expect(page.locator('#attachment-toggle')).toHaveCount(1);await page.locator('#attachment-toggle').click();await expect(page.locator('#attachment-dialog')).toBeVisible();
  const chooser=page.waitForEvent('filechooser');await page.locator('#attach-media').click();await(await chooser).setFiles(path.join(__dirname,'..','fixtures','demo.mp4'));await expect(page.locator('#attachment-info')).toContainText('demo.mp4');
  await page.locator('#message-text').fill('Vídeo de exemplo');await page.locator('#message-text').press('Enter');await expect(page.locator('#attachment-info')).not.toBeVisible();
  await page.locator('#message-text').fill('Primeira linha');await page.locator('#message-text').press('Shift+Enter');await page.locator('#message-text').pressSequentially('Segunda linha');await expect(page.locator('#message-text')).toHaveValue('Primeira linha\nSegunda linha');
});
test('video action starts playback after an explicit click',async({page})=>{
  await openChat(page);await page.getByRole('button',{name:'Reproduzir vídeo',exact:true}).click();await expect.poll(()=>page.locator('video').evaluate(node=>node.currentTime)).toBeGreaterThan(.1);await expect.poll(()=>page.locator('video').evaluate(node=>node.error?.code || null)).toBe(null);
});
test('opening a private chat discovers recent audio and keeps its transcript after reload',async({page})=>{
  const auto=await createDemo({port:0});await page.unroute('**/api/transcriptions/discover');
  try {await page.goto(auto.base);await openChat(page);await expect(page.locator('.transcription-text')).toHaveText('Transcrição automática de demonstração',{timeout:30000});
    await page.reload();await openChat(page);await expect(page.locator('.transcription-text')).toHaveText('Transcrição automática de demonstração');
    expect((await auto.server.transcriptions.list('5511000000000@s.whatsapp.net')).length).toBe(1);
  } finally {await auto.close();}
});
test('manual AI suggestion uses both sides even after the operator sends the latest message',async({page,demo})=>{
  await openChat(page);await page.locator('#message-text').fill('Qual data você prefere?');await page.locator('#message-text').press('Enter');await expect(page.locator('#message-text')).toHaveValue('');await expect(page.locator('#send')).toBeEnabled();await page.locator('#ai-suggest').click();await expect(page.locator('#message-text')).toHaveValue(/Studio Headphones/);
  const turns=demo.aiCalls.at(-1).messages;expect(turns.some(turn=>turn.role==='assistant' && turn.content.includes('Qual data você prefere?'))).toBe(true);expect(turns.some(turn=>turn.role==='user' && turn.content.includes('Maneiro'))).toBe(true);expect(turns[0].content).toContain('responda diretamente a ela');expect(turns.at(-1).content).toMatch(/Trecho final da conversa[\s\S]*Eu: Qual data você prefere\?[\s\S]*acompanhamento/);
});
test('reply, reactions, edits and shared location/contact use native WhatsApp operations',async({page})=>{
  await page.locator('.chat-item').filter({hasText:'Sam Rivera'}).click();await expect(page.locator('#conversation-content')).toBeVisible();
  await expect(page.locator('.message-quote')).toContainText('Olá! Posso ajudar');await expect(page.locator('.reaction-chip')).toHaveText(['👍']);
  await expect(page.locator('.location-card')).toContainText('Demo Store');await expect(page.locator('.location-card a')).toHaveAttribute('rel','noopener noreferrer');await expect(page.locator('.contact-card')).toContainText('Jamie Costa');
  const question=page.locator('.message').filter({hasText:'Qual é o prazo de entrega?'});await question.locator('.message-menu-toggle').click();await question.getByRole('button',{name:'Reagir com ❤️'}).click();await expect(question.locator('.reaction-chip')).toHaveText(['❤️']);
  await question.locator('.message-menu-toggle').click();await question.getByRole('button',{name:'Responder'}).click();await expect(page.locator('#reply-bar')).toContainText('Qual é o prazo de entrega?');
  await page.locator('#message-text').fill('Em até 3 dias');await page.locator('#message-text').press('Enter');await expect(page.locator('#message-text')).toHaveValue('');await expect(page.locator('#reply-bar')).toBeHidden();
  const mine=page.locator('.message.mine').filter({hasText:'Em até 3 dias'});await expect(mine.locator('.message-quote')).toContainText('Sam Rivera');
  await mine.locator('.message-menu-toggle').click();await mine.getByRole('button',{name:'Editar'}).click();await page.locator('#edit-text').fill('Em até 2 dias úteis');await page.locator('#edit-save').click();
  await expect(page.locator('.message.mine').filter({hasText:'Em até 2 dias úteis'}).locator('.message-meta')).toContainText('Editada');await expect(page.locator('.message.mine').filter({hasText:'Em até 2 dias úteis'}).locator('.message-quote')).toContainText('Sam Rivera');
  await page.screenshot({path:capturePath('whatsapp-features.png')});
  await page.locator('#attachment-toggle').click();await page.locator('#attach-location').click();await page.locator('#location-lat').fill('-22.9068');await page.locator('#location-lng').fill('-43.1729');await page.locator('#location-name').fill('Centro');await page.locator('#location-form button[type=submit]').click();
  await expect(page.locator('#location-dialog')).not.toBeVisible();await expect(page.locator('.location-card').filter({hasText:'Centro'})).toBeVisible();
  await page.locator('#chat-search-toggle').click();await page.locator('#chat-search').fill('quinta');await expect(page.locator('#chat-search-count')).toHaveText('1 de 1');await expect(page.locator('.message.search-hit')).toHaveCount(1);
});
test('conversation organization: pin, archive, mute and unread stay explicit',async({page})=>{
  await openChat(page);await page.locator('#show-contact').click();
  await page.locator('#chat-pin').click();await expect(page.locator('#chat-pin')).toContainText('Desafixar');await expect(page.locator('.chat-item').first()).toContainText('Alex Morgan');
  await page.locator('#chat-mute').click();await page.locator('[data-mute="-1"]').click();await expect(page.locator('#chat-mute')).toContainText('Reativar');await expect(page.locator('#contact-flags')).toContainText('Silenciada');
  await page.locator('#chat-archive').click();await expect(page.locator('#archived-row')).toHaveText('Arquivadas');await expect(page.locator('#chat-list .chat-item')).toHaveCount(9);
  await page.locator('#archived-row').click();await expect(page.locator('#chat-list .chat-item')).toHaveCount(1);await expect(page.locator('#archived-row')).toContainText('Voltar às conversas');
  await page.locator('#archived-row').click();await expect(page.locator('#chat-list .chat-item')).toHaveCount(9);
});
test('voice flow stages save separately and the voice preview never enables automatic replies',async({page})=>{
  await page.locator('#nav-voice').click();await expect(page.locator('#page-voice')).toBeVisible();await expect(page.locator('#voice-auto-transcribe')).not.toBeChecked();await expect(page.locator('#nav-voice-state')).toHaveText('—');
  await page.locator('label:has(#voice-auto-transcribe)').click();await page.locator('label:has(#voice-ai-reads)').click();await page.locator('.segmented label').filter({hasText:'Igual ao cliente'}).click();
  await page.locator('#voice-save').click();await expect(page.locator('#voice-flow-status')).toContainText('salvo');await expect(page.locator('#nav-voice-state')).toHaveText('3/3');
  await page.locator('#voice-test').click();await expect(page.locator('#voice-preview-player')).toBeVisible();await expect(page.locator('#voice-summary')).toContainText('só prepara rascunhos');
  await page.screenshot({path:capturePath('voice-flow.png')});
  await page.locator('#nav-ai').click();await expect(page.locator('#assistant-enabled')).not.toBeChecked();
  await openChatFromNav(page);await page.locator('#message-text').fill('Resposta falada');await page.locator('#speak-send').click();await expect(page.locator('#send-status')).toContainText('voz');await expect(page.locator('#message-text')).toHaveValue('');
});
async function openChatFromNav(page) {await page.locator('#nav-conversations').click();await openChat(page);}

test('"Sem resposta" queue lists unanswered conversations with the longest wait first',async({page})=>{
  await page.locator('#toggle-filters').click();
  await expect(page.locator('#filter-unanswered')).toBeHidden();
  await page.evaluate(async()=>{const token=document.querySelector('meta[name="whatsapp-session"]').content;for(const jid of ['5511000000004@s.whatsapp.net','5511000000002@s.whatsapp.net']) await fetch('/api/contact?jid='+encodeURIComponent(jid),{method:'PATCH',headers:{'Content-Type':'application/json','X-WhatsApp-Token':token},body:JSON.stringify({status:'pending',labels:['Sem resposta']})});});
  await page.locator('#refresh-top').click();await expect(page.locator('#filter-unanswered')).toBeVisible();await expect(page.locator('#filter-unanswered-count')).toHaveText('2');
  await page.locator('#filter-unanswered').click();await expect(page.locator('#chat-list .chat-item')).toHaveCount(2);
  await expect(page.locator('#chat-list .chat-item').first()).toContainText('Casey Silva');await expect(page.locator('#inbox-title')).toContainText('Sem resposta');
  await page.locator('#filter-all').click();await expect(page.locator('#chat-list .chat-item')).toHaveCount(10);
});
test('team tools: waiting queue, slash replies, bulk actions, transfer and dashboard',async({page})=>{
  await page.locator('#toggle-filters').click();
  await expect(page.locator('#filter-waiting-count')).not.toHaveText('0');await page.locator('#filter-waiting').click();
  await expect(page.locator('#inbox-title')).toContainText('Aguardando');expect(await page.locator('#chat-list .chat-item').count()).toBeGreaterThan(3);await expect(page.locator('#chat-list .wait-chip').first()).toBeVisible();
  await page.locator('#filter-all').click();await expect(page.locator('#chat-list .chat-item')).toHaveCount(10);
  await openChat(page);await page.locator('#message-text').pressSequentially('/wel');await expect(page.locator('#slash-menu')).toBeVisible();await expect(page.locator('.slash-item')).toHaveCount(1);
  await page.locator('#message-text').press('Enter');await expect(page.locator('#message-text')).toHaveValue('Olá! Obrigado pelo contato. Como posso ajudar?');await expect(page.locator('#slash-menu')).toBeHidden();await page.locator('#message-text').fill('');
  await page.locator('#show-contact').click();await page.locator('#chat-assignee').selectOption({label:'Bruno'});await expect(page.locator('#notes')).toContainText('Transferida de Ana para Bruno');await page.locator('#hide-contact').click();
  await page.locator('#bulk-toggle').click();await page.locator('.chat-item').filter({hasText:'Taylor Chen'}).click();await page.locator('.chat-item').filter({hasText:'Casey Silva'}).click();await expect(page.locator('#bulk-count')).toHaveText('2 selecionadas');
  await page.locator('[data-bulk="label"]').click();await page.locator('#bulk-label').fill('Campanha');await page.locator('#bulk-form button[type=submit]').click();await expect(page.locator('#notice')).toContainText('2 conversa(s) atualizada(s)');await expect(page.locator('#bulk-bar')).toBeHidden();
  await page.locator('#nav-team').click();await expect(page.locator('.kpi')).toHaveCount(7);await expect(page.locator('.kpi').filter({hasText:'Satisfação'})).toContainText('86%');
  await expect(page.locator('.hour-bar')).toHaveCount(10);await page.locator('.hour-hit[data-hour="10"]').hover();await expect(page.locator('#hours-tooltip')).toHaveText('10h–11h · 11 entradas');
  await page.locator('#page-team .segmented label').filter({hasText:'7 dias'}).click();await expect(page.locator('#hours-caption')).toContainText('7 dias');
  await page.locator('#page-team .segmented label').filter({hasText:'Hoje'}).click();await expect(page.locator('#hours-caption')).toContainText('Hoje');await page.mouse.move(0,0);
  await page.screenshot({path:capturePath('team-dashboard.png')});
});
test('arquivadas abrem no início mesmo depois de rolar uma lista grande até o fim',async({page})=>{
  const makeChat=(index,archived)=>({jid:`55119${String(index+(archived?1000:0)).padStart(8,'0')}@s.whatsapp.net`,name:(archived?'Arquivada ':'Ativa ')+index,status:'open',labels:[],unread:0,archived});
  const active=Array.from({length:600},(_,i)=>makeChat(i,false)),archived=Array.from({length:300},(_,i)=>makeChat(i,true));
  Object.assign(active[0],{jid:'111@g.us',isGroup:true});
  Object.assign(archived[0],{jid:'222@g.us',isGroup:true});
  await page.route('**/api/chats?**',route=>route.fulfill({json:[...active,...archived]}));
  await page.route('**/api/group-presentation',route=>route.fulfill({json:{version:2,pinned:[],normal:[active[0].jid],archived:[archived[0].jid]}}));
  await page.locator('#refresh-top').click();
  const list=page.locator('#chat-list'),rows=list.locator('.chat-item');
  await expect(list).toHaveAttribute('aria-rowcount','600');
  await list.evaluate(element=>{element.scrollTop=element.scrollHeight;});
  await expect(rows.last()).toContainText('Ativa 599');
  await page.locator('#archived-row').click();
  await expect(list).toHaveAttribute('aria-rowcount','299');
  await expect(rows.first()).toContainText('Arquivada 1');
  await expect.poll(()=>list.evaluate(element=>element.scrollTop)).toBe(0);
  await list.evaluate(element=>{element.scrollTop=element.scrollHeight;});
  await expect(rows.last()).toContainText('Arquivada 299');
  await page.locator('#archive-groups-tab').click();
  await expect(rows).toHaveText([/Arquivada 0/]);
  await page.locator('#archive-people-tab').click();
  await expect(rows.first()).toContainText('Arquivada 1');
  await expect.poll(()=>list.evaluate(element=>element.scrollTop)).toBe(0);
  await page.locator('#archived-row').click();
  await expect(rows.first()).toContainText('Ativa 0');
  await expect.poll(()=>list.evaluate(element=>element.scrollTop)).toBe(0);
});

test('chats archived on the phone appear under Arquivadas and every filter stays in view',async({page,demo})=>{
  await expect(page.locator('#archived-row')).toHaveText('Arquivadas');
  demo.archiveOnPhone(9);await page.locator('#refresh-top').click();
  await expect(page.locator('#chat-list .chat-item')).toHaveCount(9);
  demo.archiveOnPhone(1);await page.locator('#refresh-top').click();
  await expect(page.locator('#chat-list .chat-item')).toHaveCount(8);
  await expect(page.locator('#archived-row')).toHaveText('Arquivadas');
  demo.archiveOnPhone(1,false);await page.locator('#refresh-top').click();await expect(page.locator('#chat-list .chat-item')).toHaveCount(9);
  await page.locator('#archived-row').click();await expect(page.locator('#chat-list .chat-item')).toHaveCount(1);await expect(page.locator('#chat-list .chat-item')).toContainText('Riley Alves');
  await page.locator('#archived-row').click();
  await page.locator('#toggle-filters').click();
  for(const viewport of [{width:1440,height:960},{width:1133,height:637},{width:390,height:844}]) {
    await page.setViewportSize(viewport);
    for(const id of ['filter-all','filter-pending','filter-waiting','archived-row']) {const box=await page.locator('#'+id).boundingBox();expect(box,id).not.toBeNull();const panel=await page.locator('.inbox').boundingBox();expect(box.x+box.width,id+' '+viewport.width).toBeLessThanOrEqual(panel.x+panel.width+1);}
  }
});
test('chats archived on the phone before the extension are fetched from WhatsApp on request',async({page})=>{
  await page.locator('#archived-row').click();await expect(page.locator('#archived-sync')).toBeVisible();await expect(page.locator('#chat-list .chat-item')).toHaveCount(0);
  await expect(page.locator('#archived-sync-text')).toContainText('Busque as que estão arquivadas no celular');
  await page.locator('#archived-sync-button').click();await expect(page.locator('#notice')).toContainText('2 conversas arquivadas no WhatsApp.');
  await expect(page.locator('#chat-list .chat-item')).toHaveCount(2);await expect(page.locator('#chat-list')).toContainText('Avery Rocha');
  // Arquivada no WhatsApp sem conversa na Evolution: aparece com o nome da agenda e abre normalmente.
  await page.locator('#chat-list .chat-item').filter({hasText:'Morgan Blake'}).click();await expect(page.locator('#conversation-content')).toBeVisible();
  await page.locator('#archived-row').click();await expect(page.locator('#archived-sync')).toBeHidden();await expect(page.locator('#archived-row')).toHaveText('Arquivadas');await expect(page.locator('#chat-list .chat-item')).toHaveCount(9);
});
test('the inbox search and unanswered filter keep archived chats separate',async({page,demo})=>{
  await page.evaluate(async()=>{
    const central=window.WhatsAppCentral;
    for(const name of ['Alex Morgan','Sam Rivera']) {
      const chat=central.chats().find(item=>item.name===name);
      await central.api('/contact?jid='+encodeURIComponent(chat.jid),'PATCH',{labels:['Sem resposta']});
    }
  });
  demo.archiveOnPhone(0);await page.locator('#refresh-top').click();
  await expect(page.locator('#archived-row')).toHaveText('Arquivadas');
  const search=page.locator('#search'),alex=page.locator('#chat-list .chat-item').filter({hasText:'Alex Morgan'});
  await search.fill('Alex Morgan');await expect(alex).toHaveCount(0,{timeout:3000});
  await page.locator('#archived-row').click();await expect(alex).toHaveCount(1);
  await alex.click();await page.locator('#show-contact').click();
  await page.locator('#chat-mute').click();await page.locator('[data-mute="-1"]').click();
  await expect(page.locator('#chat-mute')).toContainText('Reativar');
  await expect(alex).toHaveCount(1);
  await search.fill('Sam Rivera');await expect(page.locator('#chat-list .chat-item')).toHaveCount(0);
  await page.locator('#nav-pending').click();
  await expect(page.locator('#archived-row')).toHaveAttribute('aria-pressed','false');
  await expect(page.locator('#chat-list .chat-item').filter({hasText:'Sam Rivera'})).toHaveCount(1);
  await page.locator('#filter-all').click();
  await expect(page.locator('#filter-unanswered-count')).toHaveText('1');
  await page.locator('#toggle-filters').click();
  await page.locator('#filter-unanswered').click();
  await expect(page.locator('#chat-list .chat-item')).toHaveCount(1);
  await expect(page.locator('#chat-list .chat-item')).toContainText('Sam Rivera');
  await page.locator('#nav-overview').click();
  await expect(page.locator('#dashboard-recent')).not.toContainText('Alex Morgan');
});
test('an outdated central shows a restart notice instead of failing silently',async({page})=>{
  await page.route('**/health',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({service:'whatsapp-local',version:1})}));
  await page.reload();await expect(page.locator('#update-banner')).toContainText('versão anterior');
  await page.unroute('**/health');await page.reload();await expect(page.locator('#update-banner')).toHaveCount(0);
});
test('contacts page lists the WhatsApp address book with conversations and the right phone',async({page})=>{
  await page.locator('#nav-contacts').click();await expect(page.locator('#contacts-count')).toContainText('12 contato(s) · 10 com conversa');
  const agenda=page.locator('#contacts-body tr').filter({hasText:'Morgan Blake'});await expect(agenda).toContainText('Sem conversa');await expect(agenda).toContainText('+55 11 00000-0020');
  await expect(page.locator('#contacts-body tr').filter({hasText:'Sam Rivera'})).not.toContainText('[');
  await page.locator('#contacts-search').fill('quinn');await expect(page.locator('#contacts-body tr')).toHaveCount(1);await expect(page.locator('#contacts-count')).toContainText('1 contato(s)');
  await page.locator('#contacts-body tr').filter({hasText:'Quinn Park'}).getByRole('button',{name:'Quinn Park'}).click();await expect(page.locator('#contact-name')).toHaveText('Quinn Park');
});
