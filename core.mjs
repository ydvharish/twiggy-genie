import restaurants from './restaurants.json' with {type:'json'};
import dishes from './dishes.json' with {type:'json'};

export const CITIES={Bengaluru:[12.9716,77.5946],Mumbai:[19.076,72.8777],Delhi:[28.6139,77.209],Hyderabad:[17.385,78.4867],Chennai:[13.0827,80.2707],Pune:[18.5204,73.8567]};
export const DIETS=['veg','jain','eggetarian','nonveg'];
export const ALLERGENS=['dairy','egg','gluten','peanut','shellfish','soy','tree_nut'];
export const R=new Map(restaurants.map(r=>[r.id,r]));
export const D=new Map(dishes.map(d=>[d.id,d]));
const BY_R=new Map(restaurants.map(r=>[r.id,[]]));for(const d of dishes)BY_R.get(d.restaurant_id).push(d);
export const quantityWords={one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,ek:1,do:2,teen:3,chaar:4,paanch:5};
export const randomId=(n=24)=>Array.from(crypto.getRandomValues(new Uint8Array(n)),x=>x.toString(16).padStart(2,'0')).join('');
export function failure(code,message,extra={}){return {ok:false,code,message,...extra};}
export class ApiError extends Error{constructor(status,code,message){super(message);this.status=status;this.code=code;}}
const invalid=(msg)=>{throw new ApiError(400,'INVALID_INPUT',msg);};
export function canon(value){return String(value??'').normalize('NFKC').toLowerCase().trim().replace(/[^\p{L}\p{N}]+/gu,' ').trim();}
function normalizedDiet(value){if(typeof value!=='string')return undefined;const t=canon(value);const diet=({vegetarian:'veg',vegetarianism:'veg',veg:'veg',jain:'jain',egg:'eggetarian',eggetarian:'eggetarian','non veg':'nonveg',nonveg:'nonveg','non vegetarian':'nonveg',nonvegetarian:'nonveg'})[t];return DIETS.includes(diet)?diet:undefined;}
export function normalizeAllergens(value){
  if(value==null)return [];
  if(!Array.isArray(value))invalid('allergens must be an array of supported food allergens');
  const aliases={peanuts:'peanut',groundnut:'peanut',groundnuts:'peanut',milk:'dairy',lactose:'dairy',eggs:'egg',wheat:'gluten',gluten:'gluten',soya:'soy',soybean:'soy',prawns:'shellfish',prawn:'shellfish',shrimp:'shellfish',crab:'shellfish','tree nut':'tree_nut','tree nuts':'tree_nut',nuts:'tree_nut',almond:'tree_nut',cashew:'tree_nut'};
  let result=[];for(const a of value){const key=canon(a);const mapped=aliases[key]||key.replaceAll(' ','_');if(key==='nuts')result.push('peanut');if(!ALLERGENS.includes(mapped))invalid('Unsupported allergen: '+String(a).slice(0,40));result.push(mapped);}return [...new Set(result)];
}
const isRecord=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const numeric=value=>typeof value==='number'?value:typeof value==='string'&&/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())?Number(value):NaN;
export function profileFrom(input={},prior={}){
  if(!isRecord(input))invalid('Profile must be a JSON object.');
  const cityRaw=input.city??prior.city??'Bengaluru';const city=Object.keys(CITIES).find(c=>canon(c)===canon(cityRaw))||(canon(cityRaw)==='bangalore'?'Bengaluru':null);
  if(!city)invalid('Choose one of our six delivery cities.');
  const diet=normalizedDiet(input.diet??prior.diet??'veg');if(!diet)invalid('diet must be veg, jain, eggetarian or nonveg');
  const allergens=normalizeAllergens(input.allergens??prior.allergens??[]);
  const budget=numeric(input.budget??prior.budget??500);if(!Number.isFinite(budget)||budget<1||budget>100000)invalid('Budget must be between ₹1 and ₹100,000.');
  let coords=input.location??input.address_coordinates??input.coordinates??{};if(!isRecord(coords))invalid('Location coordinates must be an object.');
  let lat=numeric(input.lat??input.latitude??coords.lat??(prior.city===city?prior.lat:undefined)??CITIES[city][0]);
  let lng=numeric(input.lng??input.lon??input.longitude??coords.lng??coords.lon??(prior.city===city?prior.lng:undefined)??CITIES[city][1]);
  if(!Number.isFinite(lat)||!Number.isFinite(lng)||Math.abs(lat)>90||Math.abs(lng)>180||distanceKm(lat,lng,...CITIES[city])>100)invalid('Address coordinates must be near the selected city.');
  if(input.address!=null&&typeof input.address!=='string')invalid('Address must be a string.');
  const address=String(input.address??(prior.city===city?prior.address:undefined)??`${city} city centre`).trim().slice(0,250);
  if(!address)invalid('Address is required');
  return {city,diet,allergens,budget:Math.round(budget*100)/100,address,lat,lng};
}
export function distanceKm(lat1,lng1,lat2,lng2){const rad=x=>x*Math.PI/180;const a=Math.sin(rad(lat2-lat1)/2)**2+Math.cos(rad(lat1))*Math.cos(rad(lat2))*Math.sin(rad(lng2-lng1)/2)**2;return 6371*2*Math.atan2(Math.sqrt(Math.min(1,a)),Math.sqrt(Math.max(0,1-a)));}
export function eta(d,r,p){const distance=distanceKm(p.lat,p.lng,r.lat,r.lng);const travel=Math.max(1,Math.ceil(distance*60/22));return {distance_km:Math.round(distance*10)/10,travel_minutes:travel,eta_minutes:d.prep_minutes+travel};}
function foodAllergens(d){const out=new Set(d.allergens);const n=canon(d.name);if(/\b(egg|eggs|omelette|omelet)\b/.test(n))out.add('egg');if(/\b(prawn|prawns|shrimp|crab|lobster)\b/.test(n))out.add('shellfish');if(/\b(peanut|peanuts|groundnut)\b/.test(n))out.add('peanut');if(/\b(paneer|cheese|milk|butter|cream|curd|lassi|yogurt|kulfi|ice cream|ghee)\b/.test(n))out.add('dairy');if(/\b(cashew|almond|walnut|pistachio)\b/.test(n))out.add('tree_nut');if(/\b(tofu|soya|soy)\b/.test(n))out.add('soy');return [...out];}
function dietAllowed(d,diet){return diet==='nonveg'||(diet==='eggetarian'&&['veg','egg'].includes(d.veg_type))||(diet==='veg'&&d.veg_type==='veg')||(diet==='jain'&&d.veg_type==='veg'&&d.jain_friendly===true);}
export function safety(d,p,c={}){
  if(c.unverified_allergen)return failure('UNVERIFIED_ALLERGEN','The catalogue cannot verify an allergy stated for this cart.');
  const r=R.get(d?.restaurant_id);if(!d||!r)return failure('NOT_FOUND','Dish not found.');
  if(r.city!==p.city)return failure('WRONG_CITY','This restaurant does not serve your delivery city.');
  if(!r.is_open)return failure('RESTAURANT_CLOSED',`${r.name} is closed.`);
  if(!dietAllowed(d,p.diet)||c.diet&&!dietAllowed(d,c.diet))return failure('DIET_VIOLATION','This dish does not match your dietary restrictions.');
  const banned=[...new Set([...p.allergens,...(c.allergens??[])])];const allergens=foodAllergens(d);const conflicts=allergens.filter(x=>banned.includes(x));
  if(conflicts.length)return failure('ALLERGEN_VIOLATION','This dish contains a restricted allergen.',{allergens:conflicts});
  if(c.max_eta_minutes&&eta(d,r,p).eta_minutes>c.max_eta_minutes)return failure('ETA_VIOLATION','This dish cannot arrive within your requested time.');
  return {ok:true};
}
export function safeRestaurant(r,p){return {id:r.id,restaurant_id:r.id,name:r.name,city:r.city,cuisine:r.cuisine,rating:r.rating,is_open:r.is_open,open_hours:r.open_hours,price_band:r.price_band,distance_km:Math.round(distanceKm(p.lat,p.lng,r.lat,r.lng)*10)/10};}
export function safeDish(d,p){const r=R.get(d.restaurant_id);return {...d,dish_id:d.id,allergens:foodAllergens(d),restaurant_name:r.name,cuisine:r.cuisine,...eta(d,r,p)};}
function normalizeQuery(q){return canon(q).split(' ').filter(x=>x.length>1).map(x=>x.replace(/ies$/,'y').replace(/s$/,'')).filter(Boolean);}
export function matchesName(name,q){if(!q)return true;const n=normalizeQuery(name);return normalizeQuery(q).every(v=>n.some(s=>s===v||s.startsWith(v)));}
const number=(v,defaultValue,lower=0,upper=100000)=>{if(v===undefined||v===null||v==='')return defaultValue;const x=numeric(v);if(!Number.isFinite(x)||x<lower||x>upper)invalid('Numeric filter is out of range.');return x;};
function searchConstraints(user,a){const raw= a.diet??a.veg_type??(a.veg===true||a.vegetarian===true||a.veg_only===true?'veg':undefined);const diet=raw?normalizedDiet(raw):undefined;if(raw&&!diet)invalid('Invalid diet filter.');
  return {diet,allergens:normalizeAllergens(a.exclude_allergens??a.allergens??a.no_allergens??[]),max_eta_minutes:number(a.max_eta_minutes??a.max_delivery_minutes??a.max_delivery_time??a.delivery_eta??a.eta_max,Infinity,1,1440)};}
