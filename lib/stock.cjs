const {randomUUID}=require('node:crypto');
const {ApiError}=require('./evolution.cjs');

// Reserva e baixa de estoque. Toda função que altera recebe o documento de produtos já travado
// (productStore.update: fila no SQLite/JSON, SELECT ... FOR UPDATE no PostgreSQL), então conferir e descontar
// acontecem num passo só: duas vendas simultâneas nunca levam a mesma última unidade e o estoque nunca fica negativo.
const DEFAULT_MINUTES=30,MAX_MINUTES=7*24*60,MAX_QUANTITY=1_000_000;

const integer=(value,label,min,max)=>{
  const number=typeof value==='string' && value.trim()?Number(value.trim()):value;
  if(!Number.isInteger(number) || number<min || number>max) throw new ApiError(`${label}: use um número inteiro de ${min} a ${max.toLocaleString('pt-BR')}.`,422);
  return number;
};
const quantityOf=value=>integer(value===undefined?1:value,'Quantidade',1,MAX_QUANTITY);
const activeReservations=(data,now)=>(data.reservations || []).filter(item=>item.expiresAt>now);
const reservedOf=(data,productId,now)=>activeReservations(data,now).filter(item=>item.productId===productId).reduce((sum,item)=>sum+item.quantity,0);
// Estoque nulo = item sem controle de estoque: não há o que reservar nem baixar.
const availableOf=(data,product,now)=>product.stock===null || product.stock===undefined?null:Math.max(0,product.stock-reservedOf(data,product.id,now));

// Reservas vencidas devolvem as unidades sozinhas: basta não contá-las e removê-las na próxima gravação.
function prune(data,now) {data.reservations=activeReservations(data,now);}

function findProduct(data,productId) {
  const product=data.products.find(item=>item.id===productId);
  if(!product) throw new ApiError('Item não encontrado.',404);
  if(product.stock===null || product.stock===undefined) throw new ApiError(`"${product.name}" não controla estoque. Informe a quantidade em estoque no cadastro para reservar ou dar baixa.`,409);
  return product;
}
function ensureAvailable(data,product,quantity,now) {
  const available=availableOf(data,product,now);
  if(quantity>available) throw new ApiError(available?`Estoque insuficiente para "${product.name}": ${available} disponível(is).`:`"${product.name}" está esgotado.`,409);
}

function reserve(data,input,now) {
  prune(data,now);
  const quantity=quantityOf(input.quantity),minutes=integer(input.minutes===undefined || input.minutes===''?DEFAULT_MINUTES:input.minutes,'Validade em minutos',1,MAX_MINUTES);
  const note=typeof input.note==='string'?input.note.trim().slice(0,200):'';
  const product=findProduct(data,input.productId);
  ensureAvailable(data,product,quantity,now);
  const reservation={id:randomUUID(),productId:product.id,quantity,note,createdAt:now,expiresAt:now+minutes*60_000};
  data.reservations.push(reservation);
  return {reservation,product:summary(data,product,now)};
}

// Confirma a venda de uma reserva: desconta do estoque as unidades que já estavam seguradas.
function confirm(data,reservationId,now) {
  prune(data,now);
  const reservation=data.reservations.find(item=>item.id===reservationId);
  if(!reservation) throw new ApiError('Reserva não encontrada ou vencida. Faça uma nova reserva.',404);
  const product=findProduct(data,reservation.productId);
  if(product.stock<reservation.quantity) throw new ApiError(`Estoque insuficiente para "${product.name}".`,409);
  product.stock-=reservation.quantity;
  data.reservations=data.reservations.filter(item=>item!==reservation);
  return {sold:reservation.quantity,product:summary(data,product,now)};
}

function release(data,reservationId,now) {
  prune(data,now);
  const reservation=data.reservations.find(item=>item.id===reservationId);
  if(!reservation) throw new ApiError('Reserva não encontrada ou já vencida.',404);
  data.reservations=data.reservations.filter(item=>item!==reservation);
  const product=data.products.find(item=>item.id===reservation.productId);
  return {released:reservation.quantity,product:product?summary(data,product,now):null};
}

// Venda direta, sem reserva prévia: só o que não está reservado pode ser vendido.
function sell(data,input,now) {
  prune(data,now);
  const quantity=quantityOf(input.quantity),product=findProduct(data,input.productId);
  ensureAvailable(data,product,quantity,now);
  product.stock-=quantity;
  return {sold:quantity,product:summary(data,product,now)};
}

// Edição do cadastro: o estoque não pode ficar abaixo do que já está reservado.
function checkStockEdit(data,product,nextStock,now) {
  const reserved=reservedOf(data,product.id,now);
  if(!reserved) return;
  if(nextStock===null || nextStock===undefined) throw new ApiError(`"${product.name}" tem ${reserved} unidade(s) reservada(s). Libere as reservas antes de desligar o controle de estoque.`,409);
  if(nextStock<reserved) throw new ApiError(`"${product.name}" tem ${reserved} unidade(s) reservada(s); o estoque não pode ficar abaixo disso.`,409);
}

const summary=(data,product,now)=>({id:product.id,name:product.name,stock:product.stock ?? null,reserved:reservedOf(data,product.id,now),available:availableOf(data,product,now)});
const list=(data,now)=>activeReservations(data,now).sort((a,b)=>a.expiresAt-b.expiresAt).map(item=>({...item,productName:data.products.find(product=>product.id===item.productId)?.name || 'Item excluído'}));

module.exports={DEFAULT_MINUTES,MAX_MINUTES,reserve,confirm,release,sell,prune,checkStockEdit,reservedOf,availableOf,list,summary};
