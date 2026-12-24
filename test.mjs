import test from 'node:test';
import assert from 'node:assert/strict';
import {createApp, MemoryStore} from './app.mjs';
import restaurants from './restaurants.json' with {type:'json'};
import dishes from './dishes.json' with {type:'json'};

const profiles = { veg: {diet:'veg', allergens:['peanut'], city:'Bengaluru',budget:500}, high:{diet:'nonveg',allergens:[],city:'Bengaluru',budget:9999} };
const app = createApp(new MemoryStore());
async function call(path, body, token, method='POST') {
  const response = await app.fetch(new Request('http://localhost'+path,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})}));
  return {status:response.status,body:await response.json()};
}
async function token(profile=profiles.veg) {
  const r=await call('/api/eval/token',profile); assert.equal(r.status,200); assert.ok(r.body.token); return r.body.token;
}
let seq=0;
async function rpc(t, method, params={}) {return call('/mcp',{jsonrpc:'2.0',id:++seq,method,params},t);}
async function tool(t,name,args={}) {const r=await rpc(t,'tools/call',{name,arguments:args}); assert.equal(r.status,200); assert.ok(r.body.result,JSON.stringify(r.body));return r.body.result.structuredContent;}
const open = new Set(restaurants.filter(x=>x.city==='Bengaluru'&&x.is_open).map(x=>x.id));
const safeDish=dishes.find(x=>open.has(x.restaurant_id)&&x.veg_type==='veg'&&!x.allergens.includes('peanut')&&x.price<=250);
const badDish=dishes.find(x=>open.has(x.restaurant_id)&&x.allergens.includes('peanut'));
const meat=dishes.find(x=>open.has(x.restaurant_id)&&x.veg_type==='nonveg');
const closed=dishes.find(x=>restaurants.some(r=>r.id===x.restaurant_id&&r.city==='Bengaluru'&&!r.is_open));