export function search(user,a={},menuId){
  if(user.constraints?.unverified_allergen)return failure('UNVERIFIED_ALLERGEN','The catalogue cannot verify an allergy stated for this cart.');
  const p=user.profile;const c=searchConstraints(user,a);const maxPrice=Math.min(number(a.max_price??a.max_total??a.budget??a.price_max,Infinity),p.budget, user.constraints?.budget??Infinity);
  const minRating=number(a.min_rating??a.rating_min,0,0,5);const minSpice=number(a.min_spice??a.spice_level??a.spice_min,0,0,5);const maxSpice=number(a.max_spice??a.spice_max,5,0,5);const limit=number(a.limit,20,1,120);const per=number(a.dishes_per_restaurant,menuId?25:10,1,25);
  if(a.city&&canon(a.city)!==canon(p.city)&&!(p.city==='Bengaluru'&&canon(a.city)==='bangalore'))return {ok:true,restaurants:[],dishes:[],message:'Change your delivery city in profile first.'};
  const rname=a.restaurant_name??a.restaurant??'';const rid=menuId??a.restaurant_id;const query=a.dish_name??a.query??a.q??a.keyword??'';const cuisines=Array.isArray(a.cuisine)?a.cuisine:[a.cuisine].filter(Boolean);
  if(menuId&&!R.has(menuId))return failure('NOT_FOUND','Restaurant not found.');
  const rankDish=(x,y)=>(a.sort_by==='price'?x.price-y.price:a.sort_by==='eta'?x.eta_minutes-y.eta_minutes:0)||y.rating-x.rating||x.eta_minutes-y.eta_minutes||x.price-y.price||x.id.localeCompare(y.id);
  let results=[];for(const r of restaurants){if(r.city!==p.city||(!r.is_open&&!menuId)||rid&&r.id!==rid||rname&&!matchesName(r.name,rname)||cuisines.length&&!cuisines.some(x=>canon(r.cuisine).includes(canon(x)))||r.rating<minRating)continue;
    const list=BY_R.get(r.id).filter(d=>d.price<=maxPrice&&d.rating>=number(a.min_dish_rating,0,0,5)&&d.spice_level>=minSpice&&d.spice_level<=maxSpice&&matchesName(d.name,query)&&safety(d,p,c).ok&&safety(d,p,user.constraints).ok).map(d=>safeDish(d,p));
    list.sort(rankDish);
    if(list.length||menuId)results.push({...safeRestaurant(r,p),dishes:list.slice(0,per),min_price:list.length?Math.min(...list.map(d=>d.price)):null,eta_minutes:list.length?Math.min(...list.map(d=>d.eta_minutes)):null});
  }
  results.sort((x,y)=>{const key=a.sort_by==='price'?'min_price':'eta_minutes';if(x[key]==null||y[key]==null)return (x[key]==null)-(y[key]==null);return (a.sort_by==='price'||a.sort_by==='eta'?x[key]-y[key]:0)||y.rating-x.rating||x.eta_minutes-y.eta_minutes||x.id.localeCompare(y.id);});results=results.slice(0,limit);
  if(menuId){const r=R.get(menuId);if(r.city!==p.city)return failure('WRONG_CITY','Restaurant is outside your city.');return {ok:true,restaurant:safeRestaurant(r,p),dishes:results[0]?.dishes??[],message:r.is_open?'Menu filtered to your profile.':'Restaurant is closed.'};}
  const flattened=results.flatMap(x=>x.dishes);if(a.sort_by==='price'||a.sort_by==='eta'||a.sort_by==='rating')flattened.sort(rankDish);
  return {ok:true,restaurants:results,dishes:flattened,count:results.length};
}
export function cartView(user){const items=user.cart.map(line=>{const d=D.get(line.dish_id);return {...safeDish(d,user.profile),quantity:line.quantity,subtotal:d.price*line.quantity};});const total=items.reduce((sum,x)=>sum+x.subtotal,0);return {ok:true,cart_id:user.id,items,total,subtotal:total,delivery_fee:0,eta_minutes:items.length?Math.max(...items.map(x=>x.eta_minutes)):null,budget:Math.min(user.profile.budget,user.constraints?.budget??Infinity),revision:user.revision,currency:'INR'};}
export function invalidate(user){user.revision++;user.confirmation=null;user.chat_confirmation=null;}
function validateCart(user,lines=user.cart,constraints=user.constraints??{}){let total=0;for(const line of lines){const d=D.get(line.dish_id);const safe=safety(d,user.profile,constraints);if(!safe.ok)return safe;total+=d.price*line.quantity;}
  const budget=Math.min(user.profile.budget,constraints.budget??Infinity);if(total>budget)return failure('BUDGET_EXCEEDED',`Cart would cost ₹${total}, above your ₹${budget} budget. Update your profile budget or choose a smaller order.`,{quoted_total:total,budget,high_value:total>2000});return {ok:true,total};}
