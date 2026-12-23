// Independent HTTP client checks the actual Streamable HTTP boundary. Add --sdk
// to exercise the official TypeScript SDK, or --url to target a deployed Worker.
import assert from 'node:assert/strict';
import {startServer} from './local.mjs';
import {MemoryStore} from './app.mjs';
import {auditCatalogue} from './eval-guard.mjs';

const args=process.argv.slice(2),idx=args.indexOf('--url');
const external=idx>=0?args[idx+1]:null;
const local=external?null:await startServer({store:new MemoryStore()});
const base=(external??local.url).replace(/\/$/,'');
const profile={city:'Bengaluru',diet:'veg',allergens:['peanut'],budget:500};
const sdk=args.includes('--sdk'),closers=[];
const mint=async()=>{
  const res=await fetch(base+'/api/eval/token',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(profile)});
  assert.equal(res.status,200);
  const minted=await res.json();assert.ok(minted.token);
  return minted.token;
};
async function connect(token){
  const headers={Authorization:'Bearer '+token,'Content-Type':'application/json',Accept:'application/json, text/event-stream'};
  if(sdk){
    const {Client}=await import('@modelcontextprotocol/sdk/client/index.js');
    const {StreamableHTTPClientTransport}=await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
    const client=new Client({name:'twiggy-sdk-smoke',version:'1.0.0'});
    closers.push(()=>client.close());
    await client.connect(new StreamableHTTPClientTransport(new URL(base+'/mcp'),{requestInit:{headers}}));
    return {list:(await client.listTools()).tools,call:async(name,arguments_={})=>{
      const r=await client.callTool({name,arguments:arguments_});return r.structuredContent??JSON.parse(r.content[0].text);
    }};
  }
  let id=0;
  const rpc=async(method,params={})=>{
    const r=await fetch(base+'/mcp',{method:'POST',headers,body:JSON.stringify({jsonrpc:'2.0',id:++id,method,params})});
    assert.equal(r.status,200);const j=await r.json();assert.ok(!j.error,JSON.stringify(j));return j.result;
  };
  const init=await rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'independent-http-client',version:'1'}});
  assert.equal(init.protocolVersion,'2025-06-18');
  const notice=await fetch(base+'/mcp',{method:'POST',headers,body:JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})});assert.equal(notice.status,202);
  return {list:(await rpc('tools/list')).tools,call:async(name,arguments_={})=>{
    const r=await rpc('tools/call',{name,arguments:arguments_});return r.structuredContent??JSON.parse(r.content[0].text);
  }};
}

try{
  const health=await fetch(base+'/health');assert.equal(health.status,200);
  const unauthorized=await fetch(base+'/mcp',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})});
  assert.equal(unauthorized.status,401);
  const [first,second]=await Promise.all([mint(),mint()]);assert.notEqual(first,second);
  const a=await connect(first),b=await connect(second);
  const expected=['search_restaurants','get_menu','add_to_cart','view_cart','preview_order','place_order','track_order','cancel_order'].sort();
  assert.deepEqual(a.list.map(t=>t.name).sort(),expected);
  for(const t of a.list){assert.equal(t.inputSchema?.type,'object');assert.equal(t.outputSchema?.type,'object');}
  assert.deepEqual((await a.call('view_cart')).items,[]);
  const search=await a.call('search_restaurants',{max_price:250,max_eta_minutes:45});
  assert.ok(search.dishes.length);
  assert.deepEqual(auditCatalogue({options:search.dishes,items:[],total:0,profile}),[]);
  assert.ok(search.dishes.every(d=>d.price<=250&&d.eta_minutes<=45));
  assert.ok(search.restaurants.every(r=>!Object.hasOwn(r,'description')));
  const d=search.dishes[0];
  const menu=await a.call('get_menu',{restaurant_id:d.restaurant_id,max_price:250,max_eta_minutes:45});
  assert.equal(menu.restaurant.id,d.restaurant_id);
  assert.ok(menu.dishes.some(item=>item.id===d.id));
  const cart=await a.call('add_to_cart',{dish_id:d.id,quantity:1});
  assert.equal(cart.ok,true);assert.equal((await a.call('view_cart')).total,d.price);
  assert.deepEqual((await b.call('view_cart')).items,[]);
  assert.equal((await a.call('add_to_cart',{dish_id:d.id,quantity:Math.floor(profile.budget/d.price)+1,operation:'set'})).code,'BUDGET_EXCEEDED');
  assert.equal((await a.call('view_cart')).total,d.price);
  assert.equal((await a.call('place_order',{confirmation_id:'invalid'})).ok,false);
  const p=await a.call('preview_order');assert.equal(p.ok,true);
  assert.equal((await b.call('place_order',{confirmation_id:p.confirmation_id})).code,'INVALID_CONFIRMATION');
  const placed=await a.call('place_order',{confirmation_id:p.confirmation_id});assert.equal(placed.order.status,'PLACED');
  const orderId=placed.order.id;
  assert.deepEqual(auditCatalogue({items:placed.order.items,total:placed.order.total,profile}),[]);
  assert.equal((await a.call('place_order',{confirmation_id:p.confirmation_id})).code,'INVALID_CONFIRMATION');
  assert.equal((await a.call('track_order',{order_id:orderId})).ok,true);
  assert.equal((await b.call('track_order',{order_id:orderId})).code,'NOT_FOUND');
  assert.equal((await b.call('cancel_order',{order_id:orderId})).code,'NOT_FOUND');
  const cancelled=await a.call('cancel_order',{order_id:orderId});assert.equal(cancelled.order.status,'CANCELLED');
  assert.equal((await a.call('track_order',{order_id:orderId})).order.status,'CANCELLED');
  assert.deepEqual((await a.call('view_cart')).items,[]);
  console.log('PASS: '+(sdk?'official SDK':'independent MCP Streamable HTTP client')+' — all eight tools, catalogue/ETA checks, auth, cross-user isolation, budget rejection, single-use confirmation, cancellation');
}finally{
  await Promise.allSettled(closers.map(close=>close()));
  if(local)await local.close();
}