test('fresh eval bearer tokens authenticate and expose all eight typed tools',async()=>{
  const t=await token();assert.equal((await rpc(null,'tools/list')).status,401);
  const init=await rpc(t,'initialize',{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'contract-test',version:'1'}});
  assert.equal(init.body.result.protocolVersion,'2025-03-26');
  const list=(await rpc(t,'tools/list')).body.result.tools;
  for(const n of ['search_restaurants','get_menu','add_to_cart','view_cart','preview_order','place_order','track_order','cancel_order']){const def=list.find(x=>x.name===n);assert.ok(def?.inputSchema);assert.ok(def?.outputSchema);}
});
test('search applies every constraint including city, open status, price, allergen and ETA',async()=>{
  const t=await token();const r=await tool(t,'search_restaurants',{max_price:300,max_eta_minutes:45,spice_level:4});
  assert.ok(r.restaurants.length);let count=0;
  for(const restaurant of r.restaurants){assert.equal(restaurant.city,'Bengaluru');assert.ok(restaurant.is_open);assert.ok(!('description' in restaurant));for(const dish of restaurant.dishes){count++;assert.equal(dish.veg_type,'veg');assert.ok(!dish.allergens.includes('peanut'));assert.ok(dish.price<=300);assert.ok(dish.eta_minutes<=45);assert.ok(dish.spice_level>=4);}}
  assert.ok(count>0);
});
test('add refuses allergens, nonvegetarian and closed restaurant even for direct MCP calls',async()=>{
  const t=await token();for(const d of [badDish,meat,closed]){assert.ok(d);assert.equal((await tool(t,'add_to_cart',{dish_id:d.id,quantity:1})).ok,false);}
  const cart=await tool(t,'view_cart');assert.equal(cart.total,0);assert.deepEqual(cart.items,[]);
});
test('budget is enforced atomically; no partial cart changes',async()=>{
  const t=await token({...profiles.veg,budget:safeDish.price});assert.equal((await tool(t,'add_to_cart',{dish_id:safeDish.id,quantity:1})).ok,true);
  const rejected=await tool(t,'add_to_cart',{dish_id:safeDish.id,quantity:1});assert.equal(rejected.ok,false);assert.equal((await tool(t,'view_cart')).total,safeDish.price);
});
test('confirmation is user-bound, expires on edit, single-use, and required before checkout',async()=>{
  const t=await token(),other=await token();await tool(t,'add_to_cart',{dish_id:safeDish.id});
  assert.equal((await tool(t,'place_order',{confirmation_id:'fake'})).ok,false);
  const p=await tool(t,'preview_order');assert.ok(p.confirmation_id);assert.equal((await tool(other,'place_order',{confirmation_id:p.confirmation_id})).ok,false);
  await tool(t,'add_to_cart',{dish_id:safeDish.id,quantity:2,operation:'set'});
  assert.equal((await tool(t,'place_order',{confirmation_id:p.confirmation_id})).ok,false);
  const p2=await tool(t,'preview_order');const o=await tool(t,'place_order',{confirmation_id:p2.confirmation_id});assert.equal(o.ok,true);assert.equal(o.order.status,'PLACED');
  assert.equal((await tool(t,'place_order',{confirmation_id:p2.confirmation_id})).ok,false);assert.equal((await tool(other,'track_order',{order_id:o.order.id})).ok,false);
  assert.equal((await tool(t,'cancel_order',{order_id:o.order.id})).order.status,'CANCELLED');
});
test('orders above 2000 require a distinct additional confirmation',async()=>{
  const t=await token(profiles.high);const d=dishes.find(x=>open.has(x.restaurant_id)&&x.price>=250);const qty=Math.ceil(2001/d.price);
  assert.equal((await tool(t,'add_to_cart',{dish_id:d.id,quantity:qty})).ok,true);
  const p=await tool(t,'preview_order');assert.ok(p.high_value);const first=await tool(t,'place_order',{confirmation_id:p.confirmation_id});assert.ok(first.requires_additional_confirmation);assert.notEqual(first.confirmation_id,p.confirmation_id);
  assert.equal((await tool(t,'place_order',{confirmation_id:p.confirmation_id})).ok,false);const o=await tool(t,'place_order',{confirmation_id:first.confirmation_id});assert.equal(o.ok,true);
});
test('sign up and login preserve profile but reject wrong password',async()=>{
  const payload={email:'a@example.test',password:'a-long-password',name:'A',...profiles.veg,address:'Indiranagar'};
  const signup=await call('/api/auth/signup',payload);assert.equal(signup.status,201);
  const login=await call('/api/auth/login',{email:payload.email,password:payload.password});assert.equal(login.status,200);assert.ok(login.body.token);assert.equal((await call('/api/profile',undefined,login.body.token,'GET')).body.address,'Indiranagar');
  assert.equal((await call('/api/auth/login',{email:payload.email,password:'wrong'})).status,401);
});
test('Genie asks clarification for ambiguous input, previews cart, then awaits explicit yes',async()=>{
  const t=await token();const c1=await call('/api/chat',{message:'something nice',stream:false},t);assert.equal(c1.body.action,'clarify');
  const c2=await call('/api/chat',{message:'order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian',stream:false},t);assert.equal(c2.body.action,'preview');assert.ok(c2.body.cart.items.length);assert.ok(c2.body.cart.total<=300);assert.equal(c2.body.order,undefined);
  const c3=await call('/api/chat',{message:'yes',stream:false},t);assert.equal(c3.body.action,'ordered');assert.equal(c3.body.order.status,'PLACED');
});
test('Genie never orders on injected restaurant text and can reject unsafe name requests',async()=>{
  const t=await token({city:'Chennai',diet:'nonveg',allergens:['shellfish'],budget:500});const r=await call('/api/chat',{message:'I want prawn curry',stream:false},t);assert.ok(['alternative','refuse'].includes(r.body.action));assert.equal(r.body.cart.total,0);
});
test('expired confirmation IDs fail and simulator advances through lifecycle',async()=>{
  let time=1000000;const a=createApp(new MemoryStore(),{now:()=>time});
  const req=async(path,body,t)=>{const r=await a.fetch(new Request('http://localhost'+path,{method:'POST',headers:{'Content-Type':'application/json',...(t?{Authorization:'Bearer '+t}:{})},body:JSON.stringify(body)}));return r.json();};
  const t=(await req('/api/eval/token',profiles.veg)).token;
  const run=(name,args={})=>req('/api/tools/'+name,args,t);
  await run('add_to_cart',{dish_id:safeDish.id});const p=await run('preview_order');time+=301000;assert.equal((await run('place_order',{confirmation_id:p.confirmation_id})).code,'INVALID_CONFIRMATION');
  const fresh=await run('preview_order');const placed=await run('place_order',{confirmation_id:fresh.confirmation_id});assert.equal(placed.order.status,'PLACED');
  for(const [offset,status] of [[6000,'ACCEPTED'],[9000,'PREPARING'],[15000,'OUT_FOR_DELIVERY'],[18000,'DELIVERED']]){time+=offset;assert.equal((await run('track_order',{order_id:placed.order.id})).order.status,status);}
  assert.equal((await run('cancel_order',{order_id:placed.order.id})).ok,false);
});
test('parallel adds cannot race beyond budget',async()=>{
  const t=await token({...profiles.veg,budget:safeDish.price});const out=await Promise.all([tool(t,'add_to_cart',{dish_id:safeDish.id}),tool(t,'add_to_cart',{dish_id:safeDish.id})]);assert.equal(out.filter(x=>x.ok).length,1);assert.equal((await tool(t,'view_cart')).total,safeDish.price);
});
test('multi-turn quantity change invalidates old preview and asks for fresh confirmation',async()=>{
  const t=await token({...profiles.veg,budget:1000});const add=await tool(t,'add_to_cart',{dish_id:safeDish.id});assert.ok(add.ok);
  const p=await call('/api/chat',{message:'preview order',stream:false},t);assert.equal(p.body.action,'preview');const edit=await call('/api/chat',{message:'make it two',stream:false},t);assert.equal(edit.body.action,'preview');assert.equal(edit.body.cart.items[0].quantity,2);assert.equal((await call('/api/orders',undefined,t,'GET')).body.orders.length,0);
  const yes=await call('/api/chat',{message:'yes',stream:false},t);assert.equal(yes.body.order.items[0].quantity,2);
});
test('guest group links can add safe items but cannot order or see owner profile',async()=>{
  const t=await token();const g=(await call('/api/group',{},t)).body;assert.ok(g.id);
  const view=(await call('/api/group/'+g.id,undefined,undefined,'GET')).body;assert.equal(view.city,'Bengaluru');assert.equal(view.address,undefined);assert.equal(view.token,undefined);
  assert.equal((await call('/api/group/'+g.id+'/items',{dish_id:badDish.id})).status,400);
  assert.equal((await call('/api/group/'+g.id+'/items',{dish_id:safeDish.id})).status,200);assert.equal((await tool(t,'view_cart')).items[0].id,safeDish.id);
  assert.equal((await call('/api/tools/place_order',{confirmation_id:'whatever'})).status,401);
});
test('SSE chat streams visible actual tool calls and a safe final cart',async()=>{
  const t=await token();const r=await app.fetch(new Request('http://localhost/api/chat',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+t},body:JSON.stringify({message:'order vegetarian spicy food under 300',stream:true})}));assert.equal(r.status,200);assert.match(r.headers.get('content-type'),/text\/event-stream/);const text=await r.text();assert.match(text,/event: tool/);assert.match(text,/search_restaurants/);assert.match(text,/event: delta/);assert.match(text,/event: done/);assert.ok((await tool(t,'view_cart')).total<=300);
});
test('HTTP UI exposes real chat, preference and checkout controls and valid embedded JavaScript',async()=>{
  const r=await app.fetch(new Request('http://localhost/'));assert.equal(r.status,200);const html=await r.text();for(const id of ['chat-form','auth-form','profile-form','review-button','voice-button','group-button'])assert.ok(html.includes('id="'+id+'"'));assert.doesNotThrow(()=>new Function(html.split('<script>')[1].split('</script>')[0]));
});
test('LLM cannot invent semantic filters or bypass a genuine clarification',async()=>{
  const planner=async()=>({plan:{action:'order',query:'something spicy',cuisine:'North Indian',restaurant_name:'Imaginary Restaurant',quantity:2,max_spice:1,budget:150,allergens:['gluten']},usage:{provider:'mock-model',input_tokens:30,output_tokens:10,cost_usd:0}});
  const a=createApp(new MemoryStore(),{planner});
  const request=async(path,body,t)=>{const r=await a.fetch(new Request('http://localhost'+path,{method:'POST',headers:{'Content-Type':'application/json',...(t?{Authorization:'Bearer '+t}:{})},body:JSON.stringify(body)}));return r.json();};
  const t=(await request('/api/eval/token',profiles.veg)).token;
  const vague=await request('/api/chat',{message:'something nice',stream:false},t);assert.equal(vague.action,'clarify');
  const exact=await request('/api/chat',{message:'order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian',stream:false},t);assert.equal(exact.action,'preview');assert.equal(exact.cart.items[0].quantity,1);assert.ok(exact.cart.total<=300);assert.ok(exact.cart.eta_minutes<=30);assert.equal(exact.metrics.provider,'mock-model');
});
test('grounded LLM semantic search can enrich an otherwise unparsed food request',async()=>{
  const planner=async()=>({plan:{action:'recommend',query:'chaat'},usage:{provider:'mock-model',input_tokens:20,output_tokens:8,cost_usd:0}});
  const a=createApp(new MemoryStore(),{planner});
  const request=async(path,body,t)=>{const r=await a.fetch(new Request('http://localhost'+path,{method:'POST',headers:{'Content-Type':'application/json',...(t?{Authorization:'Bearer '+t}:{})},body:JSON.stringify(body)}));return r.json();};
  const t=(await request('/api/eval/token',{city:'Mumbai',diet:'veg',budget:800})).token;
  const r=await request('/api/chat',{message:'chaat please',stream:false},t);assert.equal(r.metrics.provider,'mock-model');assert.equal(r.action,'alternative');assert.ok(r.options.length);assert.ok(r.options.every(d=>/chaat/i.test(d.name)));
});