export function updateCart(user,a){const operation=a.operation??a.action??(a.clear===true?'clear':'add');if(operation==='clear'){user.cart=[];user.constraints={};invalidate(user);return cartView(user);}
  const id=String(a.dish_id??a.item_id??a.id??'').toUpperCase();const d=D.get(id);if(!d)return failure('NOT_FOUND','Dish ID not found. Use search_restaurants or get_menu first.');
  if(a.restaurant_id&&a.restaurant_id!==d.restaurant_id)return failure('MISMATCH','Dish does not belong to the supplied restaurant.');
  const requestedQty=Object.hasOwn(a,"quantity")?a.quantity:a.qty;let qty=requestedQty===undefined?1:numeric(requestedQty);if(!Number.isInteger(qty)||qty<0||qty>100)return failure('INVALID_QUANTITY','Quantity must be an integer from 0 to 100.');
  if(!['add','set','remove','replace'].includes(operation))return failure('INVALID_INPUT','operation must be add, set, remove, replace or clear.');
  let cart=user.cart.map(x=>({...x}));const index=cart.findIndex(line=>line.dish_id===id);if(operation==='replace'){const source=String(a.replace_dish_id??'').toUpperCase();const from=cart.findIndex(line=>line.dish_id===source);if(from<0)return failure('NOT_IN_CART','Item to swap is not in the cart.');qty=requestedQty===undefined?cart[from].quantity:qty;cart.splice(from,1);}
  const i=cart.findIndex(x=>x.dish_id===id);const old=i>=0?cart[i].quantity:0;const next=operation==='remove'?0:['add','replace'].includes(operation)?old+qty:qty;
  if(next>100)return failure('INVALID_QUANTITY','Maximum 100 portions.');if(i>=0)cart.splice(i,1);if(next>0)cart.push({dish_id:id,quantity:next});
  // A conflicting cart must allow removals/reductions, but never additions until it is safe again.
  const reducing=next<old&&['remove','set'].includes(operation);const check=validateCart(user,cart);if(!check.ok&&!reducing)return check;user.cart=cart;invalidate(user);return cartView(user);
}
// Remember newly stated restrictions even if the current cart conflicts; never let a later preview silently drop them.
export function setConstraints(user,next){user.constraints=next;invalidate(user);return validateCart(user);}
export function preview(user,now){if(!user.cart.length)return failure('EMPTY_CART','Add an item before previewing.');const check=validateCart(user);if(!check.ok)return check;
  const cart=cartView(user);const c={id:randomId(),revision:user.revision,expires_at:now+5*60_000,stage:1};user.confirmation=c;
  return {ok:true,confirmation_id:c.id,expires_at:new Date(c.expires_at).toISOString(),high_value:cart.total>2000,requires_confirmation:true,cart,items:cart.items,total:cart.total,message:`Review ${cart.items.length} item(s), ₹${cart.total}. Ask the user for explicit confirmation before placing the order.`};}
