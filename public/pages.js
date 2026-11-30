(() => {
  'use strict';
  const C=globalThis.WhatsAppCentral;if(!C) return;
  const {$,el,api,notice,dateTime,initials,phoneLabel}=C;
  const statuses={open:'Em aberto',pending:'Pendente',closed:'Concluído'};
  let docs=[],products=[],ai=null,view='workspace',editing=null,candidates=[],searchTimer=null;
  const thumbs=new Map();
  const bytes=size=>size<1024?size+' B':size<1048576?(size/1024).toFixed(0)+' KB':(size/1048576).toFixed(1)+' MB';
  const money=value=>value===null || value===undefined?'Sob consulta':new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(value);
  const normalize=text=>String(text || '').normalize('NFD').replace(/[̀-ͯ]/g,'').toLocaleLowerCase('pt-BR');
  const fileBase64=file=>new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(new Error('Não foi possível ler o arquivo.'));reader.readAsDataURL(file);});
  const toBytes=base64=>Uint8Array.from(atob(base64),char=>char.charCodeAt(0));
  const guard=fn=>async(...args)=>{try {await fn(...args);}catch(error) {notice(error.message);}};
  const icon=name=>{const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),use=document.createElementNS('http://www.w3.org/2000/svg','use');svg.setAttribute('class','icon');svg.setAttribute('aria-hidden','true');use.setAttribute('href','#i-'+name);svg.append(use);return svg;};
  function iconButton(name,label,onClick,className='icon-button') {const button=el('button',className);button.type='button';button.title=label;button.setAttribute('aria-label',label);button.append(icon(name));button.addEventListener('click',guard(onClick));return button;}
  function textButton(label,className,onClick,iconName) {const button=el('button',className);button.type='button';if(iconName) button.append(icon(iconName));button.append(label);button.addEventListener('click',guard(onClick));return button;}
  const empty=(text)=>el('p','empty-note',text);

  // ---------- Contadores e status ----------
  function renderCounters() {
    $('metric-docs').textContent=docs.length;$('metric-products').textContent=products.length;
    $('status-kb').textContent=docs.length?docs.length+(docs.length===1?' documento':' documentos'):'Vazia';$('dot-kb').classList.toggle('on',docs.length>0);
    $('status-products').textContent=products.length?String(products.length):'Nenhum';$('dot-products').classList.toggle('on',products.length>0);
    const on=Boolean(ai?.configured),down=aiDown();
    $('status-ai').textContent=down?'Fora do ar':on?'Configurada':'Não configurada';$('dot-ai').classList.toggle('on',on && !down);$('dot-ai').classList.toggle('alert',down);
  }

  // ---------- Saúde da IA local ----------
  // O servidor vigia o Ollama e tenta religá-lo; a tela só avisa, para a queda não passar despercebida.
  let health=null,healthAt=0;
  const aiDown=()=>Boolean(health?.watching && health.running===false);
  const clock=value=>value?new Intl.DateTimeFormat('pt-BR',{hour:'2-digit',minute:'2-digit'}).format(new Date(value)):'';
  function renderHealth() {
    const banner=$('ai-health-banner'),down=aiDown();
    banner.hidden=!down;
    if(down) banner.textContent=`A IA local (Ollama) está fora do ar desde ${clock(health.since)}. A central está tentando religá-la${health.nextAttemptAt?' (próxima tentativa às '+clock(health.nextAttemptAt)+')':''}.${health.lastError?' Último erro: '+health.lastError:''} Enquanto isso, a busca na base usa só palavras-chave e a IA não responde.`;
    renderCounters();
  }
  async function refreshHealth() {
    const wasDown=aiDown();health=await api('/ai/health');healthAt=Date.now();
    if(wasDown && health.running) notice('IA local religada. A busca por significado voltou.',true);
    renderHealth();
  }
  const reliabilityHints={
    strict:'Rigorosa: só responde quando o primeiro trecho tem confiança alta (o mesmo trecho em primeiro lugar nas duas buscas); senão, passa para um atendente. Menos respostas, menos risco.',
    balanced:'Equilibrada: usa trechos de confiança alta e média. É o padrão.',
    flexible:'Flexível: usa até 6 trechos, inclusive os de confiança baixa, e responde cumprimentos e dúvidas gerais. Mais respostas, mais revisão.'
  };
  function renderReliability(level) {if(!reliabilityHints[level]) return;$('kb-reliability').value=level;$('kb-reliability-hint').textContent=reliabilityHints[level];}
  $('kb-reliability').addEventListener('change',guard(async()=>{const result=await api('/kb/settings','PUT',{reliability:$('kb-reliability').value});renderReliability(result.reliability);notice('Confiabilidade salva.',true);}));
  function renderSearchMode(search) {
    if(!search) return;
    const text=search.indexing?`Preparando busca por significado: ${search.indexed} de ${search.total} documentos…`
      :search.error?`Busca só por palavras-chave. Embeddings indisponíveis com ${search.model}: ${search.error}`
      :search.mode==='hybrid'?`Busca por palavras-chave e por significado (${search.model}): ${search.indexed} de ${search.total} documentos.`
      :'Busca só por palavras-chave. Configure um modelo de embeddings no Assistente de IA para buscar também por significado.';
    $('kb-search').textContent=text;
    clearTimeout(searchTimer);if(search.indexing) searchTimer=setTimeout(guard(refreshKb),3000);
  }
  async function refreshKb() {const result=await api('/kb');docs=result.documents;renderKb();renderCounters();renderSearchMode(result.search);renderReliability(result.reliability);}
  async function refreshProducts() {products=(await api('/products')).products;renderProducts();renderPanelProducts();renderCounters();}
  // Uma atualização que chega depois de o usuário mexer no formulário não desfaz a escolha dele.
  let aiEdits=0;
  async function refreshAi() {const edits=aiEdits,result=await api('/ai');ai=result;if(edits===aiEdits) renderAi();else syncProviderHints();renderCounters();}

  // ---------- Base de conhecimento ----------
  function renderKb() {
    const rows=document.createDocumentFragment();
    for(const doc of docs) {
      const row=el('tr'),name=el('td','doc-name');name.append(icon('doc'),el('span','',doc.name));if(doc.source==='pasta') name.append(el('span','badge','pasta'));
      const actions=el('td','row-actions');actions.append(iconButton('eye','Ver conteúdo',()=>viewDoc(doc)),iconButton('trash','Excluir documento',()=>removeDoc(doc)));
      row.append(name,el('td','',doc.type.toUpperCase()),el('td','',bytes(doc.size)),el('td','',dateTime(doc.createdAt)),el('td','',String(doc.chunks)),actions);rows.append(row);
    }
    if(!docs.length) {const row=el('tr'),cell=el('td','empty-cell','Nenhum documento ainda. Envie um catálogo, uma tabela de preços ou as políticas da empresa.');cell.colSpan=7;row.append(cell);rows.append(row);}
    $('kb-body').replaceChildren(rows);
  }
  async function viewDoc(doc) {
    const detail=await api('/kb/doc?id='+doc.id);
    $('doc-title').textContent=detail.name;$('doc-text').textContent=detail.text;$('doc-note').textContent=detail.truncated?`Mostrando o início do documento (${detail.chars} caracteres no total).`:`${detail.chars} caracteres.`;$('doc-dialog').showModal();
  }
  async function removeDoc(doc) {
    if(!confirm(`Excluir "${doc.name}" da base? Produtos já cadastrados não são afetados.`)) return;
    await api('/kb?id='+doc.id,'DELETE');await refreshKb();notice('Documento excluído.',true);
  }
  async function uploadFiles(files) {
    const list=[...files],failures=[];let done=0;
    for(const file of list) {
      $('kb-status').textContent=`Enviando ${++done} de ${list.length}: ${file.name}…`;
      try {
        if(file.size>10*1024*1024) throw new Error('passa de 10 MB.');
        await api('/kb','POST',{name:file.name,base64:await fileBase64(file)},undefined,60000);
      } catch(error) {failures.push(`${file.name}: ${error.message}`);}
    }
    $('kb-status').textContent=failures.length?'Não foi possível enviar: '+failures.join(' · '):list.length?`${list.length} documento(s) adicionado(s).`:'';
    if(failures.length) notice(failures[0]);
    await refreshKb();
  }
  $('kb-file').addEventListener('change',guard(async()=>{const files=[...$('kb-file').files];$('kb-file').value='';if(files.length) await uploadFiles(files);}));
  $('kb-drop').addEventListener('click',()=>$('kb-file').click());
  $('kb-pick').addEventListener('click',()=>$('kb-file').click());
  $('kb-sync').addEventListener('click',guard(async()=>{
    $('kb-sync').disabled=true;
    try {
      const result=await api('/kb/sync','POST',{});await refreshKb();
      $('kb-status').textContent=result.folder?`Pasta sincronizada: ${result.added} novo(s), ${result.updated} atualizado(s), ${result.unchanged} sem mudança.`+(result.failed.length?' Falhas: '+result.failed.join(' · '):''):'Nenhuma pasta de base configurada.';
    } finally {$('kb-sync').disabled=false;}
  }));
  $('kb-drop').addEventListener('keydown',event=>{if(event.key==='Enter' || event.key===' ') {event.preventDefault();$('kb-file').click();}});
  $('kb-drop').addEventListener('dragover',event=>{event.preventDefault();$('kb-drop').classList.toggle('over',true);});
  $('kb-drop').addEventListener('dragleave',()=>$('kb-drop').classList.toggle('over',false));
  $('kb-drop').addEventListener('drop',guard(async event=>{event.preventDefault();$('kb-drop').classList.toggle('over',false);if(event.dataTransfer?.files.length) await uploadFiles(event.dataTransfer.files);}));
  $('kb-paste').addEventListener('click',()=>{$('paste-error').textContent='';$('paste-dialog').showModal();});
  $('paste-form').addEventListener('submit',async event=>{
    event.preventDefault();const button=event.submitter;button.disabled=true;
    try {await api('/kb','POST',{name:$('paste-name').value,text:$('paste-text').value});$('paste-name').value='';$('paste-text').value='';$('paste-dialog').close();await refreshKb();notice('Texto adicionado à base.',true);}
    catch(error) {$('paste-error').textContent=error.message;}finally {button.disabled=false;}
  });

  const confidenceLabels={alta:'alta',media:'média',baixa:'baixa',nenhuma:'nenhum trecho confiável'},reliabilityNames={strict:'rigoroso',balanced:'equilibrado',flexible:'flexível'};
  // Resposta da base: texto, trechos usados e (opcional) botão para levar ao editor da conversa.
  function renderAnswer(container,result,insertable) {
    const fragment=document.createDocumentFragment();
    if(result.answer) {
      fragment.append(el('p','answer-text',result.answer));
      if(insertable && C.selected()) fragment.append(textButton('Inserir no editor','button secondary full',()=>{C.insertDraft(result.answer);notice('Resposta inserida no editor. Revise antes de enviar.',true);},'edit'));
    }
    if(result.note) fragment.append(el('p','muted',result.note));
    if(result.confidence) fragment.append(el('p','muted small',`Confiança da busca: ${confidenceLabels[result.confidence]}${result.reliability?' · modo '+reliabilityNames[result.reliability]:''}`));
    if(!result.sources.length) fragment.append(el('p','muted',result.usedAi===false && !result.answer?'Nenhum trecho relevante encontrado.':'Nenhum trecho da base foi usado.'));
    else {
      fragment.append(el('h3','sources-title','Trechos usados'));
      for(const source of result.sources) {
        const details=el('details','source'),summary=el('summary','',`${source.doc} · ${Math.round(source.relevance*100)}% relevante${source.via?.includes('semantic')?' · por significado':''}${source.confidence?' · confiança '+confidenceLabels[source.confidence]:''}`);
        details.append(summary,el('p','source-text',source.text));fragment.append(details);
      }
    }
    if(result.ms!==undefined) fragment.append(el('small','muted',`Consulta em ${(result.ms/1000).toFixed(1)} s`));
    container.replaceChildren(fragment);
  }
  async function ask(textarea,container,insertable,button) {
    container.replaceChildren(el('p','muted','Consultando a base…'));button.disabled=true;
    try {renderAnswer(container,await api('/kb/ask','POST',{question:textarea.value},180000),insertable);}
    catch(error) {container.replaceChildren(el('p','form-error',error.message));}finally {button.disabled=false;}
  }
  $('kb-ask-form').addEventListener('submit',event=>{event.preventDefault();ask($('kb-question'),$('kb-answer'),false,event.submitter);});
  $('assistant-form').addEventListener('submit',event=>{event.preventDefault();ask($('assistant-question'),$('assistant-answer'),true,event.submitter);});

  // ---------- Produtos e serviços (padrão da loja) ----------
  let activeCategory='';
  const imageUrl=async image=>{
    if(!thumbs.has(image.id)) {const data=await api('/product-image?id='+image.id);thumbs.set(image.id,URL.createObjectURL(new Blob([toBytes(data.base64)],{type:data.mimeType})));}
    return thumbs.get(image.id);
  };
  async function thumbnail(product,holder) {
    if(!product.images?.length) return;
    const img=el('img');img.src=await imageUrl(product.images[0]);img.alt=product.name;holder.replaceChildren(img);
  }
  // Sem conversa aberta, deixa escolher o destino antes de inserir a ficha no editor.
  function chooseChat() {
    return new Promise(resolve=>{
      let chosen=null;
      const render=()=>{
        const search=normalize($('chat-pick-search').value),fragment=document.createDocumentFragment();
        for(const chat of C.chats().filter(item=>!search || normalize(item.name+' '+item.jid).includes(search))) {
          const button=el('button','template-shortcut');button.type='button';button.append(el('strong','',chat.name),el('small','',chat.jid.endsWith('@lid')?'Identificador privado':phoneLabel(chat.jid.split('@')[0])));
          button.addEventListener('click',()=>{chosen=chat;$('chat-pick-dialog').close();});fragment.append(button);
        }
        if(!fragment.children.length) fragment.append(empty(C.chats().length?'Nenhuma conversa encontrada.':'Conecte o WhatsApp para ver as conversas.'));
        $('chat-pick-list').replaceChildren(fragment);
      };
      $('chat-pick-search').value='';$('chat-pick-search').oninput=render;
      $('chat-pick-dialog').onclose=()=>resolve(chosen);
      render();$('chat-pick-dialog').showModal();
    });
  }
  async function useProduct(product) {
    if(!C.selected()) {const chat=await chooseChat();if(!chat) return;await C.openChat(chat);}
    let file=null;
    if(product.images?.length) {const image=await api('/product-image?id='+product.images[0].id);file=new File([toBytes(image.base64)],'foto.'+(image.mimeType==='image/jpeg'?'jpg':image.mimeType.split('/')[1]),{type:image.mimeType});}
    C.showView('workspace','nav-conversations');C.insertDraft(product.message,file);
    notice('Ficha inserida no editor. Revise e envie.',true);
  }
  const badge=(text,className)=>el('span','pbadge '+className,text);
  function renderCategories() {
    const names=[...new Set(products.map(product=>product.category))].sort((a,b)=>a.localeCompare(b,'pt-BR'));
    if(activeCategory && !names.includes(activeCategory)) activeCategory='';
    const fragment=document.createDocumentFragment();
    for(const name of ['',...names]) {
      const count=name?products.filter(product=>product.category===name).length:products.length;
      const chip=el('button','chip-button'+(name===activeCategory?' active':''),name?`${name} (${count})`:`Todos (${count})`);chip.type='button';chip.setAttribute('aria-pressed',String(name===activeCategory));
      chip.addEventListener('click',()=>{activeCategory=name;renderProducts();});fragment.append(chip);
    }
    $('products-categories').replaceChildren(fragment);
    const options=document.createDocumentFragment();for(const name of names) {const option=el('option');option.value=name;options.append(option);}
    $('product-categories').replaceChildren(options);
  }
  const visibleProducts=()=>{
    const search=normalize($('products-search').value),kind=$('products-kind').value,hide=$('products-hide-inactive').checked;
    return products.filter(product=>(!activeCategory || product.category===activeCategory) && (!kind || product.kind===kind) && (!hide || product.active) && (!search || normalize(`${product.name} ${product.sku} ${product.category} ${product.description}`).includes(search)));
  };
  function renderProducts() {
    renderCategories();
    const list=visibleProducts(),fragment=document.createDocumentFragment();
    $('products-count').textContent=products.length?`${list.length} de ${products.length} ${products.length===1?'item':'itens'}`:'';
    for(const product of list) {
      const card=el('article','product-card'+(product.active?'':' inactive')),photo=el('div','product-photo');photo.append(icon(product.kind==='servico'?'sparkle':'box'));
      thumbnail(product,photo).catch(()=>{});
      const flags=el('div','photo-flags');
      if(product.discountPercent) flags.append(badge(product.discountPercent+'% OFF','off'));
      if(product.kind==='servico') flags.append(badge('Serviço','service'));
      if(!product.active) flags.append(badge('Inativo','muted'));
      photo.append(flags);
      const body=el('div','product-body');
      body.append(el('small','product-category',product.category),el('strong','',product.name));
      const price=el('div','price-row');
      if(product.price===null) price.append(el('span','product-price consult','Sob consulta'));
      else {
        if(product.discountPercent) price.append(el('s','old-price',money(product.price)));
        price.append(el('span','product-price',money(product.finalPrice)));
      }
      body.append(price);
      const tags=el('div','tag-row');
      if(product.freeShipping) tags.append(badge('Frete grátis','ship'));
      if(product.stock!==null) {
        const available=product.available ?? product.stock;
        tags.append(badge(available>0?`Disponível: ${available}`:'Esgotado',available>0?'stock':'out'));
        if(product.reserved) tags.append(badge(`Reservado: ${product.reserved}`,'stock'));
      }
      if(product.warranty) tags.append(badge('Garantia '+product.warranty,'stock'));
      if(tags.children.length) body.append(tags);
      if(product.sku) body.append(el('small','muted','Cód. '+product.sku));
      if(product.description) body.append(el('p','product-description',product.description));
      const actions=el('div','product-actions');
      actions.append(textButton('Usar na conversa','button primary',()=>useProduct(product),'send'),iconButton('copy','Copiar mensagem',async()=>{await navigator.clipboard.writeText(product.message);notice('Mensagem copiada.',true);}),iconButton('edit','Editar',()=>openProduct(product)),iconButton('trash','Excluir',()=>removeProduct(product)));
      if(product.stock!==null) actions.insertBefore(iconButton('lock','Reservar ou vender',()=>openStock(product)),actions.children[2]);
      card.append(photo,body,actions);fragment.append(card);
    }
    if(!list.length) fragment.append(empty(products.length?'Nenhum item corresponde aos filtros.':'Nenhum item ainda. Cadastre um ou importe da base de conhecimento com IA.'));
    $('products-grid').replaceChildren(fragment);
  }
  function renderPanelProducts() {
    const search=normalize($('panel-products-search').value),fragment=document.createDocumentFragment();
    const list=products.filter(product=>product.active && (!search || normalize(`${product.name} ${product.sku} ${product.category}`).includes(search)));
    $('panel-products-count').textContent=products.filter(product=>product.active).length;
    for(const product of list) {
      const button=el('button','template-shortcut');button.type='button';button.title=C.selected()?'Inserir no editor':'Selecione uma conversa para usar este item';button.disabled=!C.selected();
      button.append(el('strong','',product.name),el('small','',(product.price===null?'Sob consulta':money(product.finalPrice))+' · '+product.category));button.addEventListener('click',guard(()=>useProduct(product)));fragment.append(button);
    }
    if(!list.length) fragment.append(empty(products.length?'Nada encontrado.':'Cadastre itens na página Produtos.'));
    $('panel-products').replaceChildren(fragment);
  }

  // Fotos do formulário: existentes (já salvas) e novas (ainda no navegador).
  let photoDraft={existing:[],added:[],removed:[]};
  function renderPhotos() {
    const fragment=document.createDocumentFragment();
    const add=(src,label,onRemove)=>{
      const item=el('div','photo-item'),img=el('img');img.alt=label;if(src) img.src=src;
      const remove=el('button','photo-remove','×');remove.type='button';remove.title='Remover foto';remove.setAttribute('aria-label','Remover foto');remove.addEventListener('click',onRemove);
      item.append(img,remove);fragment.append(item);return img;
    };
    for(const image of photoDraft.existing) {const img=add('', 'Foto salva',()=>{photoDraft.existing=photoDraft.existing.filter(item=>item!==image);photoDraft.removed.push(image.id);renderPhotos();});imageUrl(image).then(url=>{img.src=url;}).catch(()=>{});}
    for(const item of photoDraft.added) add(item.url,item.file.name,()=>{photoDraft.added=photoDraft.added.filter(other=>other!==item);URL.revokeObjectURL(item.url);renderPhotos();});
    $('product-photos').replaceChildren(fragment);
    $('product-add-photo').disabled=photoDraft.existing.length+photoDraft.added.length>=5;
  }
  $('product-add-photo').addEventListener('click',()=>$('product-images').click());
  $('product-images').addEventListener('change',()=>{
    const files=[...$('product-images').files];$('product-images').value='';$('product-error').textContent='';
    for(const file of files) {
      if(photoDraft.existing.length+photoDraft.added.length>=5) {$('product-error').textContent='Use até 5 fotos.';break;}
      if(!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size>3*1024*1024) {$('product-error').textContent=`"${file.name}": use PNG, JPG ou WEBP de até 3 MB.`;continue;}
      photoDraft.added.push({file,url:URL.createObjectURL(file)});
    }
    renderPhotos();
  });
  function openProduct(product=null) {
    editing=product;$('product-title').textContent=product?'Editar item':'Novo item';$('product-error').textContent='';
    const value=(id,data)=>{$(id).value=data===null || data===undefined?'':String(data);};
    value('product-name',product?.name);$('product-kind').value=product?.kind || 'produto';value('product-description',product?.description);value('product-category',product?.category);value('product-sku',product?.sku);
    value('product-price',product?.price!=null?String(product.price).replace('.',','):'');value('product-stock',product?.stock);value('product-discount',product?.discountPercent || '');value('product-warranty',product?.warranty);
    $('product-active').checked=product?product.active:true;$('product-free-shipping').checked=Boolean(product?.freeShipping);
    value('product-weight',product?.weightGrams);value('product-height',product?.heightCm);value('product-width',product?.widthCm);value('product-length',product?.lengthCm);
    photoDraft={existing:[...(product?.images || [])],added:[],removed:[]};renderPhotos();
    $('product-dialog').showModal();
  }
  $('product-form').addEventListener('submit',async event=>{
    event.preventDefault();const button=event.submitter || $('product-form').querySelector('button[type=submit]');button.disabled=true;
    try {
      const input={name:$('product-name').value,kind:$('product-kind').value,description:$('product-description').value,category:$('product-category').value,sku:$('product-sku').value,price:$('product-price').value,stock:$('product-stock').value,discountPercent:$('product-discount').value,warranty:$('product-warranty').value,active:$('product-active').checked,freeShipping:$('product-free-shipping').checked,weightGrams:$('product-weight').value,heightCm:$('product-height').value,widthCm:$('product-width').value,lengthCm:$('product-length').value};
      input.images=await Promise.all(photoDraft.added.map(async item=>({base64:await fileBase64(item.file),mimeType:item.file.type})));
      if(editing) {input.removeImages=photoDraft.removed;await api('/products?id='+editing.id,'PATCH',input,undefined,90000);}
      else await api('/products','POST',input,undefined,90000);
      $('product-dialog').close();await refreshProducts();notice('Item salvo.',true);
    } catch(error) {$('product-error').textContent=error.message;}finally {button.disabled=false;}
  });
  // ---------- Estoque: reserva e venda ----------
  // O servidor confere e desconta numa só operação; aqui só mostramos o resultado e a recusa quando faltar estoque.
  let stockProduct=null;
  function renderStockSummary() {
    const product=products.find(item=>item.id===stockProduct?.id) || stockProduct;
    $('stock-title').textContent=product.name;
    $('stock-summary').textContent=`Em estoque: ${product.stock} · Reservado: ${product.reserved || 0} · Disponível para venda: ${product.available ?? product.stock}`;
  }
  async function renderStockReservations() {
    const {reservations}=await api('/products/reservations'),fragment=document.createDocumentFragment();
    for(const item of reservations.filter(entry=>entry.productId===stockProduct.id)) {
      const row=el('div','stock-reservation'),info=el('div');
      info.append(el('strong','',`${item.quantity} un.${item.note?' · '+item.note:''}`),el('small','muted',' até '+new Date(item.expiresAt).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'})));
      row.append(info,textButton('Confirmar venda','button primary',async()=>{await api('/products/reservations/confirm?id='+item.id,'POST');await afterStockChange('Venda confirmada e estoque descontado.');},'check'),textButton('Liberar','button secondary',async()=>{await api('/products/reservations?id='+item.id,'DELETE');await afterStockChange('Reserva liberada.');}));
      fragment.append(row);
    }
    if(!fragment.children.length) fragment.append(empty('Nenhuma reserva ativa para este item.'));
    $('stock-reservations').replaceChildren(fragment);
  }
  async function afterStockChange(message) {$('stock-error').textContent='';await refreshProducts();renderStockSummary();await renderStockReservations();notice(message,true);}
  async function openStock(product) {
    stockProduct=product;$('stock-error').textContent='';$('stock-quantity').value='1';$('stock-note').value='';
    renderStockSummary();$('stock-reservations').replaceChildren();$('stock-dialog').showModal();await renderStockReservations();
  }
  async function stockAction(kind) {
    $('stock-error').textContent='';const buttons=[$('stock-reserve'),$('stock-sell')];buttons.forEach(button=>{button.disabled=true;});
    try {
      const quantity=$('stock-quantity').value.trim();
      if(kind==='reserve') {await api('/products/reservations','POST',{productId:stockProduct.id,quantity,minutes:$('stock-minutes').value.trim(),note:$('stock-note').value});$('stock-note').value='';await afterStockChange('Unidades reservadas.');}
      else {await api('/products/sell','POST',{productId:stockProduct.id,quantity});await afterStockChange('Venda registrada e estoque descontado.');}
    } catch(error) {$('stock-error').textContent=error.message;await refreshProducts().catch(()=>{});renderStockSummary();}
    finally {buttons.forEach(button=>{button.disabled=false;});}
  }
  $('stock-form').addEventListener('submit',event=>{event.preventDefault();stockAction('reserve');});
  $('stock-sell').addEventListener('click',()=>stockAction('sell'));

  async function removeProduct(product) {
    if(!confirm(`Excluir "${product.name}"?`)) return;
    await api('/products?id='+product.id,'DELETE');await refreshProducts();notice('Item excluído.',true);
  }
  $('product-new').addEventListener('click',()=>openProduct());
  $('products-search').addEventListener('input',renderProducts);
  $('products-kind').addEventListener('change',renderProducts);
  $('products-hide-inactive').addEventListener('change',renderProducts);
  $('panel-products-search').addEventListener('input',renderPanelProducts);
  $('panel-products-manage').addEventListener('click',()=>C.showView('page-products','nav-products'));

  // ---------- Importar produtos da base com IA ----------
  function openImport() {
    $('import-review').hidden=true;$('import-status').textContent='';candidates=[];
    const fragment=document.createDocumentFragment();
    for(const doc of docs) {const label=el('label','check'),box=el('input');box.type='checkbox';box.checked=true;box.value=doc.id;label.append(box,' '+doc.name);fragment.append(label);}
    if(!docs.length) fragment.append(empty('A base está vazia. Envie um catálogo em Base de Conhecimento primeiro.'));
    $('import-docs').replaceChildren(fragment);
    const blocked=!docs.length || !ai?.configured;
    $('import-run').disabled=blocked;
    if(docs.length && !ai?.configured) $('import-status').textContent='Configure o Assistente de IA antes de importar.';
    $('import-dialog').showModal();
  }
  $('product-import').addEventListener('click',guard(async()=>{await Promise.all([refreshKb(),refreshAi()]);openImport();}));
  $('import-run').addEventListener('click',async()=>{
    const ids=[...$('import-docs').children].filter(label=>label.firstElementChild?.checked).map(label=>label.firstElementChild.value);
    if(!ids.length) {$('import-status').textContent='Escolha ao menos um documento.';return;}
    $('import-run').disabled=true;$('import-status').textContent='A IA está lendo os documentos… isso pode levar alguns instantes.';$('import-review').hidden=true;
    try {
      const result=await api('/products/extract','POST',{documentIds:ids},180000);candidates=result.candidates;
      $('import-status').textContent=candidates.length?(result.truncated?'Documento longo: analisei só o início. ':'')+'Revise a lista abaixo.':'A IA não encontrou produtos nesses documentos.';
      renderCandidates();
    } catch(error) {$('import-status').textContent=error.message;}finally {$('import-run').disabled=false;}
  });
  function renderCandidates() {
    const fragment=document.createDocumentFragment();
    for(const candidate of candidates) {
      const row=el('tr'),pick=el('input');pick.type='checkbox';pick.checked=!candidate.existingId;pick.setAttribute('aria-label','Importar '+candidate.name);
      const name=el('input','cell-input');name.value=candidate.name;name.maxLength=120;
      const price=el('input','cell-input narrow');price.value=candidate.price!==null?String(candidate.price).replace('.',','):'';price.inputMode='decimal';
      const category=el('input','cell-input');category.value=candidate.category;category.maxLength=60;category.setAttribute('aria-label','Categoria de '+candidate.name);
      const source=el('td','',candidate.source);if(candidate.existingId) source.append(el('span','badge','Já cadastrado: atualiza'));
      const first=el('td'),second=el('td'),third=el('td'),fourth=el('td');first.append(pick);second.append(name);third.append(category);fourth.append(price);
      row.append(first,second,third,fourth,source);row.collect=()=>pick.checked?{...candidate,name:name.value,price:price.value,category:category.value}:null;fragment.append(row);
    }
    $('import-body').replaceChildren(fragment);$('import-review').hidden=!candidates.length;
    $('import-summary').textContent=`${candidates.length} produto(s) encontrado(s)`;
  }
  $('import-confirm').addEventListener('click',async()=>{
    const items=[...$('import-body').children].map(row=>row.collect()).filter(Boolean);
    if(!items.length) {$('import-status').textContent='Marque ao menos um produto.';return;}
    $('import-confirm').disabled=true;
    try {
      const result=await api('/products/bulk','POST',{items});$('import-dialog').close();await refreshProducts();
      C.showView('page-products','nav-products');notice(`${result.created} produto(s) criado(s) e ${result.updated} atualizado(s).`,true);
    } catch(error) {$('import-status').textContent=error.message;}finally {$('import-confirm').disabled=false;}
  });

  // ---------- Assistente de IA (configuração) ----------
  let localBusy=false,localCheck=0,modelCheck=0;
  const modelCatalogs=new Map();
  function renderModelOptions(models,selected='') {
    const options=document.createDocumentFragment(),seen=new Set();
    for(const item of models || []) {if(!item?.id || seen.has(item.id)) continue;seen.add(item.id);const option=el('option','',item.label===item.id?item.id:`${item.label} · ${item.id}`);option.value=item.id;options.append(option);}
    if(selected && !seen.has(selected)) {const option=el('option','',selected+' (informado)');option.value=selected;options.append(option);}
    const manual=el('option','','Informar outro modelo…');manual.value='__custom__';options.append(manual);
    $('ai-model-select').replaceChildren(options);$('ai-model-select').value=selected || models?.[0]?.id || '__custom__';
    $('ai-model').value=$('ai-model-select').value==='__custom__'?'':$('ai-model-select').value;syncManualModel();
  }
  function syncManualModel() {
    const manual=$('ai-model-select').value==='__custom__';$('ai-model-manual-field').hidden=!manual;$('ai-model').required=manual;
  }
  function invalidateModels() {modelCheck++;$('ai-models-load').disabled=localBusy;}
  function syncKeyHint() {
    const provider=$('ai-provider').value,item=ai.providers[provider],hasKey=item.hasKey ?? (provider===ai.provider && ai.hasKey);
    $('ai-key-hint').textContent=(hasKey?`Chave de ${item.label} salva criptografada no banco local. Cole outra para trocar.`:'Ao salvar, a chave fica criptografada no banco local, protegida pelo seu usuário do Windows.')+' A chave salva nunca volta para a tela.';
    $('ai-clear').hidden=!hasKey;
  }
  function modelCatalogKey() {return JSON.stringify([$('ai-provider').value,$('ai-base').value.trim()]);}
  function showModelHint() {
    const item=ai.providers[$('ai-provider').value];
    $('ai-models-status').textContent=item.key?'Sugestões iniciais. Cole ou use a chave salva e clique em Carregar modelos para consultar sua conta.':'Clique em Carregar modelos para consultar os modelos instalados ou disponíveis nesta API.';
  }
  $('ai-model-select').addEventListener('change',()=>{syncManualModel();if($('ai-model-select').value!=='__custom__') $('ai-model').value=$('ai-model-select').value;else $('ai-model').focus();markLocalChanged();});
  $('ai-models-load').addEventListener('click',async()=>{
    const version=++modelCheck,provider=$('ai-provider').value,catalogKey=modelCatalogKey(),selected=$('ai-model').value.trim();$('ai-models-load').disabled=true;$('ai-models-status').textContent='Carregando modelos…';
    try {
      const result=await api('/ai/models','POST',{provider,baseUrl:$('ai-base').value.trim(),...($('ai-key').value.trim()?{apiKey:$('ai-key').value.trim()}:{})},30000);
      if(version!==modelCheck || provider!==$('ai-provider').value) return;
      const models=result.models || [];modelCatalogs.set(catalogKey,models);renderModelOptions(models,selected);markLocalChanged();
      $('ai-models-status').textContent=models.length?`${models.length} ${models.length===1?'modelo disponível':'modelos disponíveis'}. Escolha um modelo da lista ou informe outro.`:'Nenhum modelo de conversa encontrado. Você pode informar o identificador manualmente.';
    }catch(error) {if(version===modelCheck) $('ai-models-status').textContent=error.message+' As opções atuais foram mantidas; você também pode informar o modelo manualmente.';}
    finally {if(version===modelCheck) $('ai-models-load').disabled=false;}
  });
  for(const id of ['ai-key','ai-base']) $(id).addEventListener('input',()=>{invalidateModels();showModelHint();});
  function showLocalState(state) {
    const cpu=$('ai-local-cpu').checked,ready=state.running && state.loaded && (!cpu || state.executionMode==='cpu'),missing=state.running && !state.modelInstalled;
    const selected=ai?.provider==='ollama' && ai.model===state.model && (ai.ollamaNumGpu===0)===cpu && (!ai.baseUrl || /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):11434(?:\/v1)?\/?$/.test(ai.baseUrl));
    $('ai-local-state').textContent=ready?'Pronta para usar':missing?'Modelo não instalado':state.running?'Ollama ligado':'Desligada';
    $('ai-local-state').dataset.ready=String(ready);
    $('ai-local-description').textContent=ready?`${state.model} carregado ${state.executionMode==='cpu'?'na CPU. As respostas podem ser mais lentas':'neste computador'}. ${selected?'A IA local está pronta para responder.':'Clique em Usar IA local para selecionar este modelo no assistente.'}`:missing?`Instale o modelo ${state.model} no Ollama ou escolha um dos modelos disponíveis: ${state.models.join(', ') || 'nenhum'}.`:state.running?`Clique para carregar ${state.model} e deixá-lo pronto para usar.`:state.installed?'Ollama instalado. Clique para iniciar em segundo plano e carregar o modelo.':'Instale o Ollama neste computador e volte aqui para ligar a IA local.';
    $('ai-local-start').disabled=localBusy || (ready && selected);$('ai-local-start').textContent=ready?(selected?'IA local pronta':'Usar IA local'):'Ligar IA local';
  }
  async function refreshLocalAi() {
    $('ai-local-controls').hidden=$('ai-provider').value!=='ollama';if($('ai-local-controls').hidden || localBusy) return;
    const version=++localCheck,model=$('ai-model').value.trim() || ai.providers.ollama.model,baseUrl=$('ai-base').value.trim();$('ai-local-state').textContent='Verificando…';$('ai-local-refresh').disabled=true;
    try {const state=await api('/ai/local?model='+encodeURIComponent(model)+'&baseUrl='+encodeURIComponent(baseUrl)+'&device='+($('ai-local-cpu').checked?'cpu':'auto'));if(version===localCheck && !localBusy) showLocalState(state);}
    catch(error) {if(version===localCheck && !localBusy) {$('ai-local-state').textContent='Verifique a configuração';$('ai-local-description').textContent=error.message;$('ai-local-start').disabled=false;}}
    finally {if(version===localCheck && !localBusy) $('ai-local-refresh').disabled=false;}
  }
  $('ai-local-refresh').addEventListener('click',refreshLocalAi);
  $('ai-local-start').addEventListener('click',async()=>{
    if(localBusy) return;localBusy=true;localCheck++;invalidateModels();const fields=['ai-provider','ai-model','ai-model-select','ai-models-load','ai-base','ai-key','ai-save','ai-test','ai-clear','ai-local-start','ai-local-refresh','ai-local-cpu'];for(const id of fields) $(id).disabled=true;
    $('ai-local-state').textContent='Preparando…';$('ai-local-state').dataset.ready='false';$('ai-local-start').textContent='Ligando IA local…';$('ai-local-description').textContent='Iniciando o Ollama e carregando o modelo. A primeira carga pode demorar um pouco.';
    let result;
    try {result=await api('/ai/local/start','POST',{model:$('ai-model').value.trim() || ai.providers.ollama.model,baseUrl:$('ai-base').value.trim(),device:$('ai-local-cpu').checked?'cpu':'auto'},180000);ai=result.config;renderAi();renderCounters();$('ai-status').textContent='IA local pronta. Configuração do Ollama salva.';}
    catch(error) {$('ai-local-state').textContent='Não foi possível ligar';$('ai-local-description').textContent=error.message;}
    finally {localBusy=false;for(const id of fields) $(id).disabled=false;if(result) showLocalState(result);else $('ai-local-start').textContent='Tentar ligar IA local';}
  });
  function markLocalChanged() {if(!localBusy) {localCheck++;$('ai-local-refresh').disabled=false;$('ai-local-start').disabled=false;$('ai-local-start').textContent='Ligar IA local';$('ai-local-state').textContent='Configuração alterada';$('ai-local-state').dataset.ready='false';}}
  for(const id of ['ai-model','ai-base','ai-local-cpu']) $(id).addEventListener('input',markLocalChanged);
  function renderAi() {
    if(!ai) return;
    const options=document.createDocumentFragment();
    for(const [id,item] of Object.entries(ai.providers)) {const option=el('option','',item.label);option.value=id;options.append(option);}
    $('ai-provider').replaceChildren(options);$('ai-provider').value=ai.provider;
    invalidateModels();$('ai-embedding').value=ai.embeddingModel || '';$('ai-base').value=ai.baseUrl;$('ai-key').value='';$('ai-local-cpu').checked=ai.ollamaNumGpu===0;
    renderModelOptions(modelCatalogs.get(modelCatalogKey()) || ai.providers[ai.provider].models,ai.model || ai.providers[ai.provider].model);syncProviderHints();showModelHint();
  }
  function syncProviderHints() {
    const item=ai.providers[$('ai-provider').value];
    $('ai-model').placeholder=item.model || 'nome do modelo';$('ai-embedding').placeholder=item.embedding?item.embedding+($('ai-provider').value==='anthropic'?' (Ollama local)':''):'nome do modelo de embeddings';$('ai-base').placeholder=item.baseUrl || 'https://seu-servidor/v1';
    $('ai-key').placeholder=item.key?'Cole a chave para salvar ou trocar':'Opcional para este provedor';
    syncKeyHint();
    refreshLocalAi();
  }
  $('ai-provider').addEventListener('change',()=>{
    const item=ai.providers[$('ai-provider').value];
    invalidateModels();$('ai-key').value='';$('ai-embedding').value='';$('ai-base').value=$('ai-provider').value===ai.provider?ai.baseUrl:'';$('ai-local-cpu').checked=$('ai-provider').value===ai.provider && ai.ollamaNumGpu===0;
    renderModelOptions(modelCatalogs.get(modelCatalogKey()) || item.models,$('ai-provider').value===ai.provider?ai.model || item.model:item.model);syncProviderHints();showModelHint();
  });
  const aiPayload=()=>({provider:$('ai-provider').value,model:$('ai-model').value,embeddingModel:$('ai-embedding').value,baseUrl:$('ai-base').value,...($('ai-key').value.trim()?{apiKey:$('ai-key').value.trim()}:{})});
  for(const type of ['input','change']) $('ai-form').addEventListener(type,()=>{aiEdits++;});
  $('ai-form').addEventListener('submit',async event=>{
    event.preventDefault();$('ai-status').textContent='';
    try {ai=await api('/ai','PUT',aiPayload());renderAi();renderCounters();$('ai-status').textContent=ai.hasKey?'Configuração salva. Chave criptografada no banco local.':'Configuração salva.';refreshBudget();}
    catch(error) {$('ai-status').textContent=error.message;}
  });
  $('ai-test').addEventListener('click',async()=>{
    $('ai-test').disabled=true;$('ai-status').textContent='Testando…';
    try {ai=await api('/ai','PUT',aiPayload());renderAi();renderCounters();const result=await api('/ai/test','POST',{},undefined,120000);$('ai-status').textContent=`Conexão funcionando. Resposta do modelo: "${result.reply}".`;refreshBudget();}
    catch(error) {$('ai-status').textContent=error.message;}finally {$('ai-test').disabled=false;}
  });
  $('ai-clear').addEventListener('click',async()=>{
    if(!confirm('Remover a chave de API salva neste computador?')) return;
    try {ai=await api('/ai/key','DELETE',{provider:$('ai-provider').value});$('ai-key').value='';syncKeyHint();renderCounters();$('ai-status').textContent='Chave removida.';}catch(error) {$('ai-status').textContent=error.message;}
  });

  // ---------- Limite de gastos da API ----------
  let budget=null,budgetEdits=0;
  const budgetMoney=(value,currency)=>new Intl.NumberFormat('pt-BR',{style:'currency',currency,minimumFractionDigits:2,maximumFractionDigits:value>0 && value<1?4:2}).format(value || 0);
  const budgetCount=value=>new Intl.NumberFormat('pt-BR').format(value || 0);
  const numberOrNull=id=>{const raw=$(id).value.trim().replace(',','.');return raw===''?null:Number(raw);};
  function renderBudget({keepFields=false}={}) {
    if(!budget) return;
    const b=budget,limit=b.limit>0?b.limit:0,ratio=limit?Math.min(1,b.spent/limit):0;
    $('budget-spent').textContent=budgetMoney(b.spent,b.currency);
    $('budget-of').textContent=limit?`de ${budgetMoney(limit,b.currency)} em ${b.period.split('-').reverse().join('/')}${b.enabled?'':' · limite desativado'}`:`gastos em ${b.period.split('-').reverse().join('/')} · sem limite definido`;
    $('budget-progress').value=ratio;$('budget-progress').hidden=!limit;
    $('budget-progress').parentElement.dataset.state=b.reached?'over':ratio>=.8?'warn':'ok';
    $('budget-detail').textContent=`${budgetCount(b.calls)} chamada(s) · ${budgetCount(b.inputTokens)} tokens de entrada · ${budgetCount(b.outputTokens)} de saída`+(b.currency==='BRL'?` · US$ ${b.spentUsd.toFixed(4)}`:'')+(b.blocked?` · ${budgetCount(b.blocked)} chamada(s) bloqueada(s) pelo limite`:'')+(b.reached?' · Limite atingido: a IA paga está pausada até o próximo mês.':'');
    if(keepFields) return;
    $('budget-enabled').checked=b.enabled;$('budget-limit').value=b.limit || '';$('budget-currency').value=b.currency;$('budget-rate').value=b.rate;
    $('budget-rate-field').hidden=b.currency!=='BRL';
    $('budget-model').textContent=b.model.key.endsWith(':')?'· nenhum modelo salvo':'· '+b.model.key.replace(':',' › ');
    $('budget-prices').disabled=b.free;
    $('budget-price-input').value=b.model.price?.input ?? '';$('budget-price-output').value=b.model.price?.output ?? '';
    $('budget-embedding-field').hidden=!b.embedding || b.embedding.free;
    if(b.embedding && !b.embedding.free) {$('budget-price-embedding').value=b.embedding.price?.input ?? '';$('budget-embedding-model').textContent=b.embedding.key.replace(':',' › ');}
    $('budget-price-hint').textContent=b.free?'A IA local (Ollama) roda neste computador e não tem custo de API.':b.model.price?(b.model.custom?'Preço informado por você. Confira na página de preços do provedor.':'Preço sugerido para este modelo. Confira na página de preços do provedor.'):'Informe o preço deste modelo: sem ele, a central não consegue calcular o gasto e bloqueia a IA paga enquanto o limite estiver ativo.';
  }
  async function refreshBudget() {const edits=budgetEdits;try {budget=await api('/ai/budget');renderBudget({keepFields:edits!==budgetEdits});}catch(error) {$('budget-status').textContent=error.message;}}
  for(const type of ['input','change']) $('budget-form').addEventListener(type,()=>{budgetEdits++;});
  $('budget-currency').addEventListener('change',()=>{$('budget-rate-field').hidden=$('budget-currency').value!=='BRL';});
  $('budget-form').addEventListener('submit',async event=>{
    event.preventDefault();$('budget-status').textContent='';
    const input={enabled:$('budget-enabled').checked,limit:numberOrNull('budget-limit') ?? 0,currency:$('budget-currency').value,rate:numberOrNull('budget-rate') ?? budget?.rate ?? 5.5},prices={};
    if(budget && !budget.free && !budget.model.key.endsWith(':')) {
      const priceIn=numberOrNull('budget-price-input'),priceOut=numberOrNull('budget-price-output');
      if(priceIn!==null || priceOut!==null) prices[budget.model.key]={input:priceIn ?? 0,output:priceOut ?? 0};
    }
    if(budget?.embedding && !budget.embedding.free) {const value=numberOrNull('budget-price-embedding');if(value!==null) prices[budget.embedding.key]={input:value,output:0};}
    if(Object.keys(prices).length) input.prices=prices;
    $('budget-save').disabled=true;
    try {budget=await api('/ai/budget','PUT',input);budgetEdits++;renderBudget();$('budget-status').textContent=budget.enabled?'Limite salvo e ativo.':'Configuração salva. O limite está desativado.';}
    catch(error) {$('budget-status').textContent=error.message;}finally {$('budget-save').disabled=false;}
  });
  $('budget-reset').addEventListener('click',async()=>{
    if(!confirm('Zerar o contador de gastos deste mês? O histórico de uso do mês será perdido.')) return;
    try {budget=await api('/ai/budget/reset','POST',{});renderBudget({keepFields:true});$('budget-status').textContent='Contador zerado.';}catch(error) {$('budget-status').textContent=error.message;}
  });

  // ---------- Contatos (CRM) ----------
  // Contatos: agenda do WhatsApp e conversas, vindos do servidor em páginas de 200 (listas grandes não travam a tela).
  let contactRows=[],contactsVersion=0,contactsFetchedAt=0,contactsTimer=null;
  function listedContacts() {return contactRows;}
  const contactPhoneLabel=row=>row.phone?phoneLabel(row.phone):row.jid.endsWith('@lid')?'Identificador privado':phoneLabel(row.jid.split('@')[0]);
  async function loadContacts({more=false}={}) {
    const params=new URLSearchParams({limit:'200',offset:String(more?contactRows.length:0)}),search=$('contacts-search').value.trim(),status=$('contacts-status').value;
    if(search) params.set('search',search);if(status) params.set('status',status);
    const version=++contactsVersion,result=await api('/contacts?'+params);if(version!==contactsVersion) return;
    contactRows=more?[...contactRows,...result.contacts]:result.contacts;contactsFetchedAt=Date.now();drawContacts(result);
  }
  function renderContacts() {loadContacts().catch(error=>notice(error.message));}
  function drawContacts(result) {
    const fragment=document.createDocumentFragment();
    for(const row of contactRows) {
      const tr=el('tr','clickable'),who=el('td','doc-name'),open=el('button','link-button',row.name);open.type='button';
      open.addEventListener('click',()=>C.openChat(C.chats().find(chat=>chat.jid===row.jid || (row.aliasJids || []).includes(chat.jid)) || {...row,unread:0}));
      who.append(el('span','avatar',initials(row.name)),open);
      const labels=el('td','labels');for(const label of row.labels || []) labels.append(el('span','chip',label));
      const mode=el('select','cell-input narrow');mode.setAttribute('aria-label','IA para '+row.name);for(const [value,text] of Object.entries(MODE_LABEL)) {const option=el('option','',text);option.value=value;mode.append(option);}mode.value=row.aiMode || 'off';
      mode.addEventListener('change',guard(async()=>{try {await setMode(row,mode.value);notice('IA de '+row.name+': '+MODE_LABEL[mode.value]+'.',true);}catch(error) {mode.value=row.aiMode || 'off';throw error;}}));
      const modeCell=el('td');modeCell.append(mode);
      tr.append(who,el('td','',contactPhoneLabel(row)),labels,el('td','',statuses[row.status] || statuses.open),modeCell,el('td','',String(row.notesCount ?? (row.notes || []).length)),el('td','',row.hasChat?(C.previewText?.(row.lastMessage) || '—'):'Sem conversa'));
      fragment.append(tr);
    }
    if(!contactRows.length) {const tr=el('tr'),cell=el('td','empty-cell',$('contacts-search').value.trim() || $('contacts-status').value?'Nenhum contato corresponde aos filtros.':'Os contatos aparecem aqui quando o WhatsApp sincroniza a agenda e as conversas.');cell.colSpan=7;tr.append(cell);fragment.append(tr);}
    $('contacts-body').replaceChildren(fragment);
    $('contacts-count').textContent=`${result.total} contato(s) · ${result.withChat} com conversa`+(contactRows.length<result.total?` · mostrando ${contactRows.length}`:'');
    $('contacts-more').hidden=contactRows.length>=result.total;
  }
  const scheduleContacts=()=>{clearTimeout(contactsTimer);contactsTimer=setTimeout(renderContacts,250);};
  $('contacts-search').addEventListener('input',scheduleContacts);$('contacts-status').addEventListener('change',renderContacts);
  $('contacts-more').addEventListener('click',guard(async()=>{$('contacts-more').disabled=true;try {await loadContacts({more:true});}finally {$('contacts-more').disabled=false;}}));

  // ---------- Busca global ----------
  function renderSearch() {
    const query=normalize($('global-search').value.trim()),box=$('global-results');
    if(query.length<2) {box.hidden=true;box.replaceChildren();return;}
    const fragment=document.createDocumentFragment();
    const group=(title,items)=>{if(!items.length) return;fragment.append(el('h4','',title));for(const item of items) {const button=el('button','result');button.type='button';button.append(el('strong','',item.title),el('small','',item.detail));button.addEventListener('click',()=>{box.hidden=true;$('global-search').value='';$('global-search-dialog')?.close();item.open();});fragment.append(button);}};
    group('Conversas',C.chats().filter(chat=>normalize(`${chat.name} ${chat.jid} ${(chat.labels || []).join(' ')}`).includes(query)).slice(0,5).map(chat=>({title:chat.name,detail:chat.jid.endsWith('@lid')?'Identificador privado':phoneLabel(chat.jid.split('@')[0]),open:()=>C.openChat(chat)})));
    group('Produtos',products.filter(product=>normalize(`${product.name} ${product.sku} ${product.category}`).includes(query)).slice(0,5).map(product=>({title:product.name,detail:money(product.price),open:()=>{$('products-search').value=product.name;C.showView('page-products','nav-products');}})));
    group('Documentos',docs.filter(doc=>normalize(doc.name).includes(query)).slice(0,5).map(doc=>({title:doc.name,detail:bytes(doc.size),open:()=>{C.showView('page-knowledge','nav-knowledge');guard(viewDoc)(doc);}})));
    if(!fragment.children.length) fragment.append(el('p','empty-note','Nada encontrado.'));
    box.replaceChildren(fragment);box.hidden=false;
  }
  $('global-search').addEventListener('input',renderSearch);
  function openGlobalSearch() {$('global-search-dialog').showModal();$('global-search').focus();renderSearch();}
  $('global-search-open').addEventListener('click',openGlobalSearch);
  document.addEventListener('keydown',event=>{if((event.ctrlKey || event.metaKey) && event.key.toLowerCase()==='k') {event.preventDefault();openGlobalSearch();}});
  $('global-search').addEventListener('keydown',event=>{if(event.key==='Escape') {$('global-results').hidden=true;}});
  document.addEventListener('click',event=>{if(!event.target.closest?.('.global-search')) $('global-results').hidden=true;});

  // ---------- Atendimento automático, regras e classificação de contatos ----------
  let assistant=null,rulesDraft=[],audienceSelect=null,audienceSave=null,modeSelect=null;
  const MODE_LABEL={off:'Desligada',draft:'Rascunho',auto:'Automática'};
  const ACTION_LABEL={draft:'Rascunho preparado',sent:'Resposta enviada',handoff:'Chamou atendente',error:'Erro',unanswered:'Sem resposta · responda manualmente'};
  const AUDIENCE_LABEL={classified:'Apenas contatos classificados',all:'Todos os contatos',new:'Apenas conversas novas'};
  const AUDIENCE_HINT={
    classified:'A IA prepara rascunhos ou responde conforme a classificação de cada contato. Respostas automáticas exigem a chave geral ligada.',
    all:'Com a chave geral ligada, a IA atende todos os contatos individuais, inclusive quem já conversou com você. Contatos em “Desligada”, em rascunho ou com automações pausadas mantêm sua escolha.',
    new:'Com a chave geral ligada, a IA atende conversas iniciadas depois da ativação, sem histórico anterior. Contatos admitidos continuam atendidos nas próximas mensagens, sem histórico anterior de mensagens recebidas ou enviadas. Estar salvo na agenda não define se um contato é novo. Contatos em “Desligada”, em rascunho ou com automações pausadas mantêm sua escolha.'
  };
  const DEFAULT_MODE_HINT={auto:'A IA responde sozinha (contatos classificados seguem o modo de cada um).',draft:'A IA fica ligada, mas não envia nada: deixa o rascunho no editor de cada conversa e você decide se envia. Vale também para contatos em “Automática”.'};
  function renderAudienceHint() {
    if(!audienceSelect) return;$('assistant-audience-hint').textContent=AUDIENCE_HINT[audienceSelect.value] || AUDIENCE_HINT.classified;
    if(modeSelect) $('assistant-default-mode-hint').textContent=DEFAULT_MODE_HINT[modeSelect.value];
  }
  function buildAudienceControls() {
    const anchor=$('assistant-summary');if(!anchor?.parentNode) return;
    const box=el('div','assistant-audience-controls'),label=el('label','field','Quem a IA pode atender?');
    audienceSelect=el('select');audienceSelect.id='assistant-audience';audienceSelect.setAttribute('aria-describedby','assistant-audience-hint');
    for(const [value,text] of Object.entries(AUDIENCE_LABEL)) {const option=el('option','',text);option.value=value;audienceSelect.append(option);}
    audienceSelect.value='classified';audienceSelect.addEventListener('change',renderAudienceHint);label.append(audienceSelect);
    const hint=el('p','muted');hint.id='assistant-audience-hint';
    const modeLabel=el('label','field','A IA envia sozinha ou só deixa rascunho?');modeSelect=el('select');modeSelect.id='assistant-default-mode';
    for(const [value,text] of [['auto','Responde sozinha'],['draft','Só rascunho: você decide se envia']]) {const option=el('option','',text);option.value=value;modeSelect.append(option);}
    modeSelect.addEventListener('change',renderAudienceHint);modeLabel.append(modeSelect);const modeHint=el('p','muted');modeHint.id='assistant-default-mode-hint';
    audienceSave=textButton('Salvar público e modo','button secondary',async()=>{
      if(!assistant || audienceSave.disabled) return;
      audienceSave.disabled=true;const audience=audienceSelect.value;$('assistant-audience-status').textContent='Salvando público…';
      try {assistant=await api('/assistant','PUT',{audience,defaultMode:modeSelect.value});renderAssistant();$('assistant-audience-status').textContent='Público salvo.'+(assistant.enabled?' Vale para as próximas mensagens.':' A chave geral continua desligada.');}
      catch(error) {$('assistant-audience-status').textContent=error.message;}
      finally {audienceSave.disabled=false;}
    });audienceSave.id='assistant-audience-save';
    const status=el('p','form-status assistant-audience-status');status.id='assistant-audience-status';status.setAttribute('role','status');
    box.append(label,hint,modeLabel,modeHint,audienceSave,status);anchor.parentNode.insertBefore(box,anchor);renderAudienceHint();
  }
  buildAudienceControls();
  // ---------- Como a IA responde: de onde tira a resposta, quantas mensagens lê e o tom ----------
  const SOURCE_HINT={
    base:'A IA lê as últimas mensagens da conversa e consulta a Base de Conhecimento e o catálogo para dados do negócio.',
    conversation:'A IA lê só as últimas mensagens da conversa, sem consultar a base nem o catálogo. O que não foi dito na conversa ela passa para um atendente, em vez de inventar.'
  };
  const TONE_HINT={formal:'Suporte profissional: educado, claro, sem gírias nem emojis.',natural:'Como uma pessoa no WhatsApp: frases curtas, sem “Prezado” nem cara de robô, no máximo um emoji.',pessoal:'Conta pessoal: a IA escreve como você falando com amigos e família, em primeira pessoa. Não usa catálogo, base nem as regras da empresa.'};
  function renderStyleHint() {
    const personal=$('assistant-tone').value==='pessoal';
    $('assistant-source').disabled=personal;
    $('assistant-style-hint').textContent=(personal?'':SOURCE_HINT[$('assistant-source').value]+' ')+TONE_HINT[$('assistant-tone').value];
  }
  function buildStyleControls() {
    const anchor=$('assistant-summary');if(!anchor?.parentNode) return;
    const box=el('div','assistant-audience-controls assistant-style-controls'),options=(id,items)=>{const select=el('select');select.id=id;for(const [value,text] of items) {const option=el('option','',text);option.value=value;select.append(option);}select.addEventListener('change',renderStyleHint);return select;};
    const source=el('label','field','De onde a IA tira as respostas?'),tone=el('label','field','Tom das respostas'),history=el('label','field','Mensagens recentes que a IA lê');
    source.append(options('assistant-source',[['base','Base de conhecimento + conversa'],['conversation','Só a conversa, sem consultar a base']]));
    tone.append(options('assistant-tone',[['formal','Profissional (suporte)'],['natural','Natural, sem formalidade'],['pessoal','Pessoal (amigos e família)']]));
    const count=el('input');count.id='assistant-history';count.type='number';count.min=2;count.max=30;count.step=1;count.value=14;history.append(count);
    // Jeito de escrever: instruções livres desta conta (apelidos, assinatura, expressões, o que evitar).
    const style=el('label','field','Jeito de escrever desta conta (opcional)'),styleText=el('textarea');styleText.id='assistant-style-text';styleText.rows=3;styleText.maxLength=1500;
    styleText.placeholder='Ex.: Chamo os amigos de "mano", uso "kkk" e não uso emoji. / Ex.: Assine como "Equipe de Suporte" e trate todos por "você".';styleText.setAttribute('aria-label','Jeito de escrever desta conta');style.append(styleText);
    const hint=el('p','muted');hint.id='assistant-style-hint';
    const save=textButton('Salvar jeito de responder','button secondary',async()=>{
      if(!assistant || save.disabled) return;
      save.disabled=true;$('assistant-style-status').textContent='Salvando…';
      try {assistant=await api('/assistant','PUT',{source:$('assistant-source').value,tone:$('assistant-tone').value,history:Number($('assistant-history').value),style:$('assistant-style-text').value});renderAssistant();$('assistant-style-status').textContent='Salvo para esta conta. Vale para as próximas respostas e sugestões.';}
      catch(error) {$('assistant-style-status').textContent=error.message;}
      finally {save.disabled=false;}
    });save.id='assistant-style-save';
    const status=el('p','form-status');status.id='assistant-style-status';status.setAttribute('role','status');
    box.append(source,history,tone,style,hint,save,status);anchor.parentNode.insertBefore(box,anchor);renderStyleHint();
  }
  buildStyleControls();
  async function refreshAssistant() {assistant=await api('/assistant');rulesDraft=assistant.rules.map(rule=>({...rule}));renderAssistant();}
  function renderRules() {
    const fragment=document.createDocumentFragment();
    rulesDraft.forEach((rule,index)=>{
      const card=el('div','rule-card'+(rule.enabled?'':' off')),head=el('div','rule-head');
      const title=el('input','cell-input');title.value=rule.title;title.maxLength=80;title.setAttribute('aria-label','Título da regra');title.addEventListener('input',()=>{rule.title=title.value;});
      const enabled=el('label','check'),box=el('input');box.type='checkbox';box.checked=rule.enabled;box.addEventListener('change',()=>{rule.enabled=box.checked;card.classList.toggle('off',!rule.enabled);});enabled.append(box,' Ativa');
      const remove=iconButton('trash','Remover regra',()=>{rulesDraft.splice(index,1);renderRules();});
      head.append(title,enabled,remove);
      const text=el('textarea');text.rows=3;text.maxLength=1500;text.value=rule.text;text.setAttribute('aria-label','Texto da regra');text.addEventListener('input',()=>{rule.text=text.value;});
      card.append(head,text);fragment.append(card);
    });
    if(!rulesDraft.length) fragment.append(empty('Nenhuma regra. A IA responderá só com o catálogo e a base.'));
    $('rules-list').replaceChildren(fragment);
  }
  function renderAssistant() {
    if(!assistant) return;
    $('assistant-enabled').checked=assistant.enabled;
    if(audienceSelect) {audienceSelect.value=assistant.audience || 'classified';if(modeSelect) modeSelect.value=assistant.defaultMode || 'auto';renderAudienceHint();}
    if($('assistant-source')) {$('assistant-source').value=assistant.source || 'base';$('assistant-tone').value=assistant.tone || 'formal';$('assistant-history').value=assistant.history || 14;$('assistant-style-text').value=assistant.style || '';renderStyleHint();}
    $('assistant-summary').textContent=`Público: ${AUDIENCE_LABEL[assistant.audience || 'classified']}${assistant.defaultMode==='draft'?' · só rascunho, nada é enviado sozinho':''}. Contatos em rascunho: ${assistant.counts.draft} · classificados em automático: ${assistant.counts.auto}.`+(assistant.ai?'':' Configure a IA acima para usar.')+(assistant.load?.conversations?` Agora: ${assistant.load.conversations} conversa(s) em atendimento pela IA, ${assistant.load.ai.waiting} aguardando vaga.`:'')+(assistant.counts.unanswered?` ${assistant.counts.unanswered} conversa(s) com a etiqueta “Sem resposta”.`:'');
    const names=new Map(C.chats().map(chat=>[chat.jid,chat.name])),fragment=document.createDocumentFragment();
    for(const entry of assistant.log) {
      const row=el('li','log-row'),who=names.get(entry.jid) || phoneLabel(entry.jid.split('@')[0]);
      row.append(el('b','',`${ACTION_LABEL[entry.action] || entry.action} · ${who}`),el('small','muted',`${dateTime(entry.at)} — ${entry.detail || ''}`));fragment.append(row);
    }
    if(!assistant.log.length) fragment.append(el('li','muted','Ainda sem atividade.'));
    $('assistant-log').replaceChildren(fragment);
    renderRules();
  }
  $('assistant-enabled').addEventListener('change',async()=>{
    const wanted=$('assistant-enabled').checked;
    const audience=assistant?.audience || 'classified',target=audience==='all'?'todos os contatos individuais':audience==='new'?'conversas novas sem histórico anterior e suas próximas mensagens':'apenas aos contatos marcados como “Automática”';
    const draftOnly=assistant?.defaultMode==='draft';
    if(wanted && !confirm(draftOnly?'Ligar a IA? Ela vai preparar rascunhos para '+target+'. Nada é enviado sem você.':'Ligar as respostas automáticas? A IA passará a responder sozinha, pelo seu WhatsApp, a '+target+'. Contatos em “Desligada”, em rascunho ou com automações pausadas mantêm sua escolha.')) {$('assistant-enabled').checked=false;return;}
    try {assistant=await api('/assistant','PUT',{enabled:wanted});renderAssistant();$('assistant-status').textContent=wanted?'Respostas automáticas ligadas.':'Respostas automáticas desligadas: contatos em "Automática" passam a receber só rascunho.';}
    catch(error) {$('assistant-enabled').checked=!wanted;$('assistant-status').textContent=error.message;}
  });
  $('rule-add').addEventListener('click',()=>{rulesDraft.push({id:'',title:'Nova regra',text:'',enabled:true});renderRules();});
  $('rules-save').addEventListener('click',async()=>{
    $('rules-save').disabled=true;
    try {assistant=await api('/assistant','PUT',{rules:rulesDraft});rulesDraft=assistant.rules.map(rule=>({...rule}));renderAssistant();$('rules-status').textContent='Regras salvas. Valem para as próximas respostas.';}
    catch(error) {$('rules-status').textContent=error.message;}finally {$('rules-save').disabled=false;}
  });

  // Rascunho preparado pela IA entra no editor ao abrir a conversa (ou quando chega com ela aberta), só se o editor estiver vazio.
  const insertedDrafts=new Set();
  function applyDraft() {
    const selected=C.selected();if(!selected) return;
    const chat=C.chats().find(item=>item.jid===selected.jid),draft=chat?.aiDraft,last=chat?.lastMessage;
    if(!draft || !last || last.fromMe || draft.messageId!==last.id || insertedDrafts.has(selected.jid+draft.messageId) || $('message-text').value.trim()) return;
    insertedDrafts.add(selected.jid+draft.messageId);C.insertDraft(draft.text);rememberSuggestion(selected.jid,draft.text,draft.messageId);
    notice('Rascunho da IA pronto no editor. Revise e envie, ou clique em Nova sugestão para outra resposta.',true);
  }
  // Sugestões da IA por conversa: a que está no editor e as que o atendente já descartou pedindo outra.
  // Um novo clique troca a sugestão do editor por uma resposta diferente; nada é enviado sem o atendente.
  const suggestions=new Map();
  function rememberSuggestion(jid,text,lastId) {
    const state=suggestions.get(jid);
    const previous=state && state.lastId===lastId?[...state.previous,...(state.current?[state.current]:[])].slice(-5):[];
    suggestions.set(jid,{current:$('message-text').value,lastId,previous});renderSuggestButton();
  }
  // O botão vira "Nova sugestão" enquanto o editor tem exatamente a sugestão da IA.
  function renderSuggestButton() {
    const selected=C.selected(),state=selected && suggestions.get(selected.jid),fresh=Boolean(state?.current && $('message-text').value===state.current);
    const label=[...($('ai-suggest').childNodes || [])].find(node=>node.nodeType===3);
    if(label) label.textContent=fresh?'Nova sugestão':'Sugerir com IA';
    $('ai-suggest').title=fresh?'Troca a sugestão do editor por outra resposta da IA, diferente das anteriores. Nada é enviado.':'A IA considera as mensagens recentes desta conversa, o catálogo e a base. A sugestão fica no editor e você decide se envia.';
  }
  C.hooks.open.push(applyDraft);C.hooks.sync.push(applyDraft);C.hooks.open.push(renderSuggestButton);C.hooks.sync.push(renderSuggestButton);
  $('message-text').addEventListener('input',renderSuggestButton);
  $('ai-suggest').addEventListener('click',guard(async()=>{
    const selected=C.selected();if(!selected) {notice('Abra uma conversa primeiro.');return;}
    const state=suggestions.get(selected.jid),typed=$('message-text').value,replacing=Boolean(state?.current && typed===state.current);
    // Texto escrito ou editado pelo atendente só é trocado com confirmação.
    if(typed.trim() && !replacing && !confirm('Trocar o texto do editor por uma sugestão da IA? O que você escreveu será substituído.')) return;
    const avoid=state?[...state.previous,...(state.current?[state.current]:[])].slice(-5):[];
    const snapshot=C.contextSnapshot?.(),originalText=$('message-text').value;
    $('ai-suggest').disabled=true;notice(avoid.length?'A IA está escrevendo outra resposta…':'A IA está lendo as mensagens recentes da conversa…');
    try {
      const result=await api('/assistant/draft','POST',{jid:selected.jid,...(avoid.length?{avoid}:{})},180000),current=C.contextSnapshot?.();
      if(C.selected()?.jid!==selected.jid || $('message-text').value!==originalText || (snapshot && current && (current.selection!==snapshot.selection || current.revision!==snapshot.revision || current.lastMessageId!==snapshot.lastMessageId)) || (result.contextLastId && current?.lastTextId && result.contextLastId!==current.lastTextId)) {notice('A conversa ou o rascunho mudou. Clique em Sugerir com IA para gerar uma sugestão atualizada.');return;}
      if(result.handoff) {notice(result.guard?'Sugestão retida: '+result.guard+'. Escreva a resposta ou peça outra.':'A IA não encontrou uma resposta segura. Escreva a resposta ou peça outra.');return;}
      if(!result.text) {notice('A IA não gerou uma resposta.');return;}
      // Se o contexto mudou (nova mensagem do cliente), as sugestões descartadas deixam de valer.
      if(state && state.lastId!==result.contextLastId) suggestions.delete(selected.jid);
      C.setDraftText(result.text);$('message-text').focus();rememberSuggestion(selected.jid,result.text,result.contextLastId);
      notice(result.repeated?'A IA repetiu uma sugestão anterior. Edite o texto ou peça outra.':'Sugestão no editor. Revise e envie, ou clique em Nova sugestão para outra resposta.',true);
    } finally {$('ai-suggest').disabled=false;}
  }));

  // Classificação na página Contatos: um contato por vez ou todos os listados.
  async function setMode(chat,mode) {const detail=await api('/contact?jid='+encodeURIComponent(chat.jid),'PATCH',{aiMode:mode});Object.assign(chat,detail,{archived:chat.archived});}
  $('contacts-bulk-apply').addEventListener('click',guard(async()=>{
    const mode=$('contacts-bulk').value,list=listedContacts();
    if(!mode) {notice('Escolha o modo de IA para aplicar.');return;}
    if(!list.length) {notice('Nenhum contato listado.');return;}
    if(!confirm(`Definir IA "${MODE_LABEL[mode]}" para ${list.length} contato(s) listado(s)?`+(mode==='auto'?'\nA IA responderá sozinha quando a chave de respostas automáticas estiver ligada.':''))) return;
    await api('/assistant/classify','POST',{jids:list.map(chat=>chat.jid),aiMode:mode});
    for(const chat of list) {chat.aiMode=mode;const listed=C.chats().find(item=>item.jid===chat.jid);if(listed) listed.aiMode=mode;}
    renderContacts();notice(`${list.length} contato(s) atualizado(s).`,true);
  }));

  // ---------- Parecer humano nas respostas automáticas ----------
  const HUMAN_FIELDS={'human-read-min':'readMinSeconds','human-read-max':'readMaxSeconds','human-ms-min':'typingMinMsPerChar','human-ms-max':'typingMaxMsPerChar','human-max':'maxTypingSeconds'};
  const humanForm=()=>({typing:$('human-typing').checked,randomDelay:$('human-random').checked,...Object.fromEntries(Object.entries(HUMAN_FIELDS).map(([id,key])=>[key,$(id).value]))});
  function humanExample() {
    const config=humanForm(),chars=200;
    const wait=config.randomDelay?`espera de ${config.readMinSeconds} a ${config.readMaxSeconds} s`:'sem espera',typing=config.typing?`mostra "digitando…" por ${Math.min(config.maxTypingSeconds,Math.round(chars*config.typingMinMsPerChar/1000))} a ${Math.min(config.maxTypingSeconds,Math.round(chars*config.typingMaxMsPerChar/1000))} s`:'não mostra "digitando…"';
    $('human-example').textContent=`Exemplo: numa resposta de ${chars} letras a central ${wait}, ${typing} e então envia.`;
  }
  async function refreshHuman() {
    const config=await api('/humanize');
    $('human-typing').checked=config.typing;$('human-random').checked=config.randomDelay;
    for(const [id,key] of Object.entries(HUMAN_FIELDS)) $(id).value=config[key];
    humanExample();
  }
  for(const id of ['human-typing','human-random',...Object.keys(HUMAN_FIELDS)]) $(id).addEventListener('input',humanExample);
  $('human-save').addEventListener('click',async()=>{
    $('human-save').disabled=true;
    try {await api('/humanize','PUT',humanForm());await refreshHuman();$('human-status').textContent='Salvo. Vale para as próximas respostas automáticas.';}
    catch(error) {$('human-status').textContent=error.message;}finally {$('human-save').disabled=false;}
  });

  // ---------- Navegação ----------
  for(const [id,page] of [['nav-contacts','page-contacts'],['nav-knowledge','page-knowledge'],['nav-products','page-products'],['nav-ai','page-ai']]) $(id).addEventListener('click',()=>C.showView(page,id));
  $('metric-products-button').addEventListener('click',()=>C.showView('page-products','nav-products'));
  $('metric-docs-button').addEventListener('click',()=>C.showView('page-knowledge','nav-knowledge'));
  C.hooks.view.push(name=>{
    view=name;
    if(name==='page-knowledge') guard(refreshKb)();
    if(name==='page-products') guard(refreshProducts)();
    if(name==='page-ai') {guard(refreshAi)();guard(refreshBudget)();guard(refreshAssistant)();guard(refreshHuman)();}
    if(name==='page-contacts') renderContacts();
  });
  C.hooks.sync.push(()=>{if(view==='page-contacts' && Date.now()-contactsFetchedAt>15_000) renderContacts();});
  C.hooks.sync.push(()=>{if(Date.now()-healthAt>=30_000) refreshHealth().catch(()=>{});});
  C.hooks.select.push(renderPanelProducts);

  // Carga inicial silenciosa: alimenta contadores e a busca sem interromper o uso.
  Promise.allSettled([api('/kb').then(result=>{docs=result.documents;}),api('/products').then(result=>{products=result.products;}),api('/ai').then(result=>{ai=result;}),refreshHealth()]).then(()=>{renderCounters();renderKb();renderProducts();renderPanelProducts();renderAi();});
})();
