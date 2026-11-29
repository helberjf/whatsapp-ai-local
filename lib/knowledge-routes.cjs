const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {ApiError}=require('./evolution.cjs');
const {createStore}=require('./store.cjs');
const {createBlobStore}=require('./database.cjs');
const {createAi}=require('./ai.cjs');
const {createEmbeddingIndex,RELIABILITY}=require('./embeddings.cjs');
const faq=require('./faq.cjs');
const knowledge=require('./knowledge.cjs');
const products=require('./products.cjs');
const stock=require('./stock.cjs');
const core=require('./assistant-core.cjs');
const guard=require('./answer-guard.cjs');

const MAX_DOCS=60,MAX_FILE=10*1024*1024,MAX_IMAGE=3*1024*1024,MAX_IMAGES=5;
const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const IMAGE_TYPES={'image/png':[0x89,0x50,0x4e,0x47],'image/jpeg':[0xff,0xd8,0xff],'image/webp':[0x52,0x49,0x46,0x46]};

function decodeBase64(value,max,message) {
  const clean=typeof value==='string'?value.replace(/^data:[^,]*,/,'').replace(/\s/g,''):'';
  if(!clean || !/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) throw new ApiError(message,422);
  const buffer=Buffer.from(clean,'base64');
  if(buffer.length>max) throw new ApiError(message,413);
  return buffer;
}
const idParam=(url,label='Item')=>{const id=url.searchParams.get('id');if(!ID.test(id || '')) throw new ApiError(label+' inválido.',422);return id;};
const sha=value=>createHash('sha256').update(value).digest('hex');