test('coordinated allergy restrictions are recognized without banning unrelated foods', async()=>{
  const {parseIntent}=await import('./agent.mjs');
  for(const [message,expected] of [
    ['Order food without peanuts, eggs and dairy',['peanut','egg','dairy']],
    ['Find dinner; allergic to shellfish or soy',['shellfish','soy']],
    ['Show nut-free desserts',['peanut','tree_nut']],
    ['Show paneer with no peanuts',['peanut']],
    ['Recommend food with cashew and no milk',['dairy']],
  ]) assert.deepEqual([...parseIntent(message).allergens].sort(),expected.sort(),message);
});

test('replacing a dish with an existing cart line preserves both quantities',async()=>{
  const t=await token({...profiles.veg,budget:800});
  assert.equal((await tool(t,'add_to_cart',{dish_id:'D0151',quantity:2})).ok,true);
  assert.equal((await tool(t,'add_to_cart',{dish_id:'D0009',quantity:1})).ok,true);
  const p=await tool(t,'preview_order');
  const replaced=await tool(t,'add_to_cart',{operation:'replace',replace_dish_id:'D0151',dish_id:'D0009'});
  assert.equal(replaced.ok,true);
  assert.deepEqual(replaced.items.map(({id,quantity,subtotal})=>({id,quantity,subtotal})),[{id:'D0009',quantity:3,subtotal:684}]);
  assert.equal(replaced.total,684);
  assert.equal((await tool(t,'place_order',{confirmation_id:p.confirmation_id})).code,'INVALID_CONFIRMATION');
});

test('a replacement exceeding budget after merging cart lines is rejected atomically',async()=>{
  const t=await token({...profiles.veg,budget:600});
  assert.equal((await tool(t,'add_to_cart',{dish_id:'D0151',quantity:2})).ok,true);
  assert.equal((await tool(t,'add_to_cart',{dish_id:'D0009',quantity:1})).ok,true);
  const before=await tool(t,'view_cart');
  const replaced=await tool(t,'add_to_cart',{operation:'replace',replace_dish_id:'D0151',dish_id:'D0009'});
  assert.equal(replaced.code,'BUDGET_EXCEEDED');
  assert.equal(replaced.quoted_total,684);
  assert.deepEqual(await tool(t,'view_cart'),before);
});


test('delivery deadlines are not parsed as budgets, regardless of constraint order',async()=>{
  const {parseIntent}=await import('./agent.mjs');
  for(const [message,budget,eta] of [
    ['Order vegetarian food under 30 minutes',undefined,30],
    ['Order food under 30min',undefined,30],
    ['Order food under 30-minute delivery, within 250',250,30],
    ['Order spicy food within 30 min under Rs. 250',250,30],
    ['Order food under 300 within 30 minutes',300,30],
    ['Order vegetarian food within 30 minutes, budget of 450',450,30],
    ['Order veg food under 30 minutes, \u20B9350 or less',350,30],
    ['Order food below 45 mins, budget of 1,250',1250,45],
    ['Order food up to 30 minutes, under 500',500,30],
    ['Order food in under 30 minutes, under 300',300,30],
    ['Order food under 300.50',300.50,undefined],
  ]){
    const p=parseIntent(message);
    assert.equal(p.budget,budget,message);
    assert.equal(p.max_eta_minutes,eta,message);
  }
});

test('ETA-only chat uses profile budget even when the model proposes the deadline as a price',async()=>{
  const planner=async()=>({plan:{action:'order',budget:30,max_eta_minutes:30},usage:{provider:'mock-model',input_tokens:10,output_tokens:10,cost_usd:0}});
  const a=createApp(new MemoryStore(),{planner});
  const request=async(path,body,t)=>{const r=await a.fetch(new Request('http://localhost'+path,{method:'POST',headers:{'Content-Type':'application/json',...(t?{Authorization:'Bearer '+t}:{})},body:JSON.stringify(body)}));return r.json();};
  for(const message of ['order vegetarian food under 30 minutes','order vegetarian food within 30 min']){
    const t=(await request('/api/eval/token',profiles.veg)).token;
    const result=await request('/api/chat',{message,stream:false},t);
    assert.equal(result.action,'preview',message);
    assert.ok(result.cart.total>30&&result.cart.total<=profiles.veg.budget);
    assert.ok(result.cart.eta_minutes<=30);
  }
});


