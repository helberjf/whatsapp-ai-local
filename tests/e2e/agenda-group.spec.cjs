const {test,expect}=require('@playwright/test');
const {createDemo}=require('../../scripts/demo.cjs');

test('mensagens no grupo criam compromissos com duração padrão e informada e recebem confirmação',async({page})=>{
  const demo=await createDemo({port:0}),runtime=demo.server.accounts.get('principal');
  const jid='120363099999@g.us',messages=[],confirmations=[];
  const originalChats=runtime.client.inboxChats.bind(runtime.client),originalMessages=runtime.client.messages.bind(runtime.client),originalSend=runtime.client.sendText.bind(runtime.client);
  runtime.client.inboxChats=async(...args)=>[...await originalChats(...args),{jid,isGroup:true,name:'📅 Agenda',unread:0,lastMessage:messages.at(-1) || null}];
  runtime.client.messages=async(target,...args)=>target===jid?{messages:structuredClone(messages),pages:1,page:1,total:messages.length}:originalMessages(target,...args);
  runtime.client.sendText=async(target,text,options={})=>{
    if(target!==jid) return originalSend(target,text,options);
    const message={id:'agenda-demo-'+(messages.length+1),jid,fromMe:true,type:'text',text,timestamp:Date.now(),deliveryStatus:'delivered'};
    messages.push(message);if(options.quotedId) confirmations.push({text,...options});return message;
  };
  try {
    await page.goto(demo.base);
    await page.locator('#chat-list .chat-item').filter({hasText:'📅 Agenda'}).click();
    await expect(page.locator('#contact-name')).toHaveText('📅 Agenda');
    for(const text of ['Dentista amanhã às 14h','Reunião amanhã às 16h por 90 minutos']) {
      await page.locator('#message-text').fill(text);await page.locator('#message-text').press('Enter');
      await expect(page.locator('#message-text')).toHaveValue('');await runtime.pollReplies();
    }
    expect(confirmations).toHaveLength(2);
    expect(confirmations[0]).toMatchObject({allowGroup:true,quotedId:'agenda-demo-1'});
    expect(confirmations[0].text).toContain('✅ Agendado: Dentista');expect(confirmations[0].text).toContain('14:00 até 15:00 · 60 min');
    expect(confirmations[1].text).toContain('16:00 até 17:30 · 90 min');
    await runtime.pollReplies();expect(confirmations).toHaveLength(2);
    await page.locator('#nav-agenda').click();await expect(page.locator('#agenda-upcoming .agenda-event')).toHaveCount(2);
    await expect(page.locator('#agenda-upcoming .agenda-event').filter({hasText:'Dentista'})).toContainText('14:00 – 15:00');
    await expect(page.locator('#agenda-upcoming .agenda-event').filter({hasText:'Reunião'})).toContainText('16:00 – 17:30');
    await page.screenshot({path:test.info().outputPath('agenda-from-group.png'),fullPage:true});
    await page.reload();await page.locator('#nav-agenda').click();await expect(page.locator('#agenda-upcoming .agenda-event')).toHaveCount(2);
    await page.locator('#nav-conversations').click();await page.locator('#chat-list .chat-item').filter({hasText:'📅 Agenda'}).click();
    await expect(page.locator('.message').filter({hasText:'✅ Agendado: Dentista'})).toBeVisible();
    await page.locator('#message-text').fill('Consulta amanhã');await page.locator('#message-text').press('Enter');await expect(page.locator('#message-text')).toHaveValue('');
    await runtime.pollReplies();expect(confirmations).toHaveLength(3);expect(confirmations[2].text).toContain('Informe o horário');
    await page.locator('#nav-agenda').click();await expect(page.locator('#agenda-upcoming .agenda-event')).toHaveCount(2);
  } finally {await demo.close();await demo.server.cleanup;}
});