// Base de conhecimento, produtos e configuração de IA. Devolve {status,body} ou undefined para rotas de outro módulo.
// options.knowledgeDir: pasta cujos arquivos entram na base automaticamente; options.catalogFile: catálogo inicial de produtos.
function createKnowledgeRoutes(directory,fetchImpl,options={}) {
  // Em produção as fábricas gravam no PostgreSQL; nos testes e na demo, no data/central.sqlite.
  const storeFactory=options.storeFactory || createStore,blobFactory=options.blobFactory || ((name,settings)=>createBlobStore(directory,name,settings));
  const kbStore=storeFactory(directory,{file:'knowledge.json',initial:{documents:[],skipped:[]}});
  const productStore=storeFactory(directory,{file:'produtos.json',initial:{products:[],seeded:false}});
  const ai=createAi(directory,fetchImpl,{credentials:options.credentials,onChange:()=>embeddings.refresh({force:true}),store:options.storeFactory?storeFactory(directory,{file:'ai.json',initial:{provider:'openai',model:'',baseUrl:''}}):undefined,usageStore:options.storeFactory?storeFactory(directory,{file:'ai-usage.json',initial:{}}):undefined});
  // Textos extraídos e fotos ficam no banco; as pastas antigas são importadas uma vez.
  const texts=blobFactory('knowledge-texts',{legacyDir:path.join(directory,'knowledge'),keyOf:name=>name.endsWith('.txt')?name.slice(0,-4):null});
  const images=blobFactory('product-images',{legacyDir:path.join(directory,'product-images')});
  const now=options.now || Date.now;
  // reserved/available: unidades seguradas por reservas válidas e o que ainda pode ser vendido (null = sem controle de estoque).
  const withMessage=(product,data)=>({...product,images:product.images || [],finalPrice:products.finalPrice(product),message:products.formatMessage(product),
    reserved:data?stock.reservedOf(data,product.id,now()):0,available:data?stock.availableOf(data,product,now()):product.stock ?? null});

  const catalogText=async()=>core.catalogOverview((await productStore.read()).products);
  async function loadTexts(ids) {
    const {documents}=await kbStore.read();
    const chosen=documents.filter(doc=>!ids || ids.includes(doc.id)),contents=await texts.getTexts(chosen.map(doc=>doc.id));
    return chosen.map(doc=>({id:doc.id,name:doc.name,text:contents.get(doc.id) || ''}));
  }
  const embeddings=createEmbeddingIndex({ai,loadTexts,directory,blobFactory});
  const reliability=async()=>(await kbStore.read()).settings?.reliability || 'balanced';
  // Busca usada nas respostas: aplica o nível de confiabilidade salvo.
  const retrieve=async query=>embeddings.search(query,{reliability:await reliability()});
  async function addDocument({name,content,bytes,source='upload',hash}) {
    const doc={id:randomUUID(),name,type:name.includes('.')?name.split('.').pop().toLowerCase():'txt',size:bytes,chars:content.length,source,hash:hash || sha(content),createdAt:new Date().toISOString()};
    await texts.put(doc.id,content);
    await kbStore.update(data=>{data.documents.push(doc);});
    return doc;
  }

  // Arquivos da pasta entram na base sem envio manual. Alterações em um arquivo atualizam o documento correspondente.
  async function syncFolder({force=false}={}) {
    const result={added:0,updated:0,unchanged:0,failed:[],folder:Boolean(options.knowledgeDir)};
    if(!options.knowledgeDir) return result;
    const names=(await fs.readdir(options.knowledgeDir).catch(()=>[])).filter(name=>!name.startsWith('.') && !/^readme\.md$/i.test(name) && knowledge.SUPPORTED.includes(name.toLowerCase().split('.').pop())).sort();
    for(const name of names) {
      try {
        const buffer=await fs.readFile(path.join(options.knowledgeDir,name));
        if(buffer.length>MAX_FILE) throw new Error('passa de 10 MB.');
        const content=knowledge.extractText(name,buffer),hash=sha(content),data=await kbStore.read();
        if(!force && (data.skipped || []).includes(name)) continue;
        const existing=data.documents.find(doc=>doc.source==='pasta' && doc.name===name);
        if(existing && existing.hash===hash) {result.unchanged++;continue;}
        if(existing) {
          await texts.put(existing.id,content);
          await kbStore.update(next=>{const doc=next.documents.find(item=>item.id===existing.id);Object.assign(doc,{hash,chars:content.length,size:buffer.length});});
          result.updated++;
        } else {
          if(data.documents.length>=MAX_DOCS) throw new Error('limite de documentos atingido.');
          const same=data.documents.find(doc=>doc.hash===hash);if(same) throw new Error(`mesmo conteúdo de "${same.name}".`);
          await addDocument({name,content,bytes:buffer.length,source:'pasta',hash});result.added++;
        }
        if(force) await kbStore.update(next=>{next.skipped=(next.skipped || []).filter(item=>item!==name);});
      } catch(error) {result.failed.push(`${name}: ${error.message}`);}
    }
    return result;
  }
  async function seedCatalog() {
    if(!options.catalogFile) return;
    const data=await productStore.read();
    if(data.seeded || data.products.length) return;
    let list;try {list=JSON.parse(await fs.readFile(options.catalogFile,'utf8'));}catch {return;}
    const items=list.map(item=>{try {return {id:randomUUID(),...products.normalizeProduct(item),images:[],createdAt:new Date().toISOString()};}catch {return null;}}).filter(Boolean);
    await productStore.update(next=>{if(next.seeded || next.products.length) return;next.products.push(...items);next.seeded=true;});
  }
  const ready=(async()=>{await syncFolder();await seedCatalog();embeddings.refresh();})().catch(error=>console.error('Falha ao preparar a base inicial:',error.message));

  async function saveImages(list,existingCount=0) {
    if(list===undefined) return [];
    if(!Array.isArray(list) || list.length+existingCount>MAX_IMAGES) throw new ApiError(`Use até ${MAX_IMAGES} fotos por item.`,422);
    const saved=[];
    for(const image of list) {
      const buffer=decodeBase64(image?.base64,MAX_IMAGE,'Imagem inválida. Use PNG, JPG ou WEBP de até 3 MB.'),signature=IMAGE_TYPES[image.mimeType];
      if(!signature || !signature.every((byte,index)=>buffer[index]===byte)) throw new ApiError('Imagem inválida. Use PNG, JPG ou WEBP de até 3 MB.',422);
      saved.push({id:randomUUID(),mime:image.mimeType,buffer});
    }
    for(const item of saved) await images.put(item.id,item.buffer);
    return saved.map(({id,mime})=>({id,mime}));
  }

  const handle=async function handle(req,route,url,readBody,context={}) {
    const method=req.method,ok=(body,status=200)=>({status,body});
    if(/^\/api\/(kb|products?|product-image)/.test(route)) await ready;

    // ---------- Assistente de IA ----------
    if(route==='/api/ai') {
      if(method==='GET') return ok(await ai.config());
      if(method==='PUT') return ok(await ai.save(await readBody(req)));
    }
    if(route==='/api/ai/test' && method==='POST') return ok(await ai.test());
    if(route==='/api/ai/models' && method==='POST') return ok(await ai.models(await readBody(req)));
    if(route==='/api/ai/key' && method==='DELETE') return ok(await ai.removeKey(await readBody(req)));
    if(route==='/api/ai/budget') {
      if(method==='GET') return ok(await ai.budget());
      if(method==='PUT') return ok(await ai.saveBudget(await readBody(req)));
    }
    if(route==='/api/ai/budget/reset' && method==='POST') return ok(await ai.resetBudget());

    // ---------- Base de conhecimento ----------
    if(route==='/api/kb') {
      if(method==='GET') {
        const {documents}=await kbStore.read();
        const contents=await texts.getTexts(documents.map(doc=>doc.id)),rows=documents.map(doc=>({...doc,chunks:knowledge.chunkText(contents.get(doc.id) || '').length}));
        return ok({documents:rows.sort((a,b)=>b.createdAt.localeCompare(a.createdAt)),ai:(await ai.config()).configured,folder:Boolean(options.knowledgeDir),search:await embeddings.status(),reliability:await reliability()});
      }
      if(method==='POST') {
        const input=await readBody(req),name=typeof input.name==='string'?input.name.trim():'';
        if(!name || name.length>200) throw new ApiError('Informe o nome do documento (até 200 caracteres).',422);
        if((await kbStore.read()).documents.length>=MAX_DOCS) throw new ApiError(`A base comporta até ${MAX_DOCS} documentos. Exclua algum para continuar.`,409);
        let content,bytes;
        if(input.base64!==undefined) {const buffer=decodeBase64(input.base64,MAX_FILE,'Envie um arquivo de até 10 MB.');bytes=buffer.length;content=knowledge.extractText(name,buffer);}
        else {if(typeof input.text!=='string') throw new ApiError('Envie um arquivo ou cole um texto.',422);bytes=Buffer.byteLength(input.text);content=knowledge.extractText('texto.txt',Buffer.from(input.text,'utf8'));}
        // O mesmo conteúdo duas vezes ocupa duas vagas do contexto com o mesmo trecho e tira espaço de outros documentos.
        const same=(await kbStore.read()).documents.find(item=>item.hash===sha(content));
        if(same) throw new ApiError(`Este conteúdo já está na base como "${same.name}".`,409);
        const doc=await addDocument({name,content,bytes});embeddings.refresh();
        return ok({...doc,chunks:knowledge.chunkText(content).length},201);
      }
      if(method==='DELETE') {
        const id=idParam(url,'Documento');
        const removed=await kbStore.update(data=>{
          const doc=data.documents.find(item=>item.id===id);if(!doc) return null;
          // Documento vindo da pasta não volta sozinho na próxima abertura; só pelo botão de sincronizar.
          if(doc.source==='pasta') (data.skipped ||= []).push(doc.name);
          data.documents=data.documents.filter(item=>item.id!==id);return doc;
        });
        if(!removed) throw new ApiError('Documento não encontrado.',404);
        await texts.remove(id);embeddings.refresh();return ok({deleted:true});
      }
    }
    if(route==='/api/kb/sync' && method==='POST') {const result=await syncFolder({force:true});embeddings.refresh({force:true});return ok(result);}
    if(route==='/api/kb/doc' && method==='GET') {
      const id=idParam(url,'Documento'),doc=(await kbStore.read()).documents.find(item=>item.id===id);
      if(!doc) throw new ApiError('Documento não encontrado.',404);
      const content=(await texts.getText(id)) || '';
      return ok({...doc,text:content.slice(0,30000),truncated:content.length>30000});
    }
    if(route==='/api/kb/settings') {
      if(method==='GET') return ok({reliability:await reliability()});
      if(method==='PUT') {
        const input=await readBody(req);if(!Object.hasOwn(RELIABILITY,input.reliability)) throw new ApiError('Escolha a confiabilidade: rigorosa, equilibrada ou flexível.',422);
        await kbStore.update(data=>{data.settings={...data.settings,reliability:input.reliability};});return ok({reliability:input.reliability});
      }
    }
    if(route==='/api/kb/suggestions' && method==='POST') {
      const input=await readBody(req),count=input.count===undefined?6:input.count;
      if(!Number.isInteger(count) || count<1 || count>faq.MAX_SUGGESTIONS) throw new ApiError(`Peça de 1 a ${faq.MAX_SUGGESTIONS} sugestões.`,422);
      return ok({suggestions:await faq.suggestFaq(ai,{documents:await loadTexts(),catalog:await catalogText(),count,ground:text=>embeddings.search(text,{limit:1})})});
    }
    if(route==='/api/kb/search' && method==='POST') {
      const input=await readBody(req);if(typeof input.query!=='string' || !input.query.trim() || input.query.length>500) throw new ApiError('Digite uma pergunta de até 500 caracteres.',422);
      if(input.reliability!==undefined && !Object.hasOwn(RELIABILITY,input.reliability)) throw new ApiError('Escolha a confiabilidade: rigorosa, equilibrada ou flexível.',422);
      return ok({results:await embeddings.search(input.query,{reliability:input.reliability})});
    }
    if(route==='/api/kb/ask' && method==='POST') {
      const input=await readBody(req);if(typeof input.question!=='string' || !input.question.trim() || input.question.length>500) throw new ApiError('Digite uma pergunta de até 500 caracteres.',422);
      const started=Date.now(),level=await reliability(),sources=await embeddings.search(input.question,{reliability:level}),config=await ai.config();
      const view=sources.map(item=>({doc:item.docName,text:item.text,relevance:item.relevance,via:item.via,confidence:item.confidence})),confidence=sources[0]?.confidence || 'nenhuma';
      if(!config.configured) return ok({answer:null,sources:view,usedAi:false,confidence,reliability:level,note:'Falta apenas a chave de API: configure o Assistente de IA para gerar a resposta. Abaixo estão os trechos encontrados na base.',ms:Date.now()-started});
      const catalog=await catalogText();
      if(!sources.length && !catalog) return ok({answer:'Não encontrei essa informação na base de conhecimento.',sources:[],usedAi:false,confidence,reliability:level,ms:Date.now()-started});
      const rules=context.rules?await context.rules():core.DEFAULT_RULES;
      const system=core.buildSystem({rules,catalog,sources,reliability:level});
      let answer=await ai.complete({system,user:input.question,maxTokens:700,timeoutMs:core.REPLY_TIMEOUT_MS});
      // Mesma trava das respostas automáticas: dado sem base ou cópia das instruções não é mostrado.
      const blocked=answer.includes(core.HANDOFF)?null:guard.inspect(answer,{context:[system,input.question],rules});
      if(answer.includes(core.HANDOFF) || blocked) answer='Não encontrei essa informação na base. Vou consultar um atendente para ajudar.';
      return ok({answer,sources:view,usedAi:true,confidence,reliability:level,...(blocked?{guard:guard.describe(blocked)}:{}),ms:Date.now()-started});
    }

    // ---------- Produtos e serviços ----------
    if(route==='/api/products') {
      if(method==='GET') {const data=await productStore.read();return ok({products:data.products.sort((a,b)=>a.category.localeCompare(b.category,'pt-BR') || a.name.localeCompare(b.name,'pt-BR')).map(product=>withMessage(product,data))});}
      if(method==='POST') {
        const input=await readBody(req),fields=products.normalizeProduct(input);
        if((await productStore.read()).products.length>=2000) throw new ApiError('Limite de 2000 itens atingido.',409);
        const product={id:randomUUID(),...fields,images:await saveImages(input.images),createdAt:new Date().toISOString()};
        await productStore.update(data=>{data.products.push(product);});return ok(withMessage(product),201);
      }
      if(method==='PATCH') {
        const id=idParam(url,'Item'),input=await readBody(req),fields=products.normalizeProduct(input);
        const snapshot=await productStore.read(),current=snapshot.products.find(item=>item.id===id);
        if(!current) throw new ApiError('Item não encontrado.',404);
        stock.checkStockEdit(snapshot,current,fields.stock,now());
        const remove=Array.isArray(input.removeImages)?input.removeImages:[];
        const kept=(current.images || []).filter(image=>!remove.includes(image.id));
        const added=await saveImages(input.images,kept.length);
        let updated;
        try {
          updated=await productStore.update(data=>{
            const product=data.products.find(item=>item.id===id);if(!product) return null;
            // Conferido de novo dentro da trava: uma reserva pode ter entrado depois da leitura acima.
            stock.prune(data,now());stock.checkStockEdit(data,product,fields.stock,now());
            Object.assign(product,fields,{images:[...kept,...added]});return withMessage(product,data);
          });
        } catch(error) {for(const image of added) await images.remove(image.id).catch(()=>{});throw error;}
        if(!updated) throw new ApiError('Item não encontrado.',404);
        for(const image of (current.images || []).filter(item=>remove.includes(item.id))) await images.remove(image.id);
        return ok(updated);
      }
      if(method==='DELETE') {
        const id=idParam(url,'Item');
        const removed=await productStore.update(data=>{
          const product=data.products.find(item=>item.id===id);data.products=data.products.filter(item=>item.id!==id);
          data.reservations=(data.reservations || []).filter(item=>item.productId!==id);return product || null;
        });
        if(!removed) throw new ApiError('Item não encontrado.',404);
        for(const image of removed.images || []) await images.remove(image.id);
        return ok({deleted:true});
      }
    }
    // ---------- Estoque: reserva e baixa (conferência e desconto dentro da mesma trava) ----------
    const productIdOf=input=>{if(!ID.test(input?.productId || '')) throw new ApiError('Item inválido.',422);return input;};
    if(route==='/api/products/reservations') {
      if(method==='GET') return ok({reservations:stock.list(await productStore.read(),now())});
      if(method==='POST') {const input=productIdOf(await readBody(req));return ok(await productStore.update(data=>stock.reserve(data,input,now())),201);}
      if(method==='DELETE') {const id=idParam(url,'Reserva');return ok(await productStore.update(data=>stock.release(data,id,now())));}
    }
    if(route==='/api/products/reservations/confirm' && method==='POST') {const id=idParam(url,'Reserva');return ok(await productStore.update(data=>stock.confirm(data,id,now())));}
    if(route==='/api/products/sell' && method==='POST') {const input=productIdOf(await readBody(req));return ok(await productStore.update(data=>stock.sell(data,input,now())));}

    if(route==='/api/product-image' && method==='GET') {
      const id=idParam(url,'Imagem'),image=(await productStore.read()).products.flatMap(item=>item.images || []).find(item=>item.id===id);
      if(!image) throw new ApiError('Imagem não encontrada.',404);
      const bytes=await images.get(id);if(!bytes) throw new ApiError('Foto não encontrada.',404);
      return ok({base64:bytes.toString('base64'),mimeType:image.mime});
    }
    if(route==='/api/products/extract' && method==='POST') {
      const input=await readBody(req);
      const ids=input.documentIds===undefined?null:input.documentIds;
      if(ids!==null && (!Array.isArray(ids) || ids.some(id=>!ID.test(id)))) throw new ApiError('Documentos inválidos.',422);
      const docs=(await loadTexts(ids)).filter(doc=>doc.text);
      if(!docs.length) throw new ApiError('A base de conhecimento está vazia. Envie um catálogo primeiro.',409);
      const result=await products.extractProducts(ai,docs),current=(await productStore.read()).products;
      return ok({truncated:result.truncated,candidates:result.products.map(item=>({...item,existingId:current.find(other=>products.sameProduct(other,item))?.id || null}))});
    }
    if(route==='/api/products/bulk' && method==='POST') {
      const input=await readBody(req);
      if(!Array.isArray(input.items) || !input.items.length || input.items.length>500) throw new ApiError('Selecione de 1 a 500 itens.',422);
      const items=input.items.map(item=>({fields:products.normalizeProduct(item),existingId:item.existingId && ID.test(item.existingId)?item.existingId:null}));
      return ok(await productStore.update(data=>{
        let created=0,updated=0;
        for(const {fields,existingId} of items) {
          const target=existingId && data.products.find(item=>item.id===existingId);
          // Catálogo importado não traz estoque: o item existente mantém a contagem (e as reservas) em vez de perder o controle.
          if(target) {if(fields.stock===null) fields.stock=target.stock ?? null;else stock.checkStockEdit(data,target,fields.stock,now());Object.assign(target,fields);updated++;}
          else if(data.products.length<2000) {data.products.push({id:randomUUID(),...fields,images:[],createdAt:new Date().toISOString()});created++;}
        }
        return {created,updated};
      }));
    }
    return undefined;
  };
  handle.services={ai,loadTexts,catalogText,products:async()=>(await productStore.read()).products,embeddings,retrieve,reliability,ready:()=>ready};
  return handle;
}
module.exports={createKnowledgeRoutes};