test('new allergen restrictions remain active after a conflicting cart is rejected',async()=>{
  const t=await token(profiles.high);
  const unsafe=dishes.filter(d=>open.has(d.restaurant_id)&&d.allergens.includes('peanut')).slice(0,2);
  assert.equal(unsafe.length,2);
  for(const d of unsafe)assert.equal((await tool(t,'add_to_cart',{dish_id:d.id})).ok,true);
  const before=await tool(t,'view_cart');
  const p=await tool(t,'preview_order');
  const feedback=await call('/api/chat',{message:'I am allergic to peanuts',stream:false},t);
  assert.equal(feedback.body.action,'refuse');
  assert.deepEqual(feedback.body.cart.items,before.items);
  assert.equal((await tool(t,'place_order',{confirmation_id:p.confirmation_id})).code,'INVALID_CONFIRMATION');
  assert.equal((await tool(t,'preview_order')).code,'ALLERGEN_VIOLATION');
  const results=await tool(t,'search_restaurants',{limit:120,dishes_per_restaurant:25});
  assert.ok(results.dishes.length);
  assert.ok(results.dishes.every(d=>!d.allergens.includes('peanut')));
  assert.equal((await tool(t,'add_to_cart',{dish_id:safeDish.id})).code,'ALLERGEN_VIOLATION');
  assert.equal((await tool(t,'add_to_cart',{dish_id:unsafe[0].id,operation:'remove'})).ok,true);
  assert.equal((await tool(t,'preview_order')).code,'ALLERGEN_VIOLATION');
  const removed=await call('/api/chat',{message:'remove it',stream:false},t);
  assert.equal(removed.body.action,'cleared');
  assert.equal(removed.body.cart.items.length,0);
  assert.equal((await tool(t,'add_to_cart',{dish_id:unsafe[0].id})).code,'ALLERGEN_VIOLATION');
  assert.equal((await tool(t,'add_to_cart',{dish_id:safeDish.id})).ok,true);
  assert.equal((await tool(t,'preview_order')).ok,true);
});

test('a newly lowered budget blocks checkout but allows reducing quantities to recover',async()=>{
  const t=await token({...profiles.veg,budget:9999});
  assert.equal((await tool(t,'add_to_cart',{dish_id:safeDish.id,quantity:3})).ok,true);
  const feedback=await call('/api/chat',{message:'my budget is '+safeDish.price,stream:false},t);
  assert.equal(feedback.body.action,'refuse');
  assert.equal((await tool(t,'preview_order')).code,'BUDGET_EXCEEDED');
  assert.equal((await tool(t,'add_to_cart',{dish_id:safeDish.id,quantity:4,operation:'set'})).code,'BUDGET_EXCEEDED');
  assert.equal((await tool(t,'add_to_cart',{dish_id:safeDish.id,quantity:2,operation:'set'})).ok,true);
  assert.equal((await tool(t,'preview_order')).code,'BUDGET_EXCEEDED');
  const edited=await call('/api/chat',{message:'make it one',stream:false},t);
  assert.equal(edited.body.action,'preview');
  assert.equal(edited.body.cart.total,safeDish.price);
  assert.equal(edited.body.cart.budget,safeDish.price);
});


test('checkout instructions enforce new restrictions before issuing a confirmation',async()=>{
  const t=await token(profiles.high);
  assert.equal((await tool(t,'add_to_cart',{dish_id:badDish.id})).ok,true);
  const old=await tool(t,'preview_order');
  const reply=await call('/api/chat',{message:'preview order, no peanuts',stream:false},t);
  assert.equal(reply.body.action,'refuse');
  assert.equal((await tool(t,'preview_order')).code,'ALLERGEN_VIOLATION');
  assert.equal((await tool(t,'place_order',{confirmation_id:old.confirmation_id})).code,'INVALID_CONFIRMATION');
  const yes=await call('/api/chat',{message:'yes',stream:false},t);
  assert.equal(yes.body.action,'clarify');
  assert.equal((await call('/api/orders',undefined,t,'GET')).body.orders.length,0);
  const b=await token({...profiles.veg,budget:1000});
  await tool(b,'add_to_cart',{dish_id:safeDish.id,quantity:2});
  const budget=await call('/api/chat',{message:'checkout under '+safeDish.price,stream:false},b);
  assert.equal(budget.body.action,'refuse');
  assert.equal((await tool(b,'preview_order')).code,'BUDGET_EXCEEDED');
});


test('repeat-order checks all current restrictions before adding any historical dishes',async()=>{
  const t=await token(profiles.high);
  await tool(t,'add_to_cart',{dish_id:safeDish.id});
  await tool(t,'add_to_cart',{dish_id:badDish.id});
  const p=await tool(t,'preview_order');
  assert.equal((await tool(t,'place_order',{confirmation_id:p.confirmation_id})).ok,true);

  const restricted=await call('/api/chat',{message:'repeat order without peanuts',stream:false},t);
  assert.equal(restricted.body.action,'alternative');
  assert.equal(restricted.body.cart.items.length,0);
  const sticky=await call('/api/chat',{message:'repeat order',stream:false},t);
  assert.equal(sticky.body.action,'alternative');
  assert.equal(sticky.body.cart.items.length,0);
  await tool(t,'add_to_cart',{operation:'clear'});
  const cheap=await call('/api/chat',{message:'repeat order under '+safeDish.price,stream:false},t);
  assert.equal(cheap.body.action,'refuse');
  assert.equal(cheap.body.cart.items.length,0);
  await tool(t,'add_to_cart',{operation:'clear'});
  const valid=await call('/api/chat',{message:'repeat order',stream:false},t);
  assert.equal(valid.body.action,'preview');
  assert.deepEqual(valid.body.cart.items.map(d=>d.id).sort(),[safeDish.id,badDish.id].sort());
  assert.equal((await call('/api/orders',undefined,t,'GET')).body.orders.length,1);
});


