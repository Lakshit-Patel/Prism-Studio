import {agentClient, getAnswer, makeRequest, models, ratios, snapshot} from './agent.js';
import {id, parseUpload, Problem, requireThat} from './security.js';
import {saveImages} from './images.js';

export const active=['running','waiting','submitting','recoverable','uncertain'];
export const get=(env,sql,...a)=>env.DB.prepare(sql).bind(...a).first();
export const run=(env,sql,...a)=>env.DB.prepare(sql).bind(...a).run();
export const all=async(env,sql,...a)=>(await env.DB.prepare(sql).bind(...a).all()).results;
const isId=value=>typeof value==='string'&&/^[a-f0-9-]{36}$/.test(value);
const limit=env=>{
  const n=Number(env.MAX_REQUESTS);
  return Number.isSafeInteger(n)&&n>=0?n:20;
};
const count="SELECT COUNT(*) FROM turns WHERE state!='failed' OR remote IS NOT NULL";
const latest='SELECT * FROM turns WHERE chat=? ORDER BY created DESC, rowid DESC LIMIT 1';


export async function list(env){
  const chats=await all(env,`SELECT c.id,c.title,c.updated,(SELECT state FROM turns WHERE chat=c.id
    ORDER BY created DESC, rowid DESC LIMIT 1) state FROM chats c ORDER BY c.updated DESC`);
  const {n}=await get(env,'SELECT ('+count+') n');
  return {chats,remaining:Math.max(0,limit(env)-n)};
}
export async function gallery(env){
  return all(env,`SELECT i.id,i.mime,t.chat,t.prompt,t.model,t.ratio,t.source,t.created,c.title
    FROM images i JOIN turns t ON t.id=i.turn JOIN chats c ON c.id=t.chat
    ORDER BY t.created DESC,i.rowid DESC`);
}
export async function readThread(env,chat){
  const thread=await get(env,'SELECT id,title FROM chats WHERE id=?',chat);
  requireThat(thread,'Conversation not found.',404);
  const rows=await all(env,'SELECT * FROM turns WHERE chat=? ORDER BY created,rowid',chat);
  const images=await all(env,`SELECT i.id,i.turn,i.mime FROM images i JOIN turns t ON t.id=i.turn
    WHERE t.chat=? ORDER BY i.rowid`,chat);
  return {...thread,turns:rows.map(t=>{
    // Only return the public view. Never return provider IDs, recovery payloads or URLs.
    const {retryAnswer,...snap}=JSON.parse(t.snapshot||'{}');
    const stale=t.state==='submitting'&&Date.now()-t.created>90000;
    return {id:t.id,prompt:t.prompt,source:t.source,model:models[t.model][1],modelKey:t.model,ratio:t.ratio,
      created:t.created,...snap,state:stale?'uncertain':t.state,
      ...(stale&&{failure:'The submission was not confirmed. Check again before creating a new request.'}),
      images:images.filter(i=>i.turn===t.id)};
  })};
}
export async function lookup(env,turn){
  const row=await get(env,'SELECT chat FROM turns WHERE id=?',turn);
  requireThat(row,'No saved request was found.',404);
  return readThread(env,row.chat);
}
async function update(env,turn,response){
  const snap=snapshot(response);
  const done=['completed','failed','incomplete','cancelled'].includes(response.status);
  let state=done?response.status:snap.pending?'waiting':'running';
  if(!done&&snap.retryInput){
    const retry=JSON.parse(turn.snapshot||'{}').retryAnswer;
    state='recoverable';
    if(retry?.answer.input_request_id===snap.retryInput){
      snap.retryAnswer=retry;
      snap.failure='fal saved your answer but could not resume. Retry the same answer.';
    }else snap.failure='The answer could not be resumed. Check the request status.';
  }
  if(done){
    try{
      const count=await saveImages(env,turn.id,response);
      if(!snap.failure&&!count&&state==='completed')snap.failure='No image was returned. Try a more specific prompt.';
      if(!snap.failure&&state==='incomplete')snap.failure='The request ended before it finished. Review any saved image before trying again.';
    }catch{
      snap.failure='The image could not be saved. Retry the download without generating again.';
      state='recoverable';
    }
  }
  await run(env,`UPDATE turns SET state=?,snapshot=?,remote=? WHERE id=?
    AND (snapshot IS NULL OR coalesce(json_extract(snapshot,'$.sequence'),-1)<? OR
      (json_extract(snapshot,'$.sequence')=? AND state NOT IN ('completed','failed','cancelled','incomplete')))`,
    state,JSON.stringify(snap),response.id,turn.id,snap.sequence,snap.sequence);
}
const lockMessage='fal has locked this account. New requests are paused until access is restored. You can still view the example edit and saved images.';
function failMessage(e){
  const status=e.status??e.cause?.status;
  if(/account is locked/i.test(e.message))return lockMessage;
  if([401,403].includes(status))return 'fal access was denied. Check that the server key is active and has Agent access.';
  if(status===402)return 'The fal credit balance is empty. Existing images are still available.';
  if(status===429)return 'fal is rate limiting requests. Try again in a little while.';
  if(status===422||status===400)return 'The model rejected this request. Try a different prompt or model.';
  return 'The connection was interrupted. Check the conversation before sending again.';
}
export async function access(env){
  if(!env.FAL_KEY)return {warning:'The server needs a fal key before it can create images.'};
  try{
    await agentClient(env.FAL_KEY).agent.models.listAgentModels({timeoutMs:8000});
    return {warning:null};
  }catch(e){return {warning:failMessage(e)};}
}
export async function send(env,body){
  const prompt=typeof body.prompt==='string'?body.prompt.trim():'';
  requireThat(prompt&&prompt.length<=2500,'Enter a prompt of 1–2,500 characters.');
  requireThat(typeof body.model==='string'&&Object.hasOwn(models,body.model)&&ratios.includes(body.ratio),'Choose a supported model and aspect ratio.');
  requireThat(!body.image||!body.source,'Choose a single reference image.');
  requireThat(!body.source&&!body.image||['gpt','nano'].includes(body.model),'Choose an image editing model.');
  const turn=body.id;
  requireThat(isId(turn)&&(!body.chat||isId(body.chat))&&(!body.source||isId(body.source)),'Invalid request ID.');
  const old=await get(env,'SELECT chat FROM turns WHERE id=?',turn);
  if(old)return readThread(env,old.chat);
  requireThat(env.FAL_KEY,'The server needs a fal key before it can create images.',503);
  const chat=body.chat||id();
  const session=body.chat?await get(env,'SELECT * FROM chats WHERE id=?',chat):null;
  requireThat(!body.chat||session,'Conversation not found.',404);
  let reference;
  if(body.source){
    const src=await get(env,'SELECT i.remote FROM images i JOIN turns t ON i.turn=t.id WHERE i.id=? AND t.chat=?',body.source,chat);
    requireThat(src&&session,'Choose a saved image in this conversation.');
    reference={type:'fal.input_artifact',artifact_id:src.remote};
  }
  const file=body.image?parseUpload(body.image):null;
  const now=Date.now();
  if(!session)await run(env,'INSERT INTO chats VALUES (?,?,?,NULL)',chat,prompt.slice(0,54),now);
  const source=body.source||(file?'upload':null);
  const result=await run(env,`INSERT OR IGNORE INTO turns (id,chat,prompt,model,ratio,source,state,created)
    SELECT ?,?,?,?,?,?,'submitting',? WHERE (${count})<?
    AND NOT EXISTS (SELECT id FROM turns WHERE chat=? AND state IN ('submitting','running','waiting','recoverable','uncertain'))`,
    turn,chat,prompt,body.model,body.ratio,source,now,limit(env),chat);
  if(!result.meta.changes){
    if(!session)await run(env,'DELETE FROM chats WHERE id=? AND NOT EXISTS(SELECT id FROM turns WHERE chat=?)',chat,chat);
    const duplicate=await get(env,'SELECT chat FROM turns WHERE id=?',turn);
    if(duplicate)return readThread(env,duplicate.chat);
    throw new Problem(409,'Finish the active request or check the workspace request limit.');
  }
  const client=agentClient(env.FAL_KEY);
  let submitted=false;
  try{
    if(file){
      const url=await client.storage.upload(file,{lifecycle:{expiresIn:'1d'}});
      reference={type:'input_image',image_url:url};
    }
    const request=makeRequest({...body,prompt,reference,conversation:session?.remote});
    submitted=true;
    const response=await client.agent.responses.create(request,{idempotencyKey:turn,timeoutMs:24000});
    await env.DB.batch([
      env.DB.prepare('UPDATE chats SET updated=?,remote=? WHERE id=?').bind(now,response.fal.conversation_id,chat),
      env.DB.prepare("UPDATE turns SET remote=?,state='running' WHERE id=?").bind(response.id,turn)
    ]);
    await update(env,{id:turn},response);
  }catch(e){
    const status=e.status||e.cause?.status;
    const state=!submitted||[400,401,402,403,404,422,429].includes(status)?'failed':'uncertain';
    await run(env,`UPDATE turns SET state=?,snapshot=? WHERE id=? AND remote IS NULL`,
      state,JSON.stringify({failure:failMessage(e)}),turn);
    // An accepted response can still be retrieved even if its first snapshot failed.
    await run(env,`UPDATE turns SET state='recoverable',snapshot=? WHERE id=? AND remote IS NOT NULL AND snapshot IS NULL`,
      JSON.stringify({failure:'The request was accepted. Check its status without sending again.'}),turn);
  }
  return readThread(env,chat);
}
export async function refresh(env,chat,action,body={}){
  const turn=await get(env,latest,chat);
  requireThat(turn,'No active request.',404);
  requireThat(!body.turn||body.turn===turn.id,'This conversation changed. Reopen it before taking action.',409);
  if(!active.includes(turn.state))return readThread(env,chat);
  if(!turn.remote&&action==='refresh')return readThread(env,chat);
  requireThat(turn.remote&&env.FAL_KEY,'This request cannot be resumed. Check the conversation and fal access.',409);
  const api=agentClient(env.FAL_KEY).agent.responses;
  const options={timeoutMs:15000};
  try{
    let response;
    if(action==='cancel'){
      response=await api.cancel(turn.remote,{...options,idempotencyKey:turn.id+'-cancel'});
    }else{
      response=await api.retrieve(turn.remote,options);
      if(action==='answer'){
        const saved=JSON.parse(turn.snapshot||'{}');
        const retry=response.fal.pending_submission;
        let command=saved.retryAnswer;
        if(retry){
          requireThat(command?.answer.input_request_id===retry.input_request_id,'The original answer is unavailable. Check the request status.',409);
        }else{
          const answer=getAnswer(response,body);
          requireThat(answer,'Check your answer or reload the conversation.',409);
          command={answer,key:turn.id+'-'+response.fal.sequence_number};
          const result=await run(env,`UPDATE turns SET snapshot=? WHERE id=? AND state='waiting'
            AND snapshot=?`,JSON.stringify({...saved,retryAnswer:command}),turn.id,turn.snapshot);
          requireThat(result.meta.changes,'The question changed. Reopen the conversation.',409);
        }
        response=await api.answer(turn.remote,command.answer,{...options,idempotencyKey:command.key});
        turn.snapshot=JSON.stringify({...saved,retryAnswer:command});
      }
    }
    await update(env,turn,response);
    return readThread(env,chat);
  }catch(e){
    if(e instanceof Problem)throw e;
    throw new Problem(502,failMessage(e));
  }
}
