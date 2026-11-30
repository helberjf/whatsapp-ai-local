// Vendas com IA (qualificação, agenda, Pix e contrato) e áudio de boas-vindas como mensagem de voz, na demo.
const {test:base,expect}=require('@playwright/test');
const {createDemo}=require('../../scripts/demo.cjs');
const test=base.extend({demo:async({},use)=>{const demo=await createDemo({port:0});try {await use(demo);}finally {await demo.close();}}});

async function openSales(page,demo) {
  await page.goto(demo.base);await expect(page.locator('#chat-list .chat-item').first()).toBeVisible();
  await page.getByRole('button',{name:'Vendas com IA'}).click();
  await expect(page.getByRole('heading',{name:'Vendas com IA'})).toBeVisible();
  await expect(page.locator('#sales-status')).toHaveText('');
}
async function fillPix(page) {
  await page.getByLabel('Tipo da chave').selectOption('email');
  await page.getByLabel('Chave Pix').fill('Vendas@Exemplo.com');
  await page.getByLabel('Nome do recebedor').fill('Loja Exemplo');
  await page.getByRole('textbox',{name:'Cidade'}).fill('São Paulo');
}

test('tudo começa desligado; ligar o Pix sem chave é recusado',async({page,demo})=>{
  await openSales(page,demo);
  for(const name of ['Qualificar leads e atualizar o CRM automaticamente','Deixar a IA agendar','Deixar a IA enviar o Pix','Deixar a IA enviar o contrato']) await expect(page.getByLabel(name)).not.toBeChecked();
  await expect(page.locator('#nav-sales-state')).toHaveText('—');
  await expect(page.locator('#sales-next-slots')).toContainText('Ligue a agenda');
  await page.getByLabel('Deixar a IA enviar o Pix').check();
  await page.getByRole('button',{name:'Salvar vendas com IA'}).click();
  await expect(page.locator('#sales-status')).toHaveText('Para ligar o Pix, preencha a chave, o nome do recebedor e a cidade (como estão no banco).');
  await page.getByLabel('Deixar a IA enviar o Pix').uncheck();
  await page.getByLabel('Deixar a IA enviar o contrato').check();
  await page.getByRole('button',{name:'Salvar vendas com IA'}).click();
  await expect(page.locator('#sales-status')).toHaveText('Para ligar o contrato, anexe o arquivo ou informe o link de assinatura.');
});