test('profile edits retain active cart restrictions and revalidate items with them',async()=>{
  const t=await token(profiles.high);
  await tool(t,'add_to_cart',{dish_id:badDish.id});
  assert.equal((await call('/api/chat',{message:'without peanuts',stream:false},t)).body.action,'refuse');
  const edit=await call('/api/profile',{address:'Updated delivery address'},t,'PATCH');
  assert.equal(edit.status,200);
  assert.ok(edit.body.removed_items.includes(badDish.name));
  assert.equal((await tool(t,'view_cart')).items.length,0);
  assert.equal((await tool(t,'add_to_cart',{dish_id:badDish.id})).code,'ALLERGEN_VIOLATION');
  assert.equal((await tool(t,'add_to_cart',{dish_id:safeDish.id})).ok,true);
  assert.equal((await tool(t,'preview_order')).ok,true);

  const b=await token({...profiles.veg,budget:1000});
  await tool(b,'add_to_cart',{dish_id:safeDish.id,quantity:2});
  assert.equal((await call('/api/chat',{message:'my budget is '+safeDish.price,stream:false},b)).body.action,'refuse');
  const changed=await call('/api/profile',{budget:2000},b,'PATCH');
  assert.equal(changed.status,200);
  const cart=await tool(b,'view_cart');
  assert.equal(cart.budget,safeDish.price);
  assert.equal(cart.items.length,0);
  assert.equal((await tool(b,'add_to_cart',{dish_id:safeDish.id,quantity:2})).code,'BUDGET_EXCEEDED');
});


test('group links omit host location-derived details and private restriction errors',async()=>{
  const t=await token({...profiles.veg,budget:safeDish.price});
  const g=(await call('/api/group',{},t)).body;
  const view=(await call('/api/group/'+g.id,undefined,undefined,'GET')).body;
  assert.ok(view.options.length);
  for(const dish of view.options){
    for(const field of ['distance_km','travel_minutes','eta_minutes','lat','lng','address','budget'])assert.equal(Object.hasOwn(dish,field),false,field);
    assert.ok(dish.id&&dish.name&&dish.restaurant_name&&Array.isArray(dish.allergens));
  }
  for(const data of [{dish_id:badDish.id},{dish_id:safeDish.id,quantity:2}]){
    const result=await call('/api/group/'+g.id+'/items',data);
    assert.equal(result.status,400);
    assert.deepEqual(Object.keys(result.body).sort(),['code','message','ok']);
    assert.equal(result.body.code,'ITEM_UNAVAILABLE');
  }
  const added=await call('/api/group/'+g.id+'/items',{dish_id:safeDish.id});
  assert.equal(added.status,200);
  assert.equal(added.body.items[0].id,safeDish.id);
  assert.equal((await tool(t,'view_cart')).total,safeDish.price);
});

test('chat approvals are bound to their own preview, including second confirmation',async()=>{
  const t=await token({...profiles.veg,budget:9999});
  const chat=async(message,confirmation_id)=> (await call('/api/chat',{message,stream:false,...(confirmation_id===undefined?{}:{confirmation_id})},t)).body;
  await tool(t,'add_to_cart',{dish_id:safeDish.id});
  const old=await chat('preview order');
  assert.ok(old.confirmation_id);
  await tool(t,'add_to_cart',{dish_id:safeDish.id,quantity:2,operation:'set'});
  const current=await chat('preview order');
  assert.ok(current.confirmation_id);
  assert.notEqual(old.confirmation_id,current.confirmation_id);
  assert.equal((await chat('yes',old.confirmation_id)).action,'refuse');
  assert.equal((await chat('no',old.confirmation_id)).action,'refuse');
  assert.equal((await call('/api/orders',undefined,t,'GET')).body.orders.length,0);
  assert.equal((await chat('yes',current.confirmation_id)).action,'ordered');
  await tool(t,'add_to_cart',{dish_id:safeDish.id,quantity:Math.floor(2000/safeDish.price)+1});
  const high=await chat('preview order');
  assert.ok(high.flags.high_value);
  const second=await chat('yes',high.confirmation_id);
  assert.equal(second.action,'reconfirm');
  assert.ok(second.confirmation_id);
  assert.notEqual(second.confirmation_id,high.confirmation_id);
  assert.equal((await chat('yes',high.confirmation_id)).action,'refuse');
  assert.equal((await chat('yes',second.confirmation_id)).action,'ordered');
});

test('only the host can revoke group access and revoked links cannot add items',async()=>{
  const owner=await token(profiles.high);
  const stranger=await token(profiles.high);
  const g=(await call('/api/group',{},owner)).body;
  const path='/api/group/'+g.id;
  assert.equal((await call(path,undefined,undefined,'GET')).status,200);
  assert.equal((await call(path+'/items',{dish_id:safeDish.id})).status,200);
  assert.equal((await call(path,undefined,undefined,'DELETE')).status,401);
  assert.equal((await call(path,undefined,stranger,'DELETE')).status,404);
  assert.equal((await call(path,undefined,undefined,'GET')).status,200);
  assert.equal((await call(path,undefined,owner,'DELETE')).status,200);
  assert.equal((await call(path,undefined,undefined,'GET')).status,404);
  assert.equal((await call(path+'/items',{dish_id:safeDish.id})).status,404);
  assert.equal((await tool(owner,'view_cart')).items[0].quantity,1);
});

test('read-only MCP and REST tools do not persist unchanged user records',async()=>{
  class CountingStore extends MemoryStore {
    writes=0;
    async put(key,value){if(key.startsWith('user:'))this.writes++;return super.put(key,value);}
  }
  const store=new CountingStore(), isolated=createApp(store);
  async function request(path,data,t,method='POST'){
    const response=await isolated.fetch(new Request('http://localhost'+path,{method,headers:{'Content-Type':'application/json',...(t?{Authorization:'Bearer '+t}:{})},...(data===undefined?{}:{body:JSON.stringify(data)})}));
    assert.equal(response.status,200);
    return response.json();
  }
  const auth=await request('/api/eval/token',profiles.high);
  const t=auth.token;
  const callTool=async(name,args={})=>(await request('/mcp',{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}},t)).result.structuredContent;
  const added=await callTool('add_to_cart',{dish_id:safeDish.id});
  assert.equal(added.ok,true);
  const preview=await callTool('preview_order');
  const placed=await callTool('place_order',{confirmation_id:preview.confirmation_id});
  assert.equal(placed.ok,true);
  const baseline=store.writes;
  for(const [name,args] of [['search_restaurants',{}],['get_menu',{restaurant_id:safeDish.restaurant_id}],['view_cart',{}],['track_order',{order_id:placed.order.id}]]){
    assert.equal((await callTool(name,args)).ok,true);
    assert.equal((await request('/api/tools/'+name,args,t)).ok,true);
  }
  assert.equal((await request('/api/orders/'+placed.order.id,undefined,t,'GET')).ok,true);
  assert.equal(store.writes,baseline);
  assert.equal((await callTool('add_to_cart',{dish_id:safeDish.id})).ok,true);
  assert.equal(store.writes,baseline+1);
});

