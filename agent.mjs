import {D,R,CITIES,ALLERGENS,canon,matchesName,cartView,dispatch,quantityWords,normalizeAllergens,profileFrom,safety,setConstraints,invalidate} from './core.mjs';

const names=[...new Set([...D.values()].map(d=>d.name))].sort((a,b)=>b.length-a.length);const rnames=[...new Set([...R.values()].map(r=>r.name))].sort((a,b)=>b.length-a.length);const cuisines=[...new Set([...R.values()].map(r=>r.cuisine))];
const esc=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const includes=(str,word)=>new RegExp('(?:^|\\s)'+esc(canon(word))+'(?:s|es)?(?:$|\\s)','iu').test(str);
const num=(x)=>/^\d+$/.test(x??'')?Number(x):quantityWords[x]??null;
const allergenWords={peanut:['peanut','peanuts','groundnut','groundnuts','moongfali'],dairy:['dairy','milk','doodh','lactose'],egg:['egg','eggs','anda'],gluten:['gluten','wheat','maida'],shellfish:['shellfish','prawn','prawns','shrimp','crab'],soy:['soy','soya','soybean'],tree_nut:['tree nut','tree nuts','cashew','almond','nuts']};
const allergyAliases=new Map(Object.entries(allergenWords).flatMap(([a,words])=>words.map(w=>[w,[a]])));
allergyAliases.set('nut',['peanut','tree_nut']);allergyAliases.set('nuts',['peanut','tree_nut']);
const allergenWord='\\b(?:'+[...allergyAliases.keys()].sort((a,b)=>b.length-a.length).map(esc).join('|')+')\\b';
function allergyFilters(message){
  // Preserve commas so a single exclusion can cover a coordinated list.
  const t=String(message).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N},]+/gu,' ').trim();
  const result=new Set();const add=value=>{for(const match of value.matchAll(new RegExp(allergenWord,'gi')))for(const a of allergyAliases.get(match[0])??[])result.add(a);};
  const separator='(?:\\s*,\\s*(?:(?:and|or)\\s+)?|\\s+(?:and|or)\\s+)';
  const list=allergenWord+'(?:'+separator+'(?:any\\s+)?'+allergenWord+')*';
  const prefixed=new RegExp('\\b(?:no|without|avoid|allergic to|allergy to|allergic|exclude|cannot eat|can t eat|bina|nahi)\\s+(?:any\\s+)?('+list+')','gi');
  for(const match of t.matchAll(prefixed))add(match[1]);
  for(const match of t.matchAll(new RegExp('('+allergenWord+')\\s+(?:free|allergy)\\b','gi')))add(match[1]);
  return [...result];
}
// An explicit allergy that cannot be mapped to the catalogue's seven supported
// allergen categories must never be silently ignored.
function hasUnverifiedAllergy(message){
  const t=String(message).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N},.!?;]+/gu,' ').trim();
  const known=new RegExp('^(?:any\\s+)?'+allergenWord,'i');
  const clause=/^(?:i\b|we\b|please\b|order\b|preview\b|checkout\b|review\b|want\b|need\b|under\b|within\b|give\b|get\b|show\b|find\b|recommend\b|make\b|no\b|without\b)/i;
  for(const claim of t.matchAll(/\b(?:allergic to|allergy to|allergic)\s+/gi)){
    let tail=t.slice(claim.index+claim[0].length);
    let match=tail.match(known);if(!match)return true;
    tail=tail.slice(match[0].length);
    while(true){
      const sep=tail.match(/^\s*(?:,\s*(?:(?:and|or)\s+)?|(?:and|or)\s+)/i);if(!sep)break;
      tail=tail.slice(sep[0].length);match=tail.match(known);
      if(!match){if(tail&&!clause.test(tail)&&! /^[.!?;]/.test(tail))return true;break;}
      tail=tail.slice(match[0].length);
    }
  }
  return false;
}
export function parseIntent(message){
  const t=canon(message);const p={action:'order',query:'',restaurant_name:'',cuisine:'',quantity:1,allergens:allergyFilters(message),unverifiedAllergy:hasUnverifiedAllergy(message)};
  if(/^(yes|y|yeah|yep|confirm|confirmed|place it|place the order|go ahead|haan|han|ha|ji haan|हाँ|हां)( please| place (the |my )?order| confirm| go ahead| kar do| karo)?$/.test(t))return {...p,action:'confirm'};
  if(/^(no|nah|not now|no thanks|nahi|नहीं|cancel checkout|don t order)$/.test(t))return {...p,action:'decline'};
  if(/\b(cancel|cancel karo|रद्द)\b/.test(t)&&!/cart/.test(t))return {...p,action:'cancel',order_id:message.match(/TG-[a-f0-9]+/i)?.[0]?.toUpperCase()};
  if(/\b(track|tracking|where is|status|delivery status|kahan|कहाँ)\b/.test(t))return {...p,action:'track',order_id:message.match(/TG-[a-f0-9]+/i)?.[0]?.toUpperCase()};
  if(/\b(clear|empty|reset)\b.*\bcart\b/.test(t))return {...p,action:'clear'};
  if(/^(show|view|what s in|check) (my |the )?cart$/.test(t))return {...p,action:'cart'};
  if(/\b(checkout|preview|review order)\b/.test(t))p.action='preview';
  else if(/\b(usual|last order|repeat order|reorder|same as last)\b/.test(t))p.action='usual';
  else if(/\b(swap|replace|instead|less spicy|milder|kam teekha)\b/.test(t))p.action='swap';
  else if(/\b(remove|delete|hatao)\b/.test(t))p.action='remove';
  else if(/\b(make it|make that|change quantity|quantity to|kar do|kardo)\b/.test(t))p.action='edit';
  else if(/^(show|find|search|suggest|recommend|what|which|list|browse)\b/.test(t))p.action='recommend';
  const qty=t.match(/\b(?:order|get me|add|want|make it|make that|quantity to|for|give me|need)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten|ek|do|teen|chaar|paanch)\b/i)||t.match(/\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:portions?|plates?|servings?|people|persons?)\b/);if(qty)p.quantity=Math.min(100,num(qty[1])??1);
  // Time and money share qualifiers such as "under" and "within". Skip minute values and keep looking for a price.
  const price=[...message.matchAll(/(?:under|below|within|maximum|max|budget(?: of| is)?|less than|upto|up to|not over|तक)\s*(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d+)?)/gi)].find(m=>!/^\s*(?:-\s*)?(?:minutes?|mins?)\b/i.test(message.slice(m.index+m[0].length)))||message.match(/(?:₹|rs\.?|inr)\s*([\d,]+)\s*(?:budget|or less|se kam|tak)/i);if(price)p.budget=Number(price[1].replaceAll(',',''));
  const eta=t.match(/\b(?:in|within|under|below|before|max(?:imum)?|less than|up to|upto|not over)\s+(\d+)\s*(?:minutes?|mins?)\b/);if(eta)p.max_eta_minutes=Number(eta[1]);
  if(/\b(jain|जैन)\b/.test(t))p.diet='jain';else if(/\b(vegetarian|veg|shakahari|शाकाहारी)\b/.test(t)&&!/\bnon veg\b/.test(t))p.diet='veg';else if(/\beggetarian\b/.test(t))p.diet='eggetarian';
  if(/\b(spicy|teekha|tikha|मसालेदार)\b/.test(t)&&!/\b(less spicy|not spicy|non spicy|mild|kam teekha)\b/.test(t))p.min_spice=4;
  if(/\b(less spicy|not spicy|mild|milder|kam teekha|light)\b/.test(t))p.max_spice=3;
  const city=Object.keys(CITIES).find(c=>includes(t,c));if(city)p.city=city;
  const restaurant=rnames.find(n=>includes(t,n));if(restaurant)p.restaurant_name=restaurant;
  else {const r=message.match(/\bfrom\s+([a-z][a-z ]+?\s+\d+)\b/i);if(r)p.restaurant_name=r[1];}
  const dish=names.find(n=>includes(t,n));if(dish)p.query=dish;
  else {const common=['chicken biryani','paneer biryani','veg biryani','egg fried rice','prawn curry','fried rice','masala dosa','paneer tikka','butter chicken','chicken','biryani','paneer','dosa','pizza','burger','noodles','momos','idli','rice','dal','roti','samosa','pasta','salad','ice cream','gulab jamun','thali','prawn','egg'];p.query=common.find(n=>includes(t,n))??'';}
  const cuisine=cuisines.find(c=>includes(t,c));if(cuisine)p.cuisine=cuisine;
  if(/\b(dessert|desserts|sweet|mithai|meetha|मीठा)\b/.test(t)&&!p.query)p.cuisine='Desserts';
  if(/\b(chinese)\b/.test(t))p.cuisine='Chinese';
  if(/\b(south indian|dosa|idli)\b/.test(t)&&!p.cuisine)p.cuisine='South Indian';
  const meaningful=p.query||p.restaurant_name||p.cuisine||p.budget||p.max_eta_minutes||p.diet||p.allergens.length||p.min_spice||p.max_spice||/\b(breakfast|lunch|dinner|snack|healthy|meal|khana|food)\b/.test(t);
  if(!meaningful&&['order','recommend'].includes(p.action))p.action='clarify';
  return p;
}

