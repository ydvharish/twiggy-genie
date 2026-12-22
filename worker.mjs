import {createApp} from './app.mjs';

// SQLite-backed Durable Object. One namespace instance owns durable account,
// token, user/cart/order and capability records; the per-user queue serializes writes.
export class TwiggyStore {
  constructor(state,env){this.app=createApp({get:key=>state.storage.get(key),put:(key,value)=>state.storage.put(key,value),delete:key=>state.storage.delete(key)},{env});}
  fetch(request){return this.app.fetch(request);}
}
export default {fetch(request,env){return env.TWIGGY.get(env.TWIGGY.idFromName('twiggy-v1')).fetch(request);}};
