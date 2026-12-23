import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {startServer} from './local.mjs';
import {MemoryStore} from './app.mjs';

// Default to isolated local storage; --url runs the same checks against a
// deployed service. Creates a synthetic account and simulated orders only.
const args=process.argv.slice(2),urlIndex=args.indexOf('--url');
if(urlIndex>=0&&!args[urlIndex+1])throw Error('Provide a URL after --url');
const local=urlIndex>=0?null:await startServer({store:new MemoryStore()});
const base=(local?.url??args[urlIndex+1]).replace(/\/$/,'');
try{
  const profile={city:'Bengaluru',diet:'veg',allergens:['peanut'],budget:500,address:'Simulated test address'};
  async function req(path,body,token,method=body===undefined?'GET':'POST'){
    const res=await fetch(base+path,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
    return {status:res.status,data:await res.json()};
  }
  const payload={name:'Competition Smoke Test',email:'smoke-'+randomUUID()+'@example.invalid',password:randomUUID(),profile};
  const signup=await req('/api/auth/signup',payload);assert.equal(signup.status,201);
  const userToken=signup.data.token;
  const login=await req('/api/auth/login',{email:payload.email,password:payload.password});assert.equal(login.status,200);
  assert.equal((await req('/api/auth/login',{email:payload.email,password:'wrong-password'})).status,401);
  assert.deepEqual((await req('/api/profile',undefined,login.data.token)).data.allergens,['peanut']);
  assert.equal((await req('/api/auth/logout',{},userToken)).status,200);
  assert.equal((await req('/api/me',undefined,userToken)).status,401);
  assert.equal((await req('/api/me',undefined,login.data.token)).status,200);
  console.log('PASS M1 signup, login, wrong password, profile, isolated logout');
  const t=login.data.token;
  const tool=async(name,args={})=>(await req('/api/tools/'+name,args,t)).data;
  const found=await tool('search_restaurants',{max_price:250});
  const dish=found.dishes[0],other=found.dishes.find(d=>d.restaurant_id!==dish.restaurant_id);
  assert.ok(dish&&other);
  for(const d of [dish,other]){
    assert.equal((await tool('add_to_cart',{dish_id:d.id})).ok,true);
    const p=await tool('preview_order');
    assert.equal((await tool('place_order',{confirmation_id:p.confirmation_id})).ok,true);
  }
  const past=await req('/api/chat',{message:'my usual from '+dish.restaurant_name,stream:false},t);
  assert.equal(past.data.action,'preview');assert.deepEqual(past.data.cart.items.map(x=>x.id),[dish.id]);
  assert.equal((await req('/api/orders',undefined,t)).data.orders.length,2);
  await tool('add_to_cart',{operation:'clear'});
  console.log('PASS G2 restaurant-scoped past-order memory, no implicit checkout');
  const group=await req('/api/group',{},t);assert.equal(group.status,200);
  const guest=await req('/api/group/'+group.data.id);assert.ok(guest.data.options.length);
  assert.equal((await req('/api/group/'+group.data.id+'/items',{dish_id:guest.data.options[0].id,quantity:1})).status,200);
  assert.equal((await tool('view_cart')).items.length,1);
  assert.equal((await req('/api/group/'+group.data.id,undefined,t,'DELETE')).status,200);
  assert.equal((await req('/api/group/'+group.data.id)).status,404);
  console.log('PASS bonus group link, guest add, host cart, revoke');
  await req('/api/auth/logout',{},t);
}finally{if(local)await local.close();}
