import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createApp,MemoryStore} from './app.mjs';

// The same HTTP application runs in Node or Cloudflare. Local persistent rows
// mirror Durable Object storage instead of storing credentials in process memory.
export class SQLiteStore {
  constructor(path){mkdirSync(dirname(resolve(path)),{recursive:true});this.db=new DatabaseSync(path);this.db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)');this.read=this.db.prepare('SELECT v FROM kv WHERE k=?');this.write=this.db.prepare('INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v');this.remove=this.db.prepare('DELETE FROM kv WHERE k=?');}
  async get(k){const row=this.read.get(k);return row?JSON.parse(row.v):undefined;}
  async put(k,v){this.write.run(k,JSON.stringify(v));}
  async delete(k){this.remove.run(k);}
  close(){this.db.close();}
}
export async function startServer({port=0,host='127.0.0.1',store=new MemoryStore(),options={}}={}){
  const app=createApp(store,options);const server=createServer(async(req,res)=>{
    let reader;try{const chunks=[];let bytes=0;for await(const chunk of req){bytes+=chunk.length;if(bytes>65536){res.writeHead(413);res.end('Request too large');return;}chunks.push(chunk);}const headers=new Headers();for(const [name,value] of Object.entries(req.headers))if(value!=null)headers.set(name,Array.isArray(value)?value.join(', '):value);
      const base=`http://${req.headers.host||`${host}:${port}`}`;const request=new Request(new URL(req.url,base),{method:req.method,headers,...(!['GET','HEAD'].includes(req.method)?{body:Buffer.concat(chunks)}:{})});const response=await app.fetch(request);
      res.writeHead(response.status,Object.fromEntries(response.headers));if(!response.body){res.end();return;}reader=response.body.getReader();res.on('close',()=>reader?.cancel().catch(()=>{}));while(true){const {done,value}=await reader.read();if(done)break;if(!res.destroyed){if(!res.write(value))await new Promise(r=>res.once('drain',r));}else break;}if(!res.destroyed)res.end();
    }catch(e){if(!res.headersSent)res.writeHead(500,{'Content-Type':'application/json'});if(!res.destroyed)res.end(JSON.stringify({ok:false,message:'Server error'}));console.error(e?.name,e?.message);}});
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,host,resolve);});return {server,url:`http://${host}:${server.address().port}`,close:()=>new Promise(r=>server.close(r))};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{process.loadEnvFile();}catch(e){if(e.code!=='ENOENT')throw e;}
  const store=new SQLiteStore(process.env.DB_PATH||'.data/twiggy.sqlite');const instance=await startServer({port:Number(process.env.PORT||8787),host:process.env.HOST||'127.0.0.1',store,options:{env:process.env}});console.log('Twiggy Genie running: '+instance.url);console.log('MCP endpoint: '+instance.url+'/mcp');
  const shutdown=()=>instance.close().then(()=>{store.close();process.exit(0);});process.on('SIGINT',shutdown);process.on('SIGTERM',shutdown);
}
