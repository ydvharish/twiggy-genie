// An independent HTTP client exercises the actual Streamable HTTP boundary.
// Optionally use the official MCP TypeScript SDK: npm install --no-save @modelcontextprotocol/sdk
// then node mcp-smoke.mjs --sdk. Also accepts --url https://your-worker.workers.dev.
import assert from 'node:assert/strict';
import {startServer} from './local.mjs';
import {MemoryStore} from './app.mjs';
const args=process.argv.slice(2),idx=args.indexOf('--url');const external=idx>=0?args[idx+1]:null;const local=external?null:await startServer({store:new MemoryStore()});const base=(external??local.url).replace(/\/$/,'');
try{
  const minted=await fetch(base+'/api/eval/token',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({city:'Bengaluru',diet:'veg',allergens:['peanut'],budget:500})}).then(r=>r.json());assert.ok(minted.token);
  const headers={Authorization:'Bearer '+minted.token,'Content-Type':'application/json',Accept:'application/json, text/event-stream'};
  let call,list,close=()=>{};
  if(args.includes('--sdk')){
    const {Client}=await import('@modelcontextprotocol/sdk/client/index.js');const {StreamableHTTPClientTransport}=await import('@modelcontextprotocol/sdk/client/streamableHttp.js');const client=new Client({name:'twiggy-sdk-smoke',version:'1.0.0'});await client.connect(new StreamableHTTPClientTransport(new URL(base+'/mcp'),{requestInit:{headers}}));list=(await client.listTools()).tools;call=async(name,arguments_)=>{const r=await client.callTool({name,arguments:arguments_});return r.structuredContent??JSON.parse(r.content[0].text);};close=()=>client.close();
  }else{
    let id=0;const rpc=async(method,params={})=>{const r=await fetch(base+'/mcp',{method:'POST',headers,body:JSON.stringify({jsonrpc:'2.0',id:++id,method,params})});assert.equal(r.status,200);const j=await r.json();assert.ok(!j.error,JSON.stringify(j));return j.result;};const init=await rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'independent-http-client',version:'1'}});assert.equal(init.protocolVersion,'2025-06-18');const notice=await fetch(base+'/mcp',{method:'POST',headers,body:JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})});assert.equal(notice.status,202);list=(await rpc('tools/list')).tools;call=async(name,arguments_)=>{const r=await rpc('tools/call',{name,arguments:arguments_});return r.structuredContent??JSON.parse(r.content[0].text);};
  }
  assert.equal(list.length,8);const search=await call('search_restaurants',{max_price:250,max_eta_minutes:45});assert.ok(search.dishes.length);const d=search.dishes[0];const cart=await call('add_to_cart',{dish_id:d.id,quantity:1});assert.equal(cart.ok,true);assert.equal((await call('place_order',{confirmation_id:'invalid'})).ok,false);const p=await call('preview_order',{});assert.equal(p.ok,true);const order=await call('place_order',{confirmation_id:p.confirmation_id});assert.equal(order.order.status,'PLACED');assert.equal((await call('track_order',{order_id:order.order.id})).ok,true);await close();console.log('PASS: '+(args.includes('--sdk')?'official SDK':'independent MCP Streamable HTTP client')+' initialize → tools/list → search → cart → reject invalid confirmation → preview → place → track');
}finally{if(local)await local.close();}