test('qualificação, agenda, Pix e contrato ficam salvos e o código de teste é um Pix válido',async({page,demo})=>{
  await openSales(page,demo);
  await page.getByLabel('Qualificar leads e atualizar o CRM automaticamente').check();
  await page.getByLabel('Deixar a IA agendar').check();
  await page.getByLabel('O que será agendado').fill('uma reunião de apresentação');
  await page.locator('#sales-agenda-slot').selectOption('60');
  // Lembrete: 1 hora antes já vem marcado; aqui também 1 dia antes.
  await expect(page.getByLabel('1 hora antes',{exact:true})).toBeChecked();await expect(page.getByLabel('1 dia antes',{exact:true})).not.toBeChecked();
  await page.getByLabel('1 dia antes',{exact:true}).check();
  await page.getByLabel('Instruções enviadas na confirmação (opcional)').fill('A reunião será por vídeo.');
  await page.getByLabel('Deixar a IA enviar o Pix').check();
  await fillPix(page);
  await page.getByLabel('Deixar a IA enviar o contrato').check();
  await page.getByLabel('Link de assinatura (opcional)').fill('https://assinatura.example/doc/1');
  await page.locator('#sales-contract-file').setInputFiles({name:'contrato.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4 contrato de teste')});
  await expect(page.locator('#sales-contract-current')).toContainText('contrato.pdf');
  await page.getByLabel('Valor para testar ou enviar agora (opcional)').fill('199,90');
  await page.getByRole('button',{name:'Salvar e gerar código de teste'}).click();
  await expect(page.locator('#sales-status')).toContainText('Código de teste gerado');
  await expect(page.getByLabel('Código Pix de teste')).toHaveValue(/^00020126400014br\.gov\.bcb\.pix0118vendas@exemplo\.com5204000053039865406199\.905802BR5912LOJA EXEMPLO6009SAO PAULO62090505TESTE6304[0-9A-F]{4}$/);
  await expect(page.locator('#nav-sales-state')).toHaveText('4/4');
  await expect(page.locator('#sales-next-slots')).toContainText('Próximos horários livres:');
  await page.reload();await page.getByRole('button',{name:'Vendas com IA'}).click();
  await expect(page.getByLabel('Deixar a IA agendar')).toBeChecked();
  await expect(page.getByLabel('O que será agendado')).toHaveValue('uma reunião de apresentação');
  await expect(page.locator('#sales-agenda-slot')).toHaveValue('60');
  await expect(page.getByLabel('1 dia antes',{exact:true})).toBeChecked();await expect(page.getByLabel('1 hora antes',{exact:true})).toBeChecked();await expect(page.getByLabel('15 minutos antes',{exact:true})).not.toBeChecked();
  await expect(page.getByLabel('Chave Pix')).toHaveValue('vendas@exemplo.com');
  await expect(page.getByLabel('Deixar a IA enviar o contrato')).toBeChecked();
  await expect(page.locator('#sales-contract-current')).toContainText('contrato.pdf');
  await expect(page.locator('#sales-appointments')).toContainText('Nenhum compromisso marcado.');
  // Grupo de agenda do dono: 1 hora e 30 minutos antes vêm marcados; o cliente recebe só 1 hora antes.
  await expect(page.getByLabel('Avisar no grupo 1 hora antes')).toBeChecked();await expect(page.getByLabel('Avisar no grupo 30 minutos antes')).toBeChecked();await expect(page.getByLabel('30 minutos antes',{exact:true})).not.toBeChecked();
  await expect(page.getByLabel('Grupo de agenda (avisos para você)')).toHaveValue('');
  // Follow-up automático começa desligado e salva o intervalo.
  await expect(page.getByLabel('Retomar conversas sem resposta automaticamente')).not.toBeChecked();
  await page.getByLabel('Retomar conversas sem resposta automaticamente').check();await page.getByLabel('Esperar sem resposta (horas)').fill('48');
  await page.getByRole('button',{name:'Salvar follow-up'}).click();await expect(page.locator('#followup-status')).toHaveText('Follow-up salvo.');
  await page.reload();await page.getByRole('button',{name:'Vendas com IA'}).click();
  await expect(page.getByLabel('Retomar conversas sem resposta automaticamente')).toBeChecked();await expect(page.getByLabel('Esperar sem resposta (horas)')).toHaveValue('48');
});

test('atendente envia o Pix para a conversa aberta, com confirmação',async({page,demo})=>{
  await openSales(page,demo);
  await page.getByRole('button',{name:'Enviar para a conversa aberta'}).first().click();
  await expect(page.locator('#sales-status')).toHaveText('Abra antes a conversa que vai receber o envio.');
  await fillPix(page);
  await page.getByRole('button',{name:'Salvar vendas com IA'}).click();
  await expect(page.locator('#sales-status')).toContainText('Vendas com IA salvas');
  await page.locator('#nav-conversations').click();
  await page.locator('#chat-list .chat-item').first().click();
  await expect(page.locator('#message-text')).toBeVisible();
  await page.getByRole('button',{name:'Vendas com IA'}).click();
  await page.getByLabel('Valor para testar ou enviar agora (opcional)').fill('75,50');
  const dialogs=[];page.on('dialog',dialog=>{dialogs.push(dialog.message());dialog.accept();});
  await page.locator('#sales-pix-send').click();
  await expect(page.locator('#sales-status')).toContainText('Código Pix enviado para');
  expect(dialogs[0]).toContain('Enviar o código Pix de R$ 75,50 para');
  await expect(page.locator('#sales-log')).toContainText('Pix de R$ 75,50 enviado pelo atendente');
  await page.locator('#nav-conversations').click();
  await expect(page.locator('#messages')).toContainText('Pix de R$ 75,50 para Loja Exemplo.');
  await expect(page.locator('#messages')).toContainText('540575.505802BR5912LOJA EXEMPLO');
});

