import assets from '../dist/assets.js';
import {Problem, login, cookie, readBody, verify, requireThat} from './security.js';
import {serveImage} from './images.js';
import {access,send,readThread,refresh,list,run,gallery,lookup} from './turns.js';

const headers={
  'Cache-Control':'no-store',
  'X-Content-Type-Options':'nosniff',
  'Referrer-Policy':'no-referrer',
  'Content-Security-Policy':"default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self' https://chatgpt.com https://*.chatgpt.com"
};
const json=(body,status=200,more={})=>Response.json(body,{status,headers:{...headers,...more}});
const file=(name)=>{
  const [type,b64]=assets[name];
  return new Response(Uint8Array.from(atob(b64),c=>c.charCodeAt(0)),{
    headers:{...headers,'Content-Type':type,'Cache-Control':type.startsWith('image/')||type.startsWith('font/')?'private, max-age=300':'no-store'}
  });
};
function video(request){
  const data=atob(assets['/demo.mp4'][1]);
  const h={...headers,'Content-Type':'video/mp4','Accept-Ranges':'bytes','Cache-Control':'public, max-age=600'};
  const range=request.headers.get('range')?.match(/^bytes=(\d+)-(\d*)$/);
  const start=range?Number(range[1]):0;
  const end=range?.[2]?Math.min(Number(range[2]),data.length-1):data.length-1;
  if(start>end||start>=data.length)return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+data.length}});
  if(range)h['Content-Range']='bytes '+start+'-'+end+'/'+data.length;
  h['Content-Length']=String(end-start+1);
  return new Response(Uint8Array.from(data.slice(start,end+1),c=>c.charCodeAt(0)),{status:range?206:200,headers:h});
}
async function handle(request,env){
  const url=new URL(request.url);
  const path=url.pathname;
  const post=request.method==='POST';
  if(request.method==='GET'&&path==='/demo.mp4')return video(request);
  if(request.method==='GET'&&Object.hasOwn(assets,path))return file(path);
  if(request.method==='GET'&&path==='/health')return json({ok:true});
  requireThat(path.startsWith('/api/')&&(post||request.method==='GET'),'Not found.',404);
  if(post){
    const origin=request.headers.get('origin');
    requireThat(!origin||origin===url.origin,'Cross-origin requests are not allowed.',403);
    requireThat(request.headers.get('x-prism')==='1','Invalid request.',403);
  }
  if(post&&path==='/api/login'){
    const value=await login(env,request,await readBody(request));
    return json({ok:true},200,{'Set-Cookie':value});
  }
  const token=await verify(env,request);
  if(post&&path==='/api/logout'){
    await run(env,'DELETE FROM sessions WHERE token=?',token);
    return json({ok:true},200,{'Set-Cookie':cookie(request,'',0)});
  }
  if(!post&&path==='/api/access')return json(await access(env));
  if(!post&&path==='/api/chats')return json(await list(env));
  if(!post&&path==='/api/gallery')return json(await gallery(env));
  if(post&&path==='/api/send')return json(await send(env,await readBody(request)));
  const match=path.match(/^\/api\/(chats|image|requests)\/([a-f0-9-]{36})(?:\/(refresh|answer|cancel))?$/);
  if(match){
    const [,section,id,action]=match;
    if(!post&&section==='requests'&&!action)return json(await lookup(env,id));
    if(!post&&section==='image'&&!action){
      const img=await serveImage(env,id,url.searchParams.has('download'));
      for(const [k,v] of Object.entries(headers))img.headers.set(k,v);
      return img;
    }
    if(section==='chats'&&!post&&!action)return json(await readThread(env,id));
    if(section==='chats'&&post&&action)return json(await refresh(env,id,action,await readBody(request)));
  }
  throw new Problem(404,'Not found.');
}
export default {async fetch(request,env){
  try{return await handle(request,env);}
  catch(e){
    if(e instanceof Problem)return json({error:e.message},e.status);
    return json({error:'The studio could not process this request. Please try again.'},500);
  }
}};