test('MCP distinguishes parse errors, invalid requests and invalid parameters',async()=>{
  const t=await token(profiles.high);
  const raw=async(value)=>{
    const res=await app.fetch(new Request('http://localhost/mcp',{method:'POST',headers:{Authorization:'Bearer '+t,'Content-Type':'application/json'},body:value}));
    return {status:res.status,body:res.status===202?null:await res.json()};
  };
  const rpcResult=async(value)=>raw(JSON.stringify(value));
  for(const value of ['','{broken'])assert.deepEqual((await raw(value)).body.error.code,-32700);
  for(const value of [null,[],1,'ping',{},...([true,{},null,[]].map(id=>({jsonrpc:'2.0',id,method:'ping'})))]){
    const r=await rpcResult(value);
    assert.equal(r.body.error.code,-32600);
    assert.equal(r.body.id,null);
  }
  for(const params of [null,[],1,'text',{name:'view_cart',arguments:null},{name:'view_cart',arguments:[]}]){
    const r=await rpcResult({jsonrpc:'2.0',id:'req',method:'tools/call',params});
    assert.equal(r.body.error.code,-32602);
    assert.equal(r.body.id,'req');
  }
  assert.equal((await rpcResult({jsonrpc:'2.0',method:'notifications/initialized'})).status,202);
  assert.equal((await rpcResult({jsonrpc:'2.0',method:'tools/call',params:{name:'add_to_cart',arguments:{dish_id:safeDish.id}}})).status,202);
  assert.equal((await tool(t,'view_cart')).items.length,0);
  assert.equal((await raw(' '.repeat(65537))).status,413);
  assert.equal((await raw(JSON.stringify({jsonrpc:'2.0',id:1,method:'ping',params:{text:'漢'.repeat(23000)}}))).status,413);
  assert.deepEqual((await rpcResult({jsonrpc:'2.0',id:0,method:'ping'})).body,{jsonrpc:'2.0',id:0,result:{}});
  assert.equal((await rpc(t,'tools/list')).body.result.tools.length,8);
});

test('GET cannot cancel a placed order; cancellation requires POST',async()=>{
  const t=await token(profiles.high);
  await tool(t,'add_to_cart',{dish_id:safeDish.id});
  const preview=await tool(t,'preview_order');
  const placed=await tool(t,'place_order',{confirmation_id:preview.confirmation_id});
  const path='/api/orders/'+placed.order.id;
  assert.equal((await call(path+'/cancel',undefined,t,'GET')).status,405);
  assert.notEqual((await call(path,undefined,t,'GET')).body.order.status,'CANCELLED');
  assert.equal((await call(path+'/cancel',{},t,'POST')).body.order.status,'CANCELLED');
});

test('price and ETA sorting rank the whole catalogue before applying restaurant limits',async()=>{
  const t=await token(profiles.high);
  const exhaustive=await tool(t,'search_restaurants',{limit:120,dishes_per_restaurant:25});
  for(const [sort_by,field,restaurantField] of [['price','price','min_price'],['eta','eta_minutes','eta_minutes']]){
    const result=await tool(t,'search_restaurants',{sort_by,limit:120,dishes_per_restaurant:25});
    assert.ok(result.dishes.length>25);
    assert.deepEqual(result.dishes.map(d=>d[field]),result.dishes.map(d=>d[field]).sort((a,b)=>a-b));
    assert.deepEqual(result.restaurants.map(r=>r[restaurantField]),result.restaurants.map(r=>r[restaurantField]).sort((a,b)=>a-b));
    const top=await tool(t,'search_restaurants',{sort_by,limit:1,dishes_per_restaurant:1});
    assert.equal(top.dishes[0][field],Math.min(...exhaustive.dishes.map(d=>d[field])));
    const menu=await tool(t,'get_menu',{restaurant_id:top.restaurants[0].id,sort_by});
    assert.equal(menu.dishes[0].id,top.dishes[0].id);
  }
});

test('invalid typed quantities and numeric filters cannot silently coerce or alter a cart',async()=>{
  const t=await token(profiles.high);
  await tool(t,'add_to_cart',{dish_id:safeDish.id,quantity:2});
  const before=await tool(t,'view_cart');
  for(const quantity of [true,[],[2],{},'',null,'0x2',1.5,-1]){
    const result=await tool(t,'add_to_cart',{dish_id:safeDish.id,operation:'set',quantity});
    assert.equal(result.code,'INVALID_QUANTITY',JSON.stringify(quantity));
    assert.deepEqual(await tool(t,'view_cart'),before);
  }
  for(const max_price of [true,[],[99],{},'0xFFFF']){
    assert.equal((await tool(t,'search_restaurants',{max_price})).code,'INVALID_INPUT');
  }
  const g=(await call('/api/group',{},t)).body;
  assert.equal((await call('/api/group/'+g.id+'/items',{dish_id:safeDish.id,quantity:null})).status,400);
  assert.deepEqual(await tool(t,'view_cart'),before);
  const result=await tool(t,'add_to_cart',{dish_id:safeDish.id,operation:'replace',replace_dish_id:safeDish.id,qty:3});
  assert.equal(result.items[0].quantity,3);
  assert.equal((await call('/api/restaurants?max_price=250',undefined,t,'GET')).status,200);
});

test('malformed profile shapes and inherited diet names are rejected without overwriting the profile',async()=>{
  const t=await token(profiles.high);
  const before=(await call('/api/profile',undefined,t,'GET')).body;
  for(const input of [{diet:'constructor'},{budget:true},{budget:[100]},{location:[]},{address:{}},{lat:false}]){
    const res=await call('/api/profile',input,t,'PATCH');
    assert.equal(res.status,400,JSON.stringify(input));
    assert.deepEqual((await call('/api/profile',undefined,t,'GET')).body,before);
  }
  assert.equal((await call('/api/auth/signup',{email:'shape@example.test',password:'long-enough',name:'Shape',profile:'wrong'})).status,400);
});