test('áudio do gatilho de primeiro contato é salvo como mensagem de voz gravada na hora',async({page,demo})=>{
  await page.goto(demo.base);await expect(page.locator('#chat-list .chat-item').first()).toBeVisible();
  await page.getByRole('button',{name:'Gatilhos'}).click();
  await page.getByRole('button',{name:'+ Novo gatilho'}).click();
  await page.getByLabel('Nome do gatilho').fill('Áudio de boas-vindas');
  await page.locator('#trigger-message-audio-0').click();
  const voice=page.getByLabel('Enviar como mensagem de voz gravada na hora');
  await expect(voice).toBeChecked();
  await page.locator('#trigger-media-file-0').setInputFiles({name:'boas-vindas.ogg',mimeType:'audio/ogg',buffer:Buffer.from('OggS audio de teste')});
  await expect(page.locator('.trigger-file-name')).toHaveText('boas-vindas.ogg');
  const saved=page.waitForResponse(response=>response.url().endsWith('/api/triggers') && response.request().method()==='PUT');
  await page.getByRole('button',{name:'Salvar gatilho'}).click();
  const message=(await (await saved).json()).rules.at(-1).messages[0];
  expect(message.type).toBe('audio');expect(message.voice).toBe(true);
  await expect(page.locator('#triggers-list')).toContainText('Mensagem de voz: boas-vindas.ogg');
  // Desligada, a opção volta a enviar o áudio como arquivo anexado.
  await page.locator('#triggers-list .trigger-rule').last().getByRole('button',{name:'Editar'}).click();
  await expect(voice).toBeChecked();await voice.uncheck({force:true});
  const again=page.waitForResponse(response=>response.url().endsWith('/api/triggers') && response.request().method()==='PUT');
  await page.getByRole('button',{name:'Salvar gatilho'}).click();
  expect((await (await again).json()).rules.at(-1).messages[0].voice).toBeUndefined();
  await expect(page.locator('#triggers-list')).toContainText('Áudio: boas-vindas.ogg');
});

test('atendente agenda a conversa aberta, o cliente recebe a confirmação e o compromisso pode ser cancelado',async({page,demo})=>{
  await openSales(page,demo);
  await page.getByRole('button',{name:'Agendar',exact:true}).click();
  await expect(page.locator('#sales-status')).toHaveText('Abra antes a conversa do cliente que será agendado.');
  await page.locator('#nav-conversations').click();
  await page.locator('#chat-list .chat-item').first().click();
  await expect(page.locator('#message-text')).toBeVisible();
  await page.getByRole('button',{name:'Vendas com IA'}).click();
  await page.getByRole('button',{name:'Agendar',exact:true}).click();
  await expect(page.locator('#sales-status')).toHaveText('Escolha a data e a hora do compromisso.');
  // Dois dias à frente, às 14:30 no horário local do navegador (São Paulo).
  const day=new Date(Date.now()+2*86400_000),pad=value=>String(value).padStart(2,'0');
  await page.locator('#sales-book-at').fill(`${day.getFullYear()}-${pad(day.getMonth()+1)}-${pad(day.getDate())}T14:30`);
  await expect(page.getByLabel('Enviar confirmação ao cliente')).toBeChecked();
  const dialogs=[];page.on('dialog',dialog=>{dialogs.push(dialog.message());dialog.accept();});
  await page.getByRole('button',{name:'Agendar',exact:true}).click();
  await expect(page.locator('#sales-status')).toHaveText('Compromisso marcado. Os lembretes saem automaticamente.');
  expect(dialogs[0]).toMatch(/^Agendar .+ para .+14:30\? O cliente recebe a confirmação\.$/);
  await expect(page.locator('#sales-appointments')).toContainText('marcado por você');
  await expect(page.locator('#sales-log')).toContainText('pelo atendente.');
  await expect(page.locator('#sales-book-at')).toHaveValue('');
  await page.locator('#nav-conversations').click();
  await expect(page.locator('#messages')).toContainText('✅ Agendado:');
  await page.getByRole('button',{name:'Vendas com IA'}).click();
  await page.locator('#sales-appointments').getByRole('button',{name:'Cancelar'}).click();
  await expect(page.locator('#sales-status')).toHaveText('Compromisso cancelado. Avise o cliente.');
  expect(dialogs[1]).toBe('Cancelar este compromisso? O cliente não é avisado automaticamente.');
  await expect(page.locator('#sales-appointments')).toContainText('Nenhum compromisso marcado.');
});

