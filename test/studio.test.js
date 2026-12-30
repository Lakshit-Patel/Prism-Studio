import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {localEnv} from '../scripts/local.mjs';
import {makeRequest,getAnswer} from '../worker/agent.js';
import {parseUpload} from '../worker/security.js';

const dir=mkdtempSync(join(tmpdir(),'prism-test-'));
const user='reviewer', password=crypto.randomUUID();
const env=localEnv(dir,{STUDIO_USER:user,STUDIO_PASSWORD:password,FAL_KEY:'fake-test-key',MAX_REQUESTS:'2'});
const data=readFileSync('client/media/blue.jpg');
const app=(await import('../dist/server/index.js')).default;
let cookie='',creates=0,history,output;
const originalFetch=globalThis.fetch;
const request=(path,body,extra={})=>app.fetch(new Request('https://prism.test/api/'+path,{
  method:body?'POST':'GET',headers:{'content-type':'application/json','x-prism':'1',cookie,...extra},
  body:body&&JSON.stringify(body)
}),env);
const send=(extra={})=>({id:crypto.randomUUID(),model:'schnell',prompt:'Blue headphones',ratio:'4:3',...extra});
before(()=>{
  globalThis.fetch=async(input,options={})=>{
    const url=new URL(input.url||input);
    if(url.hostname==='v3b.fal.media')return new Response(data,{headers:{'content-type':'image/jpeg'}});
    assert.equal(url.hostname,'fal.ai');
    const first=url.pathname.endsWith('/responses');
    if(first)creates++;
    const item={id:'artifact'+creates,type:'fal.artifact',kind:'media',media_type:'image',revision:1,
      files:[{url:'https://v3b.fal.media/demo.jpg',role:'images.0',mime_type:'image/jpeg'}]};
    return Response.json({id:'response'+creates,status:first?'in_progress':'completed',output:first?[]:[item],
      fal:{conversation_id:'conversation',phase:first?'running':'finished',sequence_number:first?1:2,
      pending_input_ids:[],final_artifact_ids:first?[]:[item.id]},error:null});
  };
});
after(()=>{globalThis.fetch=originalFetch;env.close();rmSync(dir,{recursive:true,force:true});});
test('Blocks anonymous reads and writes',async()=>{
  assert.equal((await request('chats')).status,401);
  assert.equal((await request('send',send())).status,401);
  assert.equal((await request('login',{user,password:'wrong'})).status,401);
});
test('Login sets a secure cookie and rejects cross-site writes',async()=>{
  const r=await request('login',{user,password});
  assert.equal(r.status,200);
  const value=r.headers.get('set-cookie');
  assert.match(value,/HttpOnly/);assert.match(value,/Secure/);
  cookie=value.split(';')[0];
  assert.equal((await request('send',send(),{origin:'https://invalid.test'})).status,403);
});
test('Rejects invalid models and unsafe images before charging',async()=>{
  assert.equal((await request('send',send({model:'video'}))).status,400);
  assert.equal((await request('send',send({model:'nano',image:'data:image/png;base64,AAAA'}))).status,400);
  assert.equal(creates,0);
  assert.equal(parseUpload('data:image/jpeg;base64,'+data.toString('base64')).size,data.length);
});
test('One accepted request, no double billing and no duplicate parallel turn',async()=>{
  const payload=send();
  history=await (await request('send',payload)).json();
  assert.equal(history.turns?.[0]?.state,'running',JSON.stringify(history));
  assert.equal((await request('send',payload)).status,200);
  assert.equal((await request('send',send({chat:history.id}))).status,409);
  assert.equal(creates,1);
});
test('Refresh stores the image, download returns the same bytes and reopen survives',async()=>{
  const path='chats/'+history.id;
  history=await (await request(path+'/refresh',{})).json();
  assert.equal(history.turns[0].state,'completed');
  output=history.turns[0].images[0].id;
  const file=await request('image/'+output+'?download');
  assert.match(file.headers.get('content-disposition'),/attachment/);
  assert.deepEqual(Buffer.from(await file.arrayBuffer()),data);
  assert.deepEqual(await (await request(path)).json(),history);
  assert.equal(creates,1);
});
test('A follow-up edits the original and respects the request cap',async()=>{
  const update=send({chat:history.id,source:output,model:'nano',prompt:'Make it orange'});
  const state=await (await request('send',update)).json();
  assert.equal(state.turns.length,2);
  assert.equal(state.turns[1].source,output);
  assert.equal((await request('send',send())).status,409);
  assert.equal(creates,2);
});
test('Agent settings pin the four allowed creation models and two edit routes',()=>{
  for(const model of ['schnell','dev','nano','gpt']){
    const req=makeRequest(send({model}));
    const endpoint=req.fal.generation_settings_overrides.groups['text-to-image'].model;
    assert.match(req.input[0].content[0].text,new RegExp(endpoint));
    if(['nano','gpt'].includes(model)){
      const reference={type:'fal.input_artifact',artifact_id:'art1'};
      const edit=makeRequest(send({model,reference,conversation:'chat1'}));
      assert.equal(edit.conversation,'chat1');
      assert.ok(edit.input[0].content[0].text.includes(endpoint+'/edit'));
      assert.deepEqual(edit.input[0].content[1],reference);
    }
  }
});
test('Clarifications and approvals reject unsupported answers',()=>{
  const r={pending_inputs:[{id:'a',status:'pending',kind:'approval'}]};
  assert.equal(getAnswer(r,{decision:'approve'}).answer.decision,'approve');
  assert.equal(getAnswer(r,{decision:'unknown'}),undefined);
  r.pending_inputs[0]={id:'x',status:'pending',kind:'clarification',questions:[{id:'q',options:[{id:'b'}]}]};
  const response={answers:[{question_id:'q',selected_option_ids:['b']}]};
  assert.equal(getAnswer(r,response).input_request_id,'x');
  response.answers[0].selected_option_ids=['not an option'];
  assert.equal(getAnswer(r,response),undefined);
});
test('Sign out revokes the session and prevents direct access to image files',async()=>{
  assert.equal((await request('logout',{})).status,200);
  assert.equal((await request('image/'+output)).status,401);
  assert.equal((await request('chats')).status,401);
});
test('The public demo supports byte ranges without exposing private media',async()=>{
  const res=await app.fetch(new Request('https://prism.test/demo.mp4',{headers:{Range:'bytes=0-31'}}),env);
  assert.equal(res.status,206);assert.equal((await res.arrayBuffer()).byteLength,32);
  assert.match(res.headers.get('content-range'),/^bytes 0-31\//);
});
test('A locked account produces a warning without submitting a generation',async()=>{
  await request('login',{user,password}).then(r=>cookie=r.headers.get('set-cookie').split(';')[0]);
  const prev=globalThis.fetch;
  globalThis.fetch=async input=>{
    assert.equal(new URL(input).pathname,'/api/agent-v2/sdk/agent/models/agent');
    return Response.json({message:'Account is locked'},{status:403});
  };
  try{
    const result=await (await request('access')).json();
    assert.match(result.warning,/locked this account/);
    assert.equal(creates,2);
  }finally{globalThis.fetch=prev;}
});