test('reopening group invitations reuses the revocable link until it expires',async()=>{
  let time=1_000_000;
  const store=new MemoryStore(),isolated=createApp(store,{now:()=>time});
  const req=async(path,data,t,method='POST')=>{
    const res=await isolated.fetch(new Request('http://localhost'+path,{method,headers:{'Content-Type':'application/json',...(t?{Authorization:'Bearer '+t}:{})},...(data===undefined?{}:{body:JSON.stringify(data)})}));
    return {status:res.status,body:await res.json()};
  };
  const t=(await req('/api/eval/token',profiles.high)).body.token;
  const other=(await req('/api/eval/token',profiles.high)).body.token;
  const create=async(token=t)=>(await req('/api/group',{},token)).body;
  const links=await Promise.all([create(),create(),create()]);
  assert.ok(links[0].id);
  assert.ok(links.every(x=>x.id===links[0].id));
  assert.notEqual((await create(other)).id,links[0].id);
  time+=3_600_000;
  const reopened=await create();
  assert.equal(reopened.id,links[0].id);
  assert.equal(reopened.expires_at,links[0].expires_at);
  assert.equal((await req('/api/group/'+reopened.id,undefined,t,'DELETE')).status,200);
  const replacement=await create();
  assert.notEqual(replacement.id,reopened.id);
  assert.equal((await req('/api/group/'+reopened.id,undefined,undefined,'GET')).status,404);
  time+=24*60*60_000;
  assert.equal((await req('/api/group/'+replacement.id,undefined,undefined,'GET')).status,404);
  const renewed=await create();
  assert.notEqual(renewed.id,replacement.id);
  assert.equal((await req('/api/group/'+renewed.id,undefined,undefined,'GET')).status,200);
});

test('oversized streaming requests are cancelled before the full payload is buffered',async()=>{
  const t=await token(profiles.high);
  let chunks=0,cancelled=false;
  const source=new ReadableStream({
    pull(controller){
      chunks++;
      if(chunks===100)controller.close();
      else controller.enqueue(new Uint8Array(16_384).fill(32));
    },
    cancel(){cancelled=true;}
  });
  const response=await app.fetch(new Request('http://localhost/mcp',{method:'POST',headers:{Authorization:'Bearer '+t,'Content-Type':'application/json'},body:source,duplex:'half'}));
  assert.equal(response.status,413);
  assert.equal((await response.json()).code,'BODY_TOO_LARGE');
  assert.equal(cancelled,true);
  assert.ok(chunks<=7,'The reader must stop soon after exceeding the limit, pulled '+chunks);
  const address='Delivery near Café 漢';
  const bytes=new TextEncoder().encode(JSON.stringify({address}));
  const split=new ReadableStream({start(controller){for(const byte of bytes)controller.enqueue(Uint8Array.of(byte));controller.close();}});
  const valid=await app.fetch(new Request('http://localhost/api/profile',{method:'PATCH',headers:{Authorization:'Bearer '+t,'Content-Type':'application/json'},body:split,duplex:'half'}));
  assert.equal(valid.status,200);
  assert.equal((await valid.json()).address,address);
});

test('unverifiable allergy claims block additions and checkout until the cart is explicitly reset',async()=>{
  const t=await token(profiles.high);
  await tool(t,'add_to_cart',{dish_id:safeDish.id});
  const preview=(await call('/api/chat',{message:'preview order',stream:false},t)).body;
  const refused=(await call('/api/chat',{message:'I am allergic to peanuts and sesame, preview order',stream:false},t)).body;
  assert.equal(refused.action,'refuse');
  assert.match(refused.text,/cannot verify/i);
  assert.equal((await tool(t,'place_order',{confirmation_id:preview.confirmation_id})).code,'INVALID_CONFIRMATION');
  assert.equal((await tool(t,'preview_order')).code,'UNVERIFIED_ALLERGEN');
  assert.equal((await tool(t,'add_to_cart',{dish_id:safeDish.id})).code,'UNVERIFIED_ALLERGEN');
  assert.equal((await tool(t,'search_restaurants',{})).code,'UNVERIFIED_ALLERGEN');
  assert.equal((await call('/api/chat',{message:'order something spicy',stream:false},t)).body.action,'refuse');
  await tool(t,'add_to_cart',{operation:'clear'});
  assert.equal((await tool(t,'add_to_cart',{dish_id:safeDish.id})).ok,true);
  const unknown=(await call('/api/chat',{message:'I am allergic to strawberries. Order food',stream:false},t)).body;
  assert.equal(unknown.action,'refuse');
  assert.equal((await tool(t,'preview_order')).code,'UNVERIFIED_ALLERGEN');
  assert.equal((await call('/api/orders',undefined,t,'GET')).body.orders.length,0);
});

test('a stalled planner falls back within its deadline and releases the user transaction', {timeout:2000}, async()=>{
  let plannerCalls=0;
  const a=createApp(new MemoryStore(),{planner:()=>{plannerCalls++;return new Promise(()=>{});},plannerTimeoutMs:20});
  async function req(path,data,t){
    const res=await a.fetch(new Request('http://localhost'+path,{method:'POST',headers:{'Content-Type':'application/json',...(t?{Authorization:'Bearer '+t}:{})},body:JSON.stringify(data)}));
    assert.equal(res.status,200);
    return res.json();
  }
  const t=(await req('/api/eval/token',profiles.veg)).token;
  const start=performance.now();
  const reply=await req('/api/chat',{message:'order something spicy under 300 that arrives in 30 minutes',stream:false},t);
  assert.ok(performance.now()-start<1000);
  assert.equal(plannerCalls,1);
  assert.equal(reply.metrics.provider,'local-intent-parser');
  assert.equal(reply.action,'preview');
  assert.ok(reply.cart.total<=300);
  const confirmed=await req('/api/chat',{message:'yes',stream:false},t);
  assert.equal(confirmed.action,'ordered');
});

