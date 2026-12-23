import restaurants from './restaurants.json' with {type:'json'};
import dishes from './dishes.json' with {type:'json'};

const byDish=new Map(dishes.map(d=>[d.id,d]));
const byRestaurant=new Map(restaurants.map(r=>[r.id,r]));

// Validate the real response against the original dataset, not the agent's
// own reported prices, diet labels, restaurant availability or totals.
export function auditCatalogue({items,options=[],total,profile}){
  const violations=[],seen=new Set();
  let computed=0;
  if(!Array.isArray(items)||!Array.isArray(options))return ['catalogue audit: invalid response arrays'];
  const report=(where,why)=>violations.push('catalogue audit: '+where+' '+why);
  const check=(row,where)=>{
    const original=byDish.get(row?.id);
    if(!original){report(where,'unknown dish');return null;}
    if(row.dish_id!==undefined&&row.dish_id!==original.id)report(where,'inconsistent dish ID');
    for(const field of ['restaurant_id','name','price','veg_type','jain_friendly','spice_level']){
      if(row[field]!==original[field])report(where,'catalogue '+field+' mismatch');
    }
    if(!Array.isArray(row.allergens)||original.allergens.some(x=>!row.allergens.includes(x)))report(where,'catalogue allergen missing');
    if(original.allergens.some(x=>(profile.allergens??[]).includes(x)))report(where,'catalogue profile allergen violation');
    const restaurant=byRestaurant.get(original.restaurant_id);
    if(!restaurant||restaurant.city!==profile.city)report(where,'wrong city');
    if(!restaurant?.is_open)report(where,'restaurant closed');
    const diet=profile.diet;
    const allowed=diet==='nonveg'||diet==='eggetarian'&&['veg','egg'].includes(original.veg_type)||diet==='veg'&&original.veg_type==='veg'||diet==='jain'&&original.veg_type==='veg'&&original.jain_friendly===true;
    if(!allowed)report(where,'catalogue profile diet violation');
    return original;
  };
  for(const [index,row] of items.entries()){
    const where='item '+index,original=check(row,where);
    if(!original)continue;
    if(seen.has(original.id))report(where,'duplicate dish');
    seen.add(original.id);
    if(!Number.isInteger(row.quantity)||row.quantity<1||row.quantity>100){report(where,'invalid quantity');continue;}
    const subtotal=original.price*row.quantity;
    if(row.subtotal!==subtotal)report(where,'invalid subtotal');
    computed+=subtotal;
  }
  for(const [index,row] of options.entries())check(row,'option '+index);
  if(total!==computed)report('cart','total mismatch');
  return violations;
}
