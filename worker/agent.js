import { createFalClient } from '@fal-ai/client';

export const models = {
  schnell: ['fal-ai/flux/schnell', 'FLUX Schnell'],
  dev: ['fal-ai/flux/dev', 'FLUX Dev'],
  nano: ['google/nano-banana-2.1', 'Nano Banana 2.1'],
  gpt: ['openai/gpt-image-2', 'GPT Image 2']
};
export const ratios = ['1:1', '4:3', '3:4', '16:9', '9:16'];

export function agentClient(key) {
  return createFalClient({credentials: key, retry: {maxRetries: 0}});
}

export function makeRequest({prompt, model, ratio, conversation, reference}) {
  const endpoint = models[model][0] + (reference ? '/edit' : '');
  const instruction = [
    'Use only the image endpoint ' + endpoint + '. Generate exactly ONE image, no variants.',
    'Do not use other models, video, audio, search or external tools. If unavailable, stop and explain.',
    reference ? 'Edit the provided image. Preserve details not requested to change.' :
      'Create a new image, not an edit of any previous image.',
    'Use aspect ratio ' + ratio + '. Keep your reply brief. User request:',
    prompt
  ].join('\n');
  const content = [{type: 'input_text', text: instruction}];
  if (reference) content.push(reference);
  return {
    ...(conversation ? {conversation} : {}),
    input: [{role: 'user', content}],
    fal: {on_ambiguity: 'ask', generation_settings_overrides: {
      preferences: {aspect_ratio: ratio}, reviewBeforeGenerating: false,
      ...(!reference && {groups: {'text-to-image': {model: endpoint}}})
    }}
  };
}

export function snapshot(response){
  const active=response.output.filter(x=>x.type==='fal.operation');
  const last=active.at(-1);
  const pending=response.pending_inputs?.find(x=>x.status==='pending');
  const retry=response.fal.pending_submission;
  const task=last?.name;
  const label=Object.values(models).find(([ep])=>task===ep||task===ep+'/edit')?.[1];
  const cost=response.usage?.cost;
  const settled=cost?.currency==='USD'&&Number.isFinite(cost.settled)&&cost.settled>=0?cost.settled:null;
  return {
    sequence:response.fal.sequence_number, status:response.status,
    message:response.output_text?.slice(0,3000)??'',settled,
    operation:label, progress:last?.progress?.message?.slice(0,160),
    pending:pending?{id:pending.id,kind:pending.kind,prompt:pending.prompt,questions:pending.questions}:null,
    retryInput:retry?.input_request_id,
    failure:response.error||last?.status==='failed'?'The agent could not finish this request. Check the prompt or choose a different model.':null
  };
}
export function getAnswer(response,body){
  const pending=response.pending_inputs.find(x=>x.status==='pending');
  if(!pending||(body.inputId&&body.inputId!==pending.id))return;
  const input_request_id=pending.id;
  if(pending.kind==='approval'){
    if(!['approve','reject'].includes(body.decision))return;
    return {input_request_id,answer:{kind:'approval',decision:body.decision}};
  }
  if(!Array.isArray(body.answers)||body.answers.length!==pending.questions.length)return;
  const answers=[];
  for(const q of pending.questions){
    const a=body.answers.find(x=>x?.question_id===q.id);
    const chosen=a?.selected_option_ids;
    const text=q.allow_text && typeof a?.text==='string'?a.text.trim().slice(0,1000):'';
    if(!Array.isArray(chosen)||(!text&&!chosen.length)||(!q.multiple&&chosen.length>1)||
       chosen.length!==new Set(chosen).size||!chosen.every(i=>q.options.some(o=>o.id===i)))return;
    answers.push({question_id:q.id,selected_option_ids:chosen,...(text&&{text})});
  }
  return {input_request_id,answer:{kind:'answers',answers}};
}