test('follow-up recusa horário invertido e guarda dias, horário e mensagens próprias',async({page,demo})=>{
  await openSales(page,demo);
  await expect(page.getByLabel('Esperar sem resposta (horas)')).toHaveValue('24');
  await expect(page.getByLabel('1ª mensagem')).toHaveValue(/Passando para saber se ficou alguma dúvida/);
  await page.locator('#followup-start').fill('19:00');await page.locator('#followup-end').fill('09:00');
  await page.getByRole('button',{name:'Salvar follow-up'}).click();
  await expect(page.locator('#followup-status')).toHaveText('O horário final precisa ser depois do inicial.');
  await page.locator('#followup-start').fill('10:00');await page.locator('#followup-end').fill('17:30');
  await page.getByLabel('1ª mensagem').fill('Oi{nome}, conseguiu ver a proposta?');
  await page.getByLabel('2ª mensagem (opcional)').fill('');
  await page.getByLabel('3ª mensagem (opcional)').fill('Oi{nome}! Último contato por aqui, combinado?');
  await page.getByRole('button',{name:'Salvar follow-up'}).click();
  await expect(page.locator('#followup-status')).toHaveText('Follow-up salvo.');
  await page.reload();await page.getByRole('button',{name:'Vendas com IA'}).click();
  await expect(page.getByLabel('Retomar conversas sem resposta automaticamente')).not.toBeChecked();
  await expect(page.locator('#followup-start')).toHaveValue('10:00');await expect(page.locator('#followup-end')).toHaveValue('17:30');
  // Mensagens vazias somem: a terceira passa a ser a segunda.
  await expect(page.getByLabel('1ª mensagem')).toHaveValue('Oi{nome}, conseguiu ver a proposta?');
  await expect(page.getByLabel('2ª mensagem (opcional)')).toHaveValue('Oi{nome}! Último contato por aqui, combinado?');
  await expect(page.getByLabel('3ª mensagem (opcional)')).toHaveValue('');
  await expect(page.locator('#followup-log')).toBeVisible();
});

test('grupo de agenda salvo continua escolhido mesmo antes de os grupos carregarem',async({page,demo})=>{
  // A demo não tem grupos: grava pela API, com o token da sessão da página, um grupo que ainda não apareceu na lista.
  await openSales(page,demo);
  const status=await page.evaluate(async()=>{
    const headers={'X-WhatsApp-Token':document.querySelector('meta[name="whatsapp-session"]').content,'Content-Type':'application/json'};
    const current=await (await fetch('/api/sales',{headers})).json();
    return (await fetch('/api/sales',{method:'PUT',headers,body:JSON.stringify({agenda:{...current.agenda,ownerGroup:'120363000000000001@g.us'}})})).status;
  });
  expect(status).toBe(200);
  await page.reload();await page.getByRole('button',{name:'Vendas com IA'}).click();
  await expect(page.getByLabel('Grupo de agenda (avisos para você)')).toHaveValue('120363000000000001@g.us');
  await expect(page.getByLabel('Grupo de agenda (avisos para você)').locator('option:checked')).toHaveText('Grupo salvo');
  await page.getByLabel('Grupo de agenda (avisos para você)').selectOption('');
  await page.getByRole('button',{name:'Salvar vendas com IA'}).click();
  await expect(page.locator('#sales-status')).toContainText('Vendas com IA salvas');
  await page.reload();await page.getByRole('button',{name:'Vendas com IA'}).click();
  await expect(page.getByLabel('Grupo de agenda (avisos para você)')).toHaveValue('');
});