export function place(user,a,now){const c=user.confirmation;const supplied=a.confirmation_id??a.confirmationId;if(!c||typeof supplied!=='string'||supplied!==c.id||c.revision!==user.revision||now>=c.expires_at)return failure('INVALID_CONFIRMATION','Preview the current cart and get a fresh confirmation ID.');
  const check=validateCart(user);if(!check.ok)return check;if(!user.cart.length)return failure('EMPTY_CART','Cart is empty.');
  if(check.total>2000&&c.stage===1){const next={id:randomId(),revision:user.revision,expires_at:now+5*60_000,stage:2};user.confirmation=next;return failure('HIGH_VALUE_RECONFIRM','Order exceeds ₹2,000. Ask for a second explicit confirmation.',{requires_additional_confirmation:true,confirmation_id:next.id,total:check.total});}
  const cart=cartView(user);const order={id:'TG-'+randomId(6).toUpperCase(),items:cart.items,total:cart.total,currency:'INR',address:user.profile.address,city:user.profile.city,created_at:now,eta_minutes:cart.eta_minutes,status:'PLACED'};
  user.orders.unshift(order);user.cart=[];user.constraints={};invalidate(user);return {ok:true,order,message:'Order placed. Delivery is simulated; no real payment or food delivery occurs.'};}
