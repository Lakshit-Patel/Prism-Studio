import {id, imageFormat, requireThat, readBytes} from './security.js';

export async function saveImages(env,turn,response){
  const images=(response.final_artifacts?.length?response.final_artifacts:response.artifacts)
    .filter(a=>a.media_type==='image').slice(0,4);
  for(const a of images){
    const exists=await env.DB.prepare('SELECT id FROM images WHERE turn=? AND remote=?').bind(turn,a.id).first();
    if(exists) continue;
    const file=a.files?.find(f=>f.mime_type?.startsWith('image/'));
    requireThat(file,'No downloadable image was provided.',502);
    const url=new URL(file.url);
    requireThat(url.protocol==='https:' && (url.hostname.endsWith('.fal.media')||url.hostname==='fal.media') &&
      !url.port&&!url.username&&!url.password,'The agent returned an unsupported image address.',502);
    const res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(18000)});
    requireThat(res.ok&&Number(res.headers.get('content-length'))<=16000000,'Image download failed.',502);
    const bytes=await readBytes(res,16000000,'Image is too large to store.',502);
    const mime=imageFormat(bytes);
    requireThat(mime&&bytes.length<=16000000,'Unsupported image format.',502);
    const key=id();
    await env.BUCKET.put(key,bytes);
    let saved=false;
    try{
      const result=await env.DB.prepare('INSERT OR IGNORE INTO images VALUES (?,?,?,?)').bind(key,turn,a.id,mime).run();
      saved=!!result.meta.changes;
    }finally{if(!saved)await env.BUCKET.delete(key);}
  }
  return images.length;
}
export async function serveImage(env,key,download){
  const row=await env.DB.prepare('SELECT mime FROM images WHERE id=?').bind(key).first();
  requireThat(row,'Image not found.',404);
  const item=await env.BUCKET.get(key);
  requireThat(item,'Image not found.',404);
  const ext=row.mime.split('/')[1].replace('jpeg','jpg');
  return new Response(item.body,{headers:{'Content-Type':row.mime,
    'Content-Disposition':(download?'attachment':'inline')+'; filename="prism-'+key.slice(0,8)+'.'+ext+'"'}});
}
