import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {localEnv} from '../scripts/local.mjs';
import app from '../dist/server/index.js';

const data=readFileSync('client/media/blue.jpg');
const user='reviewer',password=crypto.randomUUID();
const prompt=(extra={})=>({prompt:'A studio photo',id:crypto.randomUUID(),ratio:'4:3',model:'schnell',...extra});
const item={type:'fal.artifact',id:'asset',media_type:'image',files:[{mime_type:'image/jpeg',url:'https://v3b.fal.media/test.jpg'}]};
const pending={type:'fal.input_request',id:'q1',kind:'approval',status:'pending',prompt:'Proceed?'};
const response=(sequence=1,output=[],extra={})=>{
  const result=output.some(x=>x.type==='fal.artifact');
  const wait=output.includes(pending);
  return Response.json({id:'remote-id',status:result?'completed':'in_progress',output,error:null,
    fal:{conversation_id:'conv',sequence_number:sequence,final_artifact_ids:result?['asset']:[],
      pending_input_ids:wait?['q1']:[],phase:wait?'waiting_for_input':result?'finished':'running',...extra},
    usage:{cost:{currency:'USD',settled:result?0.004:null}}});
};
async function setup(t,mock,max='5'){
  const dir=mkdtempSync(join(tmpdir(),'prism-recovery-'));
  const env=localEnv(dir,{STUDIO_USER:user,STUDIO_PASSWORD:password,FAL_KEY:'offline-test',MAX_REQUESTS:max});
  const orig=globalThis.fetch;
  const calls=[];
  globalThis.fetch=async(input,options)=>{
    const url=new URL(input.url||input);
    assert.ok(['fal.ai','v3b.fal.media','rest.fal.ai'].includes(url.hostname));
    const call={host:url.hostname,path:url.pathname,method:options.method,key:new Headers(options.headers).get('idempotency-key'),body:options.body};
    calls.push(call);
    return mock(call);
  };
  t.after(()=>{globalThis.fetch=orig;env.close();rmSync(dir,{recursive:true,force:true});});
  let cookie='';
  const req=(path,body)=>app.fetch(new Request('https://prism.test/api/'+path,{
    method:body?'POST':'GET',headers:{'x-prism':'1',cookie,'content-type':'application/json'},body:body&&JSON.stringify(body)
  }),env);
  const signIn=async()=>{cookie=(await req('login',{user,password})).headers.get('set-cookie').split(';')[0];};
  await signIn();
  const read=async(...args)=>{const r=await req(...args);assert.equal(r.status,200);return r.json();};
  return {env,calls,req,read};
}
test('A zero request cap is enforced before contacting fal',async t=>{
  const {calls,req,read}=await setup(t,()=>response(),'0');
  assert.equal((await read('chats')).remaining,0);
  assert.equal((await req('send',prompt())).status,409);
  assert.equal(calls.length,0);
});
test('Parallel sends with the same ID create one job and one conversation',async t=>{
  const {read,calls}=await setup(t,()=>response());
  const p=prompt();
  const [a,b]=await Promise.all([read('send',p),read('send',p)]);
  assert.equal(a.id,b.id);
  assert.equal((await read('chats')).chats.length,1);
  assert.equal(calls.length,1);
  assert.equal(calls[0].key,p.id);
});
test('A lost acknowledgement can be looked up without a second create',async t=>{
  const {read,req,calls}=await setup(t,()=>{throw new Error('connection interrupted');});
  const p=prompt();
  const thread=await read('send',p);
  assert.equal(thread.turns[0].state,'uncertain');
  assert.deepEqual(await read('requests/'+p.id),thread);
  assert.equal((await req('send',prompt({chat:thread.id}))).status,409);
  assert.equal((await read('chats')).remaining,4);
  assert.equal(calls.length,1);
});
test('Retry a failed image transfer without creating again; verify gallery and settled cost',async t=>{
  let attempts=0;
  const {read,req,calls}=await setup(t,({path})=>{
    if(path==='/test.jpg')return ++attempts===1?new Response(null,{status:503}):new Response(data);
    return response(3,[item]);
  });
  const thread=await read('send',prompt());
  const path='chats/'+thread.id;
  assert.equal(thread.turns[0].state,'recoverable');
  assert.equal((await req('send',prompt({chat:thread.id}))).status,409);
  const done=await read(path+'/refresh',{});
  assert.equal(done.turns[0].state,'completed');
  assert.equal(done.turns[0].settled,0.004);
  assert.equal((await read('gallery'))[0].id,done.turns[0].images[0].id);
  assert.equal(calls.filter(c=>c.path.endsWith('responses')).length,1);
  assert.equal((await req('send',prompt({source:done.turns[0].images[0].id,model:'nano'}))).status,400);
});
test('Stale controls cannot cancel a newer turn',async t=>{
  const {read,req,calls}=await setup(t,()=>response());
  const thread=await read('send',prompt());
  assert.equal((await req('chats/'+thread.id+'/cancel',{turn:crypto.randomUUID()})).status,409);
  assert.equal(calls.length,1);
});
test('A stale response cannot overwrite the final image',async t=>{
  let release;
  const hold=new Promise(resolve=>release=resolve);
  let reads=0;
  const {read}=await setup(t,async({path,method})=>{
    if(path==='/test.jpg')return new Response(data);
    if(method==='POST')return response();
    if(++reads===1){await hold;return response(2);}
    return response(3,[item]);
  });
  const thread=await read('send',prompt());
  const path='chats/'+thread.id+'/refresh';
  const earlier=read(path,{});
  await new Promise(r=>setImmediate(r));
  const final=await read(path,{});
  release();
  assert.equal(final.turns[0].state,'completed');
  assert.deepEqual(await earlier,final);
});
test('Reconnect after a saved approval uses the original answer and key',async t=>{
  const retry={pending_submission:{input_request_id:'q1',action:'retry_input',error:{code:'retry'}}};
  let answered=0;
  const {read,calls}=await setup(t,({path})=>{
    if(path.endsWith('/responses'))return response(1,[pending]);
    if(path.endsWith('/input'))return ++answered===1?response(2,[],retry):response(3);
    return answered?response(2,[],retry):response(1,[pending]);
  });
  const thread=await read('send',prompt());
  assert.equal(thread.turns[0].state,'waiting');
  const path='chats/'+thread.id+'/answer';
  const failed=await read(path,{decision:'approve',inputId:'q1'});
  assert.equal(failed.turns[0].state,'recoverable');
  assert.ok(!JSON.stringify(failed).includes('retryAnswer'));
  assert.equal((await read(path,{})).turns[0].state,'running');
  const answers=calls.filter(c=>c.path.endsWith('/input'));
  assert.deepEqual(answers[0],answers[1]);
});
test('Untrusted media hosts are refused without a server request to that URL',async t=>{
  const {read,calls}=await setup(t,()=>{
    const external=structuredClone(item);
    external.files[0].url='https://untrusted.example/demo.jpg';
    return response(2,[external],{final_artifact_ids:['asset'],phase:'finished'});
  });
  const thread=await read('send',prompt());
  assert.equal(thread.turns[0].state,'recoverable');

  assert.equal(calls.length,1);
});
test('Saving an uploaded reference sends a single authenticated image edit',async t=>{
  const fileUrl='https://v3b.fal.media/reference.jpg';
  const {read,calls}=await setup(t,({path,method})=>{
    if(path.endsWith('/initiate'))return Response.json({upload_url:'https://v3b.fal.media/upload.jpg',file_url:fileUrl});
    if(method==='PUT')return Response.json({ok:true});
    return response();
  });
  const p=prompt({model:'gpt',image:'data:image/jpeg;base64,'+data.toString('base64')});
  const thread=await read('send',p);
  assert.equal(thread.turns[0].source,'upload');
  assert.equal(thread.turns[0].state,'running');
  assert.deepEqual(calls.map(x=>x.method),['POST','PUT','POST']);
  assert.equal(calls[1].body.size,data.length);
  const input=JSON.parse(calls[2].body).input[0].content;
  assert.ok(input[0].text.includes('openai/gpt-image-2/edit'));
  assert.deepEqual(input[1],{type:'input_image',image_url:fileUrl});
  assert.ok(!JSON.stringify(thread).includes(fileUrl));
});
