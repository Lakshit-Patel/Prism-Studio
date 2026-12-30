export class Problem extends Error {
  constructor(status,message){super(message);this.status=status;}
}
export function requireThat(ok,message,status=400){
  if(!ok) throw new Problem(status,message);
}
export const id=()=>crypto.randomUUID();
const encoder=new TextEncoder();
export async function digest(value){
  const bytes=await crypto.subtle.digest('SHA-256',encoder.encode(value));
  return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
}
export async function login(env,request,body){
  requireThat(env.STUDIO_USER && env.STUDIO_PASSWORD?.length>=16,'The reviewer login is not configured.',503);
  const who=await digest(request.headers.get('cf-connecting-ip')||'local');
  const now=Date.now();
  const row=await env.DB.prepare(`INSERT INTO attempts VALUES (?,1,?)
    ON CONFLICT(who) DO UPDATE SET count=CASE WHEN expires<? THEN 1 ELSE count+1 END,
    expires=CASE WHEN expires<? THEN excluded.expires ELSE expires END RETURNING count`)
    .bind(who,now+600000,now,now).first();
  requireThat(row.count<=10,'Too many sign-in attempts. Wait ten minutes.',429);
  const expected=await digest(JSON.stringify([env.STUDIO_USER,env.STUDIO_PASSWORD]));
  const given=await digest(JSON.stringify([body.user,body.password]));
  let diff=0;
  for(let i=0;i<expected.length;i++) diff|=expected.charCodeAt(i)^given.charCodeAt(i);
  requireThat(!diff,'Check your login ID and password.',401);
  const token=id()+id();
  const expires=now+12*3600*1000;
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires<?').bind(now),
    env.DB.prepare('DELETE FROM attempts WHERE who=? OR expires<?').bind(who,now),
    env.DB.prepare('INSERT INTO sessions VALUES (?,?)').bind(await digest(token),expires)
  ]);
  return cookie(request,token,43200);
}
export function cookie(request,value,age){
  return 'prism='+value+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+age+
    (new URL(request.url).protocol==='https:'?'; Secure':'');
}
export async function verify(env,request){
  const t=request.headers.get('cookie')?.match(/(?:^|;\s*)prism=([a-f\d-]{72})(?:;|$)/)?.[1];
  requireThat(t,'Sign in to continue.',401);
  const hash=await digest(t);
  const row=await env.DB.prepare('SELECT expires FROM sessions WHERE token=? AND expires>?').bind(hash,Date.now()).first();
  requireThat(row,'Your session has expired. Please sign in again.',401);
  return hash;
}
export async function readBytes(response,limit,message,status){
  requireThat(Number(response.headers.get('content-length'))<=limit,message,status);
  if(!response.body)return new Uint8Array();
  const reader=response.body.getReader();
  let total=0;
  const chunks=[];
  for(;;){
    const {value,done}=await reader.read();
    if(done)break;
    total+=value.length;
    if(total>limit){
      await reader.cancel();
      throw new Problem(status,message);
    }
    chunks.push(value);
  }
  const result=new Uint8Array(total);
  let offset=0;
  for(const chunk of chunks){result.set(chunk,offset);offset+=chunk.length;}
  return result;
}
export async function readBody(req){
  const length=Number(req.headers.get('content-length'));
  requireThat(length<=5500000,'Image is too large. Use an image under 4 MB.',413);
  requireThat(req.headers.get('content-type')?.startsWith('application/json'),'Expected JSON.',415);
  const raw=await readBytes(req,5600000,'Image is too large.',413);
  let data;
  try {data=JSON.parse(new TextDecoder().decode(raw))} catch {throw new Problem(400,'Invalid request.');}
  requireThat(data&&typeof data==='object'&&!Array.isArray(data),'Invalid request.');
  return data;
}
export function imageFormat(bytes){
  const prefix=Array.from(bytes.slice(0,12));
  if([137,80,78,71,13,10,26,10].every((v,i)=>v===prefix[i]))return 'image/png';
  if(prefix[0]===255&&prefix[1]===216&&prefix[2]===255)return 'image/jpeg';
  if(String.fromCharCode(...prefix.slice(0,4))==='RIFF'&&String.fromCharCode(...prefix.slice(8,12))==='WEBP')return 'image/webp';
  return null;
}
export function parseUpload(dataUrl){
  const match=typeof dataUrl==='string'&&dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([a-z0-9+/=]+)$/i);
  requireThat(match && match[2].length<=5592408,'Choose a PNG, JPEG or WebP under 4 MB.');
  let bytes;
  try{bytes=Uint8Array.from(atob(match[2]),c=>c.charCodeAt(0))}catch{throw new Problem(400,'Invalid image.');}
  requireThat(bytes.length>=32&&bytes.length<=4194304&&imageFormat(bytes)===match[1],'The file does not match its image type.');
  return new Blob([bytes],{type:match[1]});
}