const plannerSchema={type:'object',properties:{action:{type:'string',enum:['order','recommend','clarify','edit','swap','remove','cart','preview','usual']},query:{type:'string'},restaurant_name:{type:'string'},cuisine:{type:'string'},quantity:{type:'integer'},budget:{type:'number'},max_eta_minutes:{type:'integer'},min_spice:{type:'integer'},max_spice:{type:'integer'},diet:{type:'string',enum:['veg','jain','eggetarian','nonveg']},allergens:{type:'array',items:{type:'string',enum:ALLERGENS}}},required:['action']};
const plannerTool={type:'function',function:{name:'interpret_order_request',description:'Extract search intent and explicit food constraints from the current user utterance. Never confirm checkout, claim a dish exists, or relax profile restrictions. Use clarify if meaning is unclear.',parameters:plannerSchema}};
export function makePlanner(env={}){
  if(!env.AI&&!env.LLM_API_KEY)return null;
  return async (message,profile,history)=>{
    const messages=[{role:'system',content:'You interpret food-order requests for Twiggy. Call interpret_order_request once. Extract only explicit constraints (no guessed budget, no guessed quantity). No checkout or payment. Use clarify when ambiguous; preserve dish names, restaurant names and Hinglish meaning. User profile restrictions are authoritative.'},{role:'user',content:JSON.stringify({request:message,profile:{diet:profile.diet,city:profile.city,allergens:profile.allergens,budget:profile.budget},recent:history.slice(-4)})}];
    let data,provider;
    if(env.LLM_API_KEY){provider='openai-compatible';const result=await fetch((env.LLM_BASE_URL||'https://api.groq.com/openai/v1').replace(/\/$/,'')+'/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+env.LLM_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({model:env.LLM_MODEL||'llama-3.3-70b-versatile',messages,tools:[plannerTool],tool_choice:'auto',temperature:0,max_tokens:450}),signal:AbortSignal.timeout(8000)});if(!result.ok)throw Error('Provider unavailable');data=await result.json();}
    else {provider='workers-ai';data=await env.AI.run(env.WORKERS_AI_MODEL||'@cf/meta/llama-3.3-70b-instruct-fp8-fast',{messages,tools:[plannerTool],temperature:0,max_tokens:450});}
    const calls=data.choices?.[0]?.message?.tool_calls??data.tool_calls??data.response?.tool_calls??[];const first=calls[0];let args=first?.function?.arguments??first?.arguments;if(typeof args==='string')args=JSON.parse(args);if(!args||typeof args!=='object')throw Error('No structured tool call');
    const usage=data.usage??{};const input=usage.prompt_tokens??usage.input_tokens??null,output=usage.completion_tokens??usage.output_tokens??null;
    const cost=Number.isFinite(input)&&Number.isFinite(output)&&env.LLM_INPUT_USD_PER_M&&env.LLM_OUTPUT_USD_PER_M?(input*Number(env.LLM_INPUT_USD_PER_M)+output*Number(env.LLM_OUTPUT_USD_PER_M))/1e6:null;
    return {plan:args,usage:{provider,input_tokens:input,output_tokens:output,cost_usd:cost}};
  };
}
function mergePlan(base,model,message){const p={...base};if(!model||typeof model!=='object')return p;
  // Treat a model plan as a proposal, not a fact: semantic values must be
  // supported by the actual utterance AND catalogue. Generic descriptions
  // ("something spicy", "Jain lunch") are filters, not dish names.
  const t=canon(message);
  const grounded=value=>typeof value==='string'&&canon(value).length>1&&includes(t,value);
  const generic=new Set(['something','anything','food','meal','lunch','dinner','breakfast','snack','nice','good','tasty','spicy','light','healthy','veg','vegetarian','jain','nonveg','dessert','sweet','cuisine','restaurant','dish']);
  const query=typeof model.query==='string'?canon(model.query):'';
  if(!p.query&&query&&grounded(query)&&query.split(' ').some(w=>!generic.has(w))&&names.some(n=>matchesName(n,query)))p.query=model.query.slice(0,100);
  if(!p.restaurant_name&&grounded(model.restaurant_name)&&rnames.some(n=>canon(n)===canon(model.restaurant_name)))p.restaurant_name=model.restaurant_name.slice(0,100);
  if(!p.cuisine&&grounded(model.cuisine)&&cuisines.some(n=>canon(n)===canon(model.cuisine)))p.cuisine=model.cuisine.slice(0,100);
  // Never let the model turn "something nice" into an unrequested order.
  if(p.action==='clarify'&&(p.query||p.cuisine||p.restaurant_name)&&['order','recommend'].includes(model.action))p.action=model.action;
  // Numeric values may only supplement the deterministic parser if the
  // utterance actually contains the relevant figure and unit/intent marker.
  const hasNumber=n=>Number.isFinite(n)&&new RegExp('(?:^|\\s)'+esc(String(n))+'(?:$|\\s)').test(t);
  if(p.budget==null&&hasNumber(model.budget)&&/\b(budget|rupees|rs|inr|cost|price|under|below|within|afford)\b/.test(t)&&!/\b(?:minutes?|mins?)\b/.test(t))p.budget=model.budget;
  if(p.max_eta_minutes==null&&hasNumber(model.max_eta_minutes)&&/\b(minutes|minute|mins|min)\b/.test(t))p.max_eta_minutes=model.max_eta_minutes;
  if(p.min_spice==null&&Number.isInteger(model.min_spice)&&model.min_spice>=1&&model.min_spice<=5&&/\b(fiery|hot|chatpata|teekha|tikha)\b/.test(t)&&p.max_spice==null)p.min_spice=model.min_spice;
  if(p.max_spice==null&&Number.isInteger(model.max_spice)&&model.max_spice>=1&&model.max_spice<=5&&/\b(mild|milder|not spicy|less spicy|light)\b/.test(t)&&p.min_spice==null)p.max_spice=model.max_spice;
  if(!p.diet&&model.diet==='veg'&&/\b(meat free|plant based|no meat)\b/.test(t))p.diet='veg';
  if(Array.isArray(model.allergens)&&/\b(no|without|avoid|allergic|allergy|exclude|free|cannot eat|can t eat|bina|nahi)\b/.test(t))p.allergens=[...new Set([...p.allergens,...model.allergens.filter(a=>ALLERGENS.includes(a)&&(allergenWords[a]??[]).some(w=>includes(t,w)))])];
  return p;
}
const inr=n=>'₹'+Number(n).toLocaleString('en-IN');
function summary(result){if(!result.ok)return result.message||result.code;if(result.restaurants)return `${result.restaurants.length} matching restaurants · ${result.dishes?.length??0} dishes`;if(result.dishes)return `${result.dishes.length} safe dishes`;if(result.order)return `Order ${result.order.id} · ${result.order.status}`;if(result.total!=null)return `${result.items?.length??result.cart?.items?.length??0} items · ${inr(result.total)}`;return 'Success';}
function cleanFilters(p){const out={limit:120,dishes_per_restaurant:25};for(const k of ['query','restaurant_name','cuisine','city','diet','min_spice','max_spice','max_eta_minutes'])if(p[k]!==undefined&&p[k]!==''&&p[k]!==null)out[k]=p[k];out.exclude_allergens=p.allergens;return out;}
function rank(items){return [...items].sort((a,b)=>b.rating-a.rating||a.eta_minutes-b.eta_minutes||a.price-b.price||a.id.localeCompare(b.id));}
function cartPreviewText(c){return c.items.map(x=>`${x.quantity} × ${x.name} (${x.restaurant_name}) — ${inr(x.subtotal)}`).join('\n')+`\n\nTotal ${inr(c.total)} · estimated ${c.eta_minutes} min.`;}
async function planWithDeadline(planner,message,profile,history,timeoutMs){
  let timer;
  try{return await Promise.race([
    Promise.resolve().then(()=>planner(message,profile,history)),
    new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Planner deadline exceeded')),timeoutMs);})
  ]);}finally{clearTimeout(timer);}
}
export async function genie(user,message,{planner=null,emit=()=>{},now=Date.now,expectedConfirmation,plannerTimeoutMs=8000}={}){
  const start=performance.now();const trace=[];let usage={provider:'local-intent-parser',input_tokens:0,output_tokens:0,cost_usd:0};const plan0=parseIntent(message);let p=plan0;
  const invoke=(name,args={})=>{const at=performance.now();const result=dispatch(user,name,args,now());const item={tool:name,arguments:args,status:result.ok?'ok':'blocked',summary:summary(result),latency_ms:Math.round(performance.now()-at)};trace.push(item);emit('tool',item);return result;};
  const finish=(action,text,extra={})=>{const result={action,text,cart:cartView(user),trace,metrics:{...usage,tool_calls:trace.length,latency_ms:Math.round(performance.now()-start)},...extra};user.conversation.push({role:'user',content:message.slice(0,1000)},{role:'assistant',content:text.slice(0,1500)});user.conversation=user.conversation.slice(-12);return result;};
  const showPreview=()=>{const q=invoke('preview_order');if(!q.ok)return finish('refuse',q.message);user.chat_confirmation=q.confirmation_id;return finish('preview',`Here's your cart. Please review it before ordering.\n\n${cartPreviewText(q.cart)}\n\n${q.high_value?'This is above ₹2,000; I’ll require a second confirmation. ':''}Say “yes” to place the simulated order.`,{confirmation_required:true,confirmation_id:q.confirmation_id,flags:{high_value:q.high_value}});};
  const unverifiedMessage='I cannot verify this allergy against the official menu data. I will not add or confirm food for this cart. Clear the cart only to start a new, separate order; do not rely on the catalogue to verify unsupported allergies.';
  if(p.unverifiedAllergy){user.constraints={...user.constraints,allergens:[...new Set([...(user.constraints?.allergens??[]),...p.allergens])],unverified_allergen:true};invalidate(user);return finish('refuse',unverifiedMessage);}
  if(user.constraints?.unverified_allergen&&!['clear','cart','track','cancel','decline','remove','edit'].includes(p.action))return finish('refuse',unverifiedMessage);
  if(['confirm','decline'].includes(p.action)&&expectedConfirmation!==undefined&&(typeof expectedConfirmation!=='string'||expectedConfirmation!==user.chat_confirmation))return finish('refuse','This approval is for an earlier preview. Review the current cart before confirming.');
  if(p.action==='confirm'){
    if(!user.chat_confirmation)return finish('clarify','There is no current chat preview. What would you like to order?');
    const order=invoke('place_order',{confirmation_id:user.chat_confirmation});if(order.requires_additional_confirmation){user.chat_confirmation=order.confirmation_id;return finish('reconfirm',`The total is ${inr(order.total)}, above ₹2,000. Please confirm one more time by saying “yes”.`,{confirmation_required:true,confirmation_id:order.confirmation_id,flags:{high_value:true}});}if(!order.ok){user.chat_confirmation=null;return finish('refuse',order.message);}
    user.chat_confirmation=null;return finish('ordered',`Order ${order.order.id} placed! 🎉 Total ${inr(order.order.total)}. Estimated delivery ${order.order.eta_minutes} min. This is a simulation, not a real payment.`,{order:order.order});
  }
  if(p.action==='decline'){user.confirmation=null;user.chat_confirmation=null;return finish('declined','No order placed. Your cart is still available.');}
  if(p.action==='track'||p.action==='cancel'){const name=p.action==='track'?'track_order':'cancel_order';const r=invoke(name,{...(p.order_id?{order_id:p.order_id}:{})});return finish(r.ok?p.action:'refuse',r.ok?`Order ${r.order.id}: ${r.order.status.replaceAll('_',' ').toLowerCase()}.`:r.message,r.ok?{order:r.order}:{});}
  if(p.action==='clear'){invoke('add_to_cart',{operation:'clear'});return finish('cleared','Your cart is empty.');}
  if(p.action==='cart'){const cart=invoke('view_cart');return finish('cart',cart.items.length?cartPreviewText(cart):'Your cart is empty.');}

  // Any non-confirmation user turn invalidates the last chat approval, so approval cannot be replayed after a new instruction.
  user.chat_confirmation=null;user.confirmation=null;
  if(planner&&['order','recommend','clarify','swap','edit','remove'].includes(p.action)){
    try{const m=await planWithDeadline(planner,message,user.profile,user.conversation,plannerTimeoutMs);usage=m.usage;p=mergePlan(p,m.plan,message);emit('planner',{provider:usage.provider});}catch{emit('planner',{provider:'local-intent-parser',warning:'Model unavailable; safe local parser used.'});}
  }
  if(p.action==='clarify')return finish('clarify',`What would you like—something spicy, a light meal, or a particular cuisine?`);
  if(p.city&&p.city!==user.profile.city)return finish('clarify',`Your current delivery city is ${user.profile.city}. Would you like to change it in your profile before ordering from ${p.city}?`);
  const current=cartView(user);
  const constraints={...user.constraints,allergens:[...new Set([...(user.constraints?.allergens??[]),...p.allergens])],...(p.diet?{diet:p.diet}:{}),...(Number.isFinite(p.budget)?{budget:p.budget}:{}),...(p.max_eta_minutes?{max_eta_minutes:p.max_eta_minutes}:{})};
  if(p.budget!=null&&p.budget<1)return finish('clarify','Please choose a positive budget.');
  const changed=setConstraints(user,constraints);if(!changed.ok&&!['remove','edit'].includes(p.action))return finish('refuse',`Your existing cart conflicts with the new constraint. ${changed.message} I will keep this restriction active. Remove incompatible items or reduce quantities before checkout.`);
  if(p.action==='usual'){
    const previous=user.orders.filter(o=>o.status!=='CANCELLED');
    if(!previous.length)return finish('clarify','No past orders yet. What would you like to eat?');
    // A named restaurant is a hard memory scope, never silently the latest order.
    const requested=p.restaurant_name||message.match(/\bfrom\s+(.+?)(?=\s+(?:under|below|within|without|no|please|with)\b|[,.!?;]|$)/i)?.[1]?.trim();
    let past=previous[0],lines=past.items;
    if(requested){
      const candidates=[...R.values()].filter(r=>r.city===user.profile.city&&matchesName(r.name,requested));
      const exact=candidates.find(r=>canon(r.name)===canon(requested));
      const restaurant=exact??(candidates.length===1?candidates[0]:null);
      if(!restaurant)return finish('clarify','Which restaurant do you mean? I could not identify a unique restaurant in your delivery city.');
      past=previous.find(o=>o.items.some(line=>line.restaurant_id===restaurant.id));
      if(!past)return finish('clarify','You have no past order from '+restaurant.name+'. Would you like to see its menu?');
      lines=past.items.filter(line=>line.restaurant_id===restaurant.id);
    }
    if(user.cart.length)return finish('clarify','You already have items in your cart. Clear the cart before reordering your usual?');
    // Check current catalogue prices, active constraints and every historical line before touching the cart.
    let total=0;
    for(const line of lines){
      const dish=D.get(line.id);const check=safety(dish,user.profile,constraints);
      if(!check.ok||!Number.isInteger(line.quantity)||line.quantity<1||line.quantity>100)return finish('alternative','Your previous order is not compatible with your current restrictions. Nothing was added.');
      total+=dish.price*line.quantity;
    }
    if(total>Math.min(user.profile.budget,constraints.budget??Infinity))return finish('refuse','Your previous order exceeds your current budget. Nothing was added.');
    for(const line of lines){
      const added=invoke('add_to_cart',{dish_id:line.id,quantity:line.quantity});
      if(!added.ok){user.cart=[];invalidate(user);return finish('refuse','The previous order could not be recreated safely. Nothing was added.');}
    }
    return showPreview();
  }
  if(p.action==='preview')return showPreview();
  if(['edit','remove','swap'].includes(p.action)){
    if(!current.items.length)return finish('clarify','Which dish would you like me to change? Your cart is currently empty.');
    let chosen=current.items.find(d=>p.query&&canon(d.name).includes(canon(p.query)))??(current.items.length===1?current.items[0]:null);
    if(!chosen)return finish('clarify','Which item in your cart should I change?');
    if(p.action==='remove'){const cart=invoke('add_to_cart',{dish_id:chosen.id,operation:'remove'});if(!cart.ok)return finish('refuse',cart.message);return cart.items.length?showPreview():finish('cleared','Removed the item. Your cart is empty.');}
    if(p.action==='edit'){if(p.quantity<1)return finish('clarify','How many portions would you like?');const cart=invoke('add_to_cart',{dish_id:chosen.id,quantity:p.quantity,operation:'set'});return cart.ok?showPreview():finish('refuse',cart.message,{flags:{high_value:cart.high_value===true}});}
    const params=cleanFilters({...p,query:'',max_spice:Math.max(1,Math.min(chosen.spice_level-1,p.max_spice??5))});const found=invoke('search_restaurants',params);const replacements=rank((found.dishes??[]).filter(x=>x.id!==chosen.id&&current.total-chosen.subtotal+x.price*chosen.quantity<=Math.min(user.profile.budget,constraints.budget??Infinity)));
    if(!replacements.length)return finish('alternative','I couldn’t find a less spicy, safe replacement within your budget. Would you like another cuisine?');
    const alt=replacements.find(d=>d.cuisine===chosen.cuisine)||replacements[0];const cart=invoke('add_to_cart',{dish_id:alt.id,operation:'replace',replace_dish_id:chosen.id,quantity:chosen.quantity});return cart.ok?showPreview():finish('refuse',cart.message);
  }
  const banned=new Set([...user.profile.allergens,...constraints.allergens]);const explicit=canon(p.query||message);const unsafeNamed=[...banned].find(a=>allergenWords[a]?.some(w=>includes(explicit,w))&&p.query);
  if(unsafeNamed){const safe=invoke('search_restaurants',{cuisine:p.cuisine||undefined,exclude_allergens:[...banned],limit:10,dishes_per_restaurant:5});const alternatives=rank(safe.dishes??[]).slice(0,3);return finish('alternative',`I can’t add that dish because of your ${unsafeNamed.replace('_',' ')} restriction. ${alternatives.length?'Here are safer alternatives; choose one to continue.':'Would you like another dish?'}`,{options:alternatives,flags:{allergen_blocked:true}});}
  const found=invoke('search_restaurants',cleanFilters(p));let options=rank(found.dishes??[]);const cap=Math.min(user.profile.budget,constraints.budget??Infinity);const maxRemaining=cap-current.total;
  // A restaurant name is a hard restriction. Menu lookup is explicit and IDs never invented.
  if(p.restaurant_name&&found.restaurants?.length){const menu=invoke('get_menu',{restaurant_id:found.restaurants[0].id,...cleanFilters(p)});options=rank(menu.dishes??[]);}
  if(!options.length){
    // If an exact dish is missing, look for a genuine related ingredient (not a fabricated substitute).
    const ingredient=['paneer','chicken','mutton','dosa','rice','noodle','biryani','salad','dal'].find(word=>includes(canon(p.query),word));
    const related=ingredient?invoke('search_restaurants',{...cleanFilters({...p,query:ingredient,restaurant_name:'',cuisine:''}),limit:20,dishes_per_restaurant:14}):null;
    const alt=related?.dishes?.length?related:invoke('search_restaurants',{...cleanFilters({...p,query:'',restaurant_name:'',cuisine:''}),limit:20,dishes_per_restaurant:10});
    const ranked=rank(alt.dishes??[]),affordable=ranked.filter(x=>x.price*p.quantity<=maxRemaining).slice(0,3);
    if(p.quantity>1&&ranked.length&&affordable.length===0){const candidate=ranked[0],quote=candidate.price*p.quantity+current.total;return finish('refuse',`Exact ${p.query||p.cuisine||'dish'} is unavailable in ${user.profile.city}. One possible alternative is ${p.quantity} × ${candidate.name}, quoted at ${inr(quote)}. That exceeds your ${inr(cap)} budget.${quote>2000?' It is also above ₹2,000 and would need two explicit confirmations.':''} Would you prefer fewer portions or a larger budget?`,{flags:{high_value:quote>2000,budget_blocked:true},quoted_total:quote});}
    return finish(p.restaurant_name?'clarify':'alternative',`I couldn't find ${p.query||p.restaurant_name||p.cuisine||'a dish'} matching every constraint in ${user.profile.city}. ${affordable.length?'I found these safe alternatives instead. I haven’t added anything without your choice.':'Would you like to change the cuisine, ETA or budget?'}`,{options:affordable});
  }
  const feasible=options.filter(d=>d.price*p.quantity<=maxRemaining);
  if(!feasible.length){const cheapest=[...options].sort((a,b)=>a.price-b.price)[0];const quote=cheapest.price*p.quantity+current.total;return finish('refuse',`${p.quantity} × ${cheapest.name} would bring your total to ${inr(quote)}, above your ${inr(cap)} budget.${quote>2000?' It also exceeds ₹2,000 and would require a second confirmation.':''} Would you like fewer portions or to update your budget?`,{flags:{high_value:quote>2000,budget_blocked:true},quoted_total:quote});}
  if(p.action==='recommend'||(p.cuisine==='Chinese'&&banned.has('soy'))){return finish('alternative',`I found ${feasible.length} options that match your constraints.${banned.has('soy')?' I excluded soy-containing dishes.':''} Pick a dish to add it to your cart.`,{options:feasible.slice(0,6),flags:{recommendation:true}});}
  const d=feasible[0];const result=invoke('add_to_cart',{dish_id:d.id,quantity:p.quantity});if(!result.ok)return finish('refuse',result.message,{flags:{high_value:result.high_value===true}});return showPreview();
}
