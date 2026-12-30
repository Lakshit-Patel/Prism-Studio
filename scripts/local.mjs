import {createServer} from 'node:http';
import {Readable} from 'node:stream';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync, mkdirSync, writeFileSync, unlinkSync, existsSync, createReadStream} from 'node:fs';
import {join} from 'node:path';

export function localEnv(dir,settings){
  mkdirSync(dir,{recursive:true,mode:0o700});
  const db=new DatabaseSync(join(dir,'prism.sqlite'));
  db.exec('PRAGMA foreign_keys=ON;');
  if(!db.prepare("SELECT name FROM sqlite_master WHERE name='turns'").get()){
    db.exec(readFileSync('drizzle/0000_initial.sql','utf8'));
  }
  const DB={
    prepare(sql){
      const query=db.prepare(sql);
      let bound=[];
      return {
        bind(...args){bound=args;return this;},
        first(){return query.get(...bound);},
        all(){return {results:query.all(...bound)};},
        run(){return {meta:query.run(...bound)};}
      };
    },
    batch(queries){
      db.exec('BEGIN');
      try{const result=queries.map(q=>q.run());db.exec('COMMIT');return result;}
      catch(e){db.exec('ROLLBACK');throw e;}
    }
  };
  const BUCKET={
    put(key,data){writeFileSync(join(dir,key),data,{mode:0o600});},
    delete(key){unlinkSync(join(dir,key));},
    get(key){const path=join(dir,key);if(existsSync(path))return {body:Readable.toWeb(createReadStream(path))};}
  };
  return {...settings,DB,BUCKET,close:()=>db.close()};
}
if(import.meta.main){
  const {default:app}=await import('../dist/server/index.js');
  const preview=process.env.PRISM_PREVIEW==='1';
  const env=localEnv(preview?'.data/preview':'.data',preview?
    {STUDIO_USER:'preview',STUDIO_PASSWORD:'local-preview-only',MAX_REQUESTS:'1'}:process.env);
  if(!env.STUDIO_USER||!env.STUDIO_PASSWORD)throw new Error('Set STUDIO_USER and STUDIO_PASSWORD in .env.');
  const port=Number(process.env.PORT)||3000;
  createServer(async(req,res)=>{
    try{
      const request=new Request('http://'+req.headers.host+req.url,{method:req.method,headers:req.headers,
        ...(req.method==='POST'?{body:Readable.toWeb(req),duplex:'half'}:{})});
      const resp=await app.fetch(request,env);
      res.writeHead(resp.status,Object.fromEntries(resp.headers));
      if(resp.body)Readable.fromWeb(resp.body).pipe(res);else res.end();
    }catch{res.writeHead(500);res.end('Server error');}
  }).listen(port,preview?'0.0.0.0':(process.env.HOST||'127.0.0.1'),()=>console.log('Prism Studio listening on port '+port));
}