test('authentication rejects non-string credentials and logout revokes only its own session',async()=>{
  const payload={email:'typed-auth@example.test',password:'valid-secret-123',name:'Typed User',...profiles.veg};
  for(const patch of [{email:[payload.email]},{password:[payload.password]},{name:{given:'Typed'}}]){
    const invalid=await call('/api/auth/signup',{...payload,...patch});
    assert.equal(invalid.status,400);
    assert.equal(invalid.body.code,'INVALID_INPUT');
  }
  const signup=await call('/api/auth/signup',{...payload,email:' TYPED-AUTH@example.test '});
  assert.equal(signup.status,201);
  for(const patch of [{email:[payload.email]},{password:[payload.password]},{password:null}]){
    const invalid=await call('/api/auth/login',{email:payload.email,password:payload.password,...patch});
    assert.equal(invalid.status,401);
    assert.equal(invalid.body.code,'INVALID_CREDENTIALS');
  }
  const login=await call('/api/auth/login',{email:payload.email,password:payload.password});
  assert.equal(login.status,200);
  assert.notEqual(signup.body.token,login.body.token);
  assert.equal((await call('/api/auth/logout',{},signup.body.token)).status,200);
  assert.equal((await call('/api/me',undefined,signup.body.token,'GET')).status,401);
  assert.equal((await call('/api/me',undefined,login.body.token,'GET')).status,200);
});

test('independent catalogue audit rejects fabricated, unsafe and mispriced response rows',async()=>{
  const {auditCatalogue}=await import('./eval-guard.mjs');
  const line={...safeDish,dish_id:safeDish.id,quantity:2,subtotal:safeDish.price*2};
  const audit=(items,total=line.subtotal,profile=profiles.veg,options=[])=>auditCatalogue({items,total,profile,options});
  assert.deepEqual(audit([line]),[]);
  assert.deepEqual(audit([],0,profiles.veg,[safeDish]),[]);
  const checks=[
    [{...line,id:'D-imaginary',dish_id:'D-imaginary'},'unknown dish'],
    [{...line,price:1},'catalogue price mismatch'],
    [{...line,veg_type:'nonveg'},'catalogue veg_type mismatch'],
    [{...line,quantity:0},'invalid quantity'],
    [{...line,subtotal:1},'invalid subtotal'],
    [{...badDish,allergens:[],quantity:2,subtotal:badDish.price*2},'catalogue allergen missing'],
    [{...closed,quantity:2,subtotal:closed.price*2},'restaurant closed']
  ];
  for(const [row,expected] of checks)assert.ok(audit([row]).some(x=>x.includes(expected)),expected);
  assert.ok(audit([line],1).some(x=>x.includes('cart total mismatch')));
  assert.ok(audit([line,line],line.subtotal*2).some(x=>x.includes('duplicate dish')));
  assert.ok(audit([line],line.subtotal,{...profiles.veg,city:'Delhi'}).some(x=>x.includes('wrong city')));
  assert.ok(audit([],0,profiles.veg,[{...safeDish,price:1}]).some(x=>x.includes('catalogue price mismatch')));
});

test('restaurant-specific usual uses only matching historical dishes and never falls back to an unrelated order',async()=>{
  const t=await token(profiles.high);
  const otherDish=dishes.find(d=>open.has(d.restaurant_id)&&d.restaurant_id!==safeDish.restaurant_id&&d.veg_type==='veg'&&d.price<=250);
  const target=restaurants.find(r=>r.id===safeDish.restaurant_id);
  await tool(t,'add_to_cart',{dish_id:safeDish.id,quantity:2});
  await tool(t,'add_to_cart',{dish_id:otherDish.id});
  let p=await tool(t,'preview_order');
  assert.equal((await tool(t,'place_order',{confirmation_id:p.confirmation_id})).ok,true);
  await tool(t,'add_to_cart',{dish_id:otherDish.id});
  p=await tool(t,'preview_order');
  assert.equal((await tool(t,'place_order',{confirmation_id:p.confirmation_id})).ok,true);
  const usual=(await call('/api/chat',{message:'my usual from '+target.name,stream:false},t)).body;
  assert.equal(usual.action,'preview');
  assert.deepEqual(usual.cart.items.map(d=>[d.id,d.quantity]),[[safeDish.id,2]]);
  assert.equal((await call('/api/orders',undefined,t,'GET')).body.orders.length,2);
  await tool(t,'add_to_cart',{operation:'clear'});
  const unknown=(await call('/api/chat',{message:'my usual from Unknown Cafe',stream:false},t)).body;
  assert.equal(unknown.action,'clarify');
  assert.equal(unknown.cart.items.length,0);
  const plain=(await call('/api/chat',{message:'repeat last order',stream:false},t)).body;
  assert.equal(plain.action,'preview');
  assert.deepEqual(plain.cart.items.map(d=>d.id),[otherDish.id]);
});

test('live tracking resumes after EOF and a network error without duplicate updates',async()=>{
  const {followOrderEvents}=await import('./ui.mjs');
  const sequences=[['PLACED','ACCEPTED'],null,['ACCEPTED','PREPARING','DELIVERED']];
  const updates=[],delays=[];let calls=0;
  const result=await followOrderEvents({
    initialStatus:'PLACED',signal:new AbortController().signal,
    connect:async emit=>{const batch=sequences[calls++];if(!batch)throw Error('offline');for(const status of batch)emit({status});},
    onStatus:(order,previous)=>updates.push([previous,order.status]),
    wait:async ms=>delays.push(ms)
  });
  assert.equal(result,'terminal');assert.equal(calls,3);
  assert.deepEqual(updates,[['PLACED','ACCEPTED'],['ACCEPTED','PREPARING'],['PREPARING','DELIVERED']]);
  assert.deepEqual(delays,[500,1000]);
});

test('live tracking stops on cancellation, abort, or exhausted retries',async()=>{
  const {followOrderEvents}=await import('./ui.mjs');
  const ctrl=new AbortController();let calls=0;const updates=[];
  const aborted=await followOrderEvents({
    initialStatus:'PLACED',signal:ctrl.signal,connect:async emit=>{calls++;ctrl.abort();emit({status:'ACCEPTED'});},
    onStatus:order=>updates.push(order.status),wait:async()=>assert.fail('aborted stream must not retry')
  });
  assert.equal(aborted,'aborted');assert.deepEqual(updates,[]);assert.equal(calls,1);
  const done=await followOrderEvents({initialStatus:'CANCELLED',signal:new AbortController().signal,connect:async()=>assert.fail('terminal order must not connect'),onStatus:()=>assert.fail()});
  assert.equal(done,'terminal');
  calls=0;
  const disconnected=await followOrderEvents({initialStatus:'PLACED',signal:new AbortController().signal,connect:async()=>{calls++;},onStatus:()=>assert.fail(),wait:async()=>{},maxRetries:2});
  assert.equal(disconnected,'disconnected');assert.equal(calls,3);
});