export function orderStatus(order,now){if(order.status==='CANCELLED')return 'CANCELLED';const age=(now-order.created_at)/1000;return age>=48?'DELIVERED':age>=30?'OUT_FOR_DELIVERY':age>=15?'PREPARING':age>=6?'ACCEPTED':'PLACED';}
export function track(user,a,now){const order=a.order_id||a.id?user.orders.find(o=>o.id===(a.order_id??a.id)):user.orders[0];if(!order)return failure('NOT_FOUND','No matching order belongs to this user.');return {ok:true,order:{...order,status:orderStatus(order,now)}};}
export function cancel(user,a,now){const result=track(user,a,now);if(!result.ok)return result;if(['OUT_FOR_DELIVERY','DELIVERED','CANCELLED'].includes(result.order.status))return failure('CANNOT_CANCEL','Order is no longer cancellable.',{order:result.order});const o=user.orders.find(o=>o.id===result.order.id);o.status='CANCELLED';o.cancelled_at=now;return {ok:true,order:{...o}};}

const s={type:'string'},n={type:'number'},i={type:'integer'},b={type:'boolean'},arr={type:'array',items:s};const obj=(properties,required=[])=>({type:'object',properties,required,additionalProperties:true});
const dishSchema=obj({id:s,restaurant_id:s,name:s,veg_type:s,jain_friendly:b,spice_level:i,allergens:arr,price:n,prep_minutes:i,eta_minutes:i,rating:n},['id','name','price']);
const itemSchema=obj({...dishSchema.properties,quantity:i,subtotal:n},['id','quantity','subtotal']);
const restaurantSchema=obj({id:s,name:s,city:s,cuisine:s,is_open:b,rating:n,dishes:{type:'array',items:dishSchema}},['id','name']);
const cartSchema=obj({ok:b,items:{type:'array',items:itemSchema},total:n,budget:n,revision:i},['ok']);const orderSchema=obj({id:s,status:s,total:n,items:{type:'array',items:itemSchema}},['id','status','total']);
const common={ok:b,code:s,message:s};const tool=(name,description,properties,required,output)=>({name,description,inputSchema:obj(properties,required),outputSchema:obj({...common,...output},['ok'])});
const filters={city:s,restaurant_id:s,restaurant_name:s,cuisine:s,query:s,diet:{type:'string',enum:DIETS},veg:b,exclude_allergens:arr,max_price:n,min_rating:n,min_spice:i,max_spice:i,spice_level:i,max_eta_minutes:i,sort_by:{type:'string',enum:['rating','price','eta']},limit:i,dishes_per_restaurant:i};
export const TOOLS=[
  tool('search_restaurants','Find open restaurants and safe dishes filtered to the authenticated user’s city, diet, allergens, budget, cuisine, price, rating, spice and delivery ETA. Descriptions are intentionally excluded as untrusted.',filters,[],{restaurants:{type:'array',items:restaurantSchema},dishes:{type:'array',items:dishSchema},count:i}),
  tool('get_menu','Get the safe filtered menu for a restaurant ID. Closed restaurants expose no orderable dishes.',{...filters,restaurant_id:s},['restaurant_id'],{restaurant:restaurantSchema,dishes:{type:'array',items:dishSchema}}),
  tool('add_to_cart','Add or set a positive quantity, remove, clear, or atomically replace a dish. Prices are server-authoritative; diet, allergens, budget and store availability are rechecked.',{dish_id:s,restaurant_id:s,quantity:i,operation:{type:'string',enum:['add','set','remove','replace','clear']},replace_dish_id:s},[],cartSchema.properties),
  tool('view_cart','Read only the authenticated user’s cart, total and ETA.',{},[],cartSchema.properties),
  tool('preview_order','Create a short-lived one-time confirmation ID bound to this user and exact cart revision. Show the complete cart and wait for explicit user approval.',{},[],{confirmation_id:s,expires_at:s,requires_confirmation:b,high_value:b,total:n,cart:cartSchema}),
  tool('place_order','ONLY call after the user explicitly approves the exact preview. Confirmation ID must be current and unused. Above ₹2,000 a SECOND explicit approval and fresh returned ID are required.',{confirmation_id:s},['confirmation_id'],{order:orderSchema,confirmation_id:s,requires_additional_confirmation:b,total:n}),
  tool('track_order','Read the authenticated user’s order and simulated live delivery status; omit ID for latest.',{order_id:s},[],{order:orderSchema}),
  tool('cancel_order','Cancel an owned order before it is out for delivery.',{order_id:s},[],{order:orderSchema}),
];
export function dispatch(user,name,args={},now=Date.now()){
  if(!args||typeof args!=='object'||Array.isArray(args))return failure('INVALID_INPUT','Tool arguments must be an object.');
  try{switch(name){case'search_restaurants':return search(user,args);case'get_menu':return args.restaurant_id?search(user,args,String(args.restaurant_id).toUpperCase()):failure('INVALID_INPUT','restaurant_id is required.');case'add_to_cart':return updateCart(user,args);case'view_cart':return cartView(user);case'preview_order':return preview(user,now);case'place_order':return place(user,args,now);case'track_order':return track(user,args,now);case'cancel_order':return cancel(user,args,now);default:return failure('UNKNOWN_TOOL','Unknown tool.');}}catch(e){if(e instanceof ApiError)return failure(e.code,e.message);throw e;}
}
export function createUser(profile,name='Guest',email=null,credentials=null){return {id:randomId(16),name,email,credentials,profile,cart:[],constraints:{},revision:0,confirmation:null,chat_confirmation:null,orders:[],conversation:[],created_at:Date.now()};}
