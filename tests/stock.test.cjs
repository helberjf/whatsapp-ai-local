const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {createWhatsAppServer}=require('../server.cjs');
const stock=require('../lib/stock.cjs');

let server,address,token,directory;
const listen=value=>new Promise(resolve=>value.listen(0,'127.0.0.1',resolve));
const close=value=>new Promise(resolve=>value.close(resolve));
const call=(route,method='GET',input)=>fetch(address+route,{method,headers:{'Content-Type':'application/json','X-WhatsApp-Token':token,Origin:address},...(input===undefined?{}:{body:JSON.stringify(input)})});
const api=async(route,method,input)=>{const response=await call(route,method,input),body=await response.json();assert.equal(response.ok,true,JSON.stringify(body));return body;};
const fail=async(route,method,input)=>{const response=await call(route,method,input);assert.equal(response.ok,false);return {status:response.status,...await response.json()};};
const productOf=async id=>(await api('/api/products')).products.find(item=>item.id===id);

before(async()=>{
  directory=await fs.mkdtemp(path.join(os.tmpdir(),'whatsapp-local-stock-'));
  const keys=new Map(),credentials={has:async name=>keys.has(name),get:async name=>keys.get(name)||null,set:async(name,value)=>{keys.set(name,value);},remove:async name=>{keys.delete(name);},close:async()=>{}};
  server=createWhatsAppServer({config:{apiUrl:'http://127.0.0.1:1',apiKey:'x',instanceName:'teste'},storeDir:directory,credentials});
  await listen(server);address=`http://127.0.0.1:${server.address().port}`;
  token=(await (await fetch(address)).text()).match(/name="whatsapp-session" content="([a-f0-9]{64})"/)[1];
});
after(async()=>{await close(server);await fs.rm(directory,{recursive:true,force:true});});

test('estoque: reserva vencida devolve as unidades e a venda nunca deixa o estoque negativo',()=>{
  const data={products:[{id:'p1',name:'Fone',stock:3}]};let now=1_000_000;
  const {reservation}=stock.reserve(data,{productId:'p1',quantity:2,minutes:10},now);
  assert.equal(stock.availableOf(data,data.products[0],now),1);
  assert.throws(()=>stock.sell(data,{productId:'p1',quantity:2},now),/Estoque insuficiente.*1 disponível/);
  now+=11*60_000;
  assert.equal(stock.availableOf(data,data.products[0],now),3);
  assert.throws(()=>stock.confirm(data,reservation.id,now),/vencida/);
  assert.equal(stock.sell(data,{productId:'p1',quantity:3},now).product.stock,0);
  assert.throws(()=>stock.sell(data,{productId:'p1',quantity:1},now),/esgotado/);
  assert.throws(()=>stock.reserve(data,{productId:'p1',quantity:0},now),/Quantidade/);
  assert.equal(data.products[0].stock,0);
});

test('estoque: reserva segura unidades, confirmação desconta e liberação devolve',async()=>{
  const product=await api('/api/products','POST',{name:'Teclado',category:'Periféricos',price:100,stock:5});
  assert.equal(product.available,5);assert.equal(product.reserved,0);
  const {reservation}=await api('/api/products/reservations','POST',{productId:product.id,quantity:3,note:'Maria'});
  assert.equal((await productOf(product.id)).available,2);
  assert.equal((await fail('/api/products/sell','POST',{productId:product.id,quantity:3})).status,409);
  assert.equal((await fail('/api/products/reservations','POST',{productId:product.id,quantity:3})).status,409);
  // Editar o cadastro não pode deixar o estoque abaixo do reservado.
  assert.equal((await fail('/api/products?id='+product.id,'PATCH',{name:'Teclado',category:'Periféricos',price:100,stock:2})).status,409);
  assert.equal((await fail('/api/products?id='+product.id,'PATCH',{name:'Teclado',category:'Periféricos',price:100})).status,409);
  const confirmed=await api('/api/products/reservations/confirm?id='+reservation.id,'POST');
  assert.deepEqual([confirmed.sold,confirmed.product.stock,confirmed.product.available],[3,2,2]);
  assert.equal((await fail('/api/products/reservations/confirm?id='+reservation.id,'POST')).status,404);
  const second=(await api('/api/products/reservations','POST',{productId:product.id,quantity:2})).reservation;
  assert.equal((await productOf(product.id)).available,0);
  await api('/api/products/reservations?id='+second.id,'DELETE');
  assert.equal((await productOf(product.id)).available,2);
  assert.equal((await api('/api/products/reservations')).reservations.length,0);
  // Importação de catálogo (sem estoque) mantém a contagem do item existente.
  await api('/api/products/bulk','POST',{items:[{name:'Teclado',category:'Periféricos',price:110,existingId:product.id}]});
  assert.equal((await productOf(product.id)).stock,2);
  await api('/api/products?id='+product.id,'DELETE');
});

test('estoque: 10 vendas simultâneas com 3 unidades, só 3 passam',async()=>{
  const product=await api('/api/products','POST',{name:'Último',category:'Teste',stock:3});
  const results=await Promise.all(Array.from({length:10},()=>call('/api/products/sell','POST',{productId:product.id,quantity:1})));
  assert.equal(results.filter(item=>item.ok).length,3);
  assert.ok(results.filter(item=>!item.ok).every(item=>item.status===409));
  assert.equal((await productOf(product.id)).stock,0);
  const noControl=await api('/api/products','POST',{name:'Sem controle',category:'Teste'});
  assert.equal((await fail('/api/products/reservations','POST',{productId:noControl.id,quantity:1})).status,409);
  assert.equal((await fail('/api/products/sell','POST',{productId:'nao-e-id',quantity:1})).status,422);
});
