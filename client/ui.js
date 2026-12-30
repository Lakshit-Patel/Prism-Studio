const $=id=>document.getElementById(id);
const node=(tag,cls='',text='')=>{
  const el=document.createElement(tag);
  el.className=cls;el.textContent=text;return el;
};
function button(text,icon,fn,cls=''){
  const b=node('button',cls,text);b.type='button';b.onclick=fn;
  if(icon){const i=node('i');i.dataset.lucide=icon;b.prepend(i);}
  return b;
}
const picture=(src,alt)=>Object.assign(node('img'),{src,alt});
const imageUrl=id=>'/api/image/'+id;
const active=t=>['running','submitting','waiting','recoverable','uncertain'].includes(t?.state);
const last=()=>thread?.turns.at(-1);
let accessWarning=null;
let thread=null,items=[],ref=null,remaining=0,timeout,noticeTimer,busy=false,view=0;
const ideas=[
  'Studio product photograph of cobalt blue headphones floating above a powder blue backdrop, soft diagonal shadows, clean commercial lighting, no text.',
  'Red sandstone mesas in a vast desert valley at golden hour, blue sky, long shadows, wide cinematic composition.',
  'A quiet alpine lake with a small stone cottage at the edge, hazy blue mountains, still water reflecting the morning light, editorial travel photography.'
];
function toast(text){
  $('notice').hidden=false;$('notice').textContent=text;
  clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>$('notice').hidden=true,4600);
}
let mode='home',gallery=[],accessCheck=0,failedPolls=0,uploadVersion=0,requestId=null;
const drafts=new Map();
const draftKey=()=>thread?.id||'new';
const saveDraft=()=>{
  if(mode==='gallery')return;
  const prompt=$('prompt').value;
  const key=draftKey();
  if(prompt||ref)drafts.set(key,{prompt,ref,model:$('model').value,ratio:$('ratio').value});
  else drafts.delete(key);
};
function displayLogin(){
  clearTimeout(timeout);view++;accessCheck++;uploadVersion++;requestId=null;
  thread=null;items=[];ref=null;gallery=[];drafts.clear();busy=false;
  $('app').hidden=true;$('login').hidden=false;
  $('signin').reset();$('pass').type='password';$('loginError').textContent='';
  for(const key of ['thread','tiles','recent','attachment','body'])$(key).replaceChildren();
  for(const key of ['prompt','findChat','findImage'])$(key).value='';
  if($('modal').open)$('modal').close();
  location.hash='';
}
async function api(path,body){
  const res=await fetch('/api/'+path,{cache:'no-store',signal:AbortSignal.timeout(70000),
    ...(body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json','X-Prism':'1'},body:JSON.stringify(body)})});
  const data=await res.json();
  if(!res.ok){
    if(res.status===401&&path!=='login'&&!$('app').hidden)displayLogin();
    const error=Error(data.error||'Please try again.');error.status=res.status;throw error;
  }
  return data;
}
const small=()=>matchMedia('(max-width:800px)').matches;
function closeDrawer(){
  if(small()){$('app').classList.remove('folded');$('menu').ariaExpanded='false';}
}
$('menu').onclick=()=>{
  const open=$('app').classList.toggle('folded');
  $('menu').ariaExpanded=String(small()?open:!open);
  if(open&&small())$('closeSide').focus();
};
$('closeSide').onclick=$('veil').onclick=()=>{closeDrawer();$('menu').focus();};
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&small()&&!$('modal').open&&$('app').classList.contains('folded')){
    closeDrawer();$('menu').focus();
  }
});
$('reveal').onclick=()=>{
  const show=$('pass').type==='password';
  $('pass').type=show?'text':'password';$('reveal').ariaLabel=show?'Hide password':'Show password';
};
$('signin').onsubmit=async e=>{
  e.preventDefault();const submit=e.target.querySelector('button[type=submit]');
  submit.disabled=true;$('loginError').textContent='';
  try{await api('login',Object.fromEntries(new FormData(e.target)));await init();}
  catch(e){$('loginError').textContent=e.message;}
  finally{submit.disabled=false;}
};
$('logout').onclick=async()=>{
  if(busy)return toast('Wait for the current request to be saved.');
  try{await api('logout',{});displayLogin();}catch(e){toast(e.message);}
};
function history(){
  const query=$('findChat').value.trim().toLowerCase();
  $('recent').replaceChildren();
  for(const c of items){
    if(!c.title.toLowerCase().includes(query))continue;
    const b=button('',active(c)?'clock':'message-square',()=>openChat(c.id),thread?.id===c.id?'selected':'');
    b.append(node('span','',c.title));b.title=c.title;$('recent').append(b);
  }
  if(query&&!$('recent').children.length)$('recent').append(node('p','meta','No matching chats.'));
  drawIcons();
}
$('findChat').oninput=history;
let syncVersion=0;
async function sync(){
  const v=++syncVersion;
  const data=await api('chats');
  if(v!==syncVersion)return;
  items=data.chats;remaining=data.remaining;
  $('quota').textContent=remaining+' '+(remaining===1?'request':'requests')+' left';
  history();updateControls();
}
async function init(){
  await sync();$('app').hidden=false;$('login').hidden=true;
  $('signin').reset();$('app').classList.remove('folded');
  const saved=location.hash.slice(1);
  if(items.some(c=>c.id===saved))await openChat(saved);
  else start();
  checkAccess();
}
async function checkAccess(){
  const panel=$('accessWarning');
  const v=++accessCheck;
  accessWarning='Checking fal access…';updateControls();
  try{
    const result=await api('access');
    if(v!==accessCheck)return;
    accessWarning=result.warning;
  }catch{
    if(v!==accessCheck)return;
    accessWarning='Could not check fal access. Your saved images are still available.';
  }
  panel.replaceChildren();panel.hidden=!accessWarning;
  if(accessWarning)panel.append(node('span','',accessWarning),button('Check access','refresh-cw',checkAccess));
  drawIcons();updateControls();
}
function setRef(value){
  uploadVersion++;
  ref=value;const a=$('attachment');a.hidden=!ref;a.replaceChildren();
  for(const o of $('model').options)o.disabled=!!ref&&['dev','schnell'].includes(o.value);
  if(ref){
    if($('model').selectedOptions[0].disabled)$('model').value='nano';
    a.append(picture(ref.src,'Reference'),node('span','',ref.label||'Editing image'),button('','x',()=>setRef(null)));
    a.lastChild.ariaLabel='Remove reference';
  }
  $('prompt').placeholder=ref?'What should change?':'Describe the image you want to create…';
  updateControls();drawIcons();
}
function grow(){
  const p=$('prompt');p.style.height='auto';p.style.height=Math.min(145,Math.max(60,p.scrollHeight))+'px';
  $('length').hidden=p.value.length<1800;$('length').textContent=p.value.length+'/2500';
}
$('prompt').oninput=grow;
function changeMode(next,data=null){
  clearTimeout(timeout);view++;failedPolls=0;
  mode=next;thread=data;closeDrawer();
  $('stage').classList.toggle('conversation',mode==='chat');
  for(const key of ['welcome','examples','thread','gallery','compose'])
    $(key).hidden=key==='compose'?mode==='gallery':key==='thread'?mode!=='chat':key==='gallery'?mode!=='gallery':mode!=='home';
  $('work').classList.toggle('selected',mode!=='gallery');
  $('library').classList.toggle('selected',mode==='gallery');
  $('title').textContent=mode==='home'?'New chat':mode==='chat'?thread.title:'My images';
  $('title').title=$('title').textContent;
  location.hash=thread?.id||'';
  $('stage').scrollTop=0;
  const draft=drafts.get(draftKey());
  $('prompt').value=draft?.prompt||'';
  $('model').value=draft?.model||'schnell';$('ratio').value=draft?.ratio||last()?.ratio||'4:3';
  setRef(draft?.ref||null);grow();history();
  if(thread){render(true);observe();}
}
function start(){
  if(busy)return toast('Wait for the current request to be saved.');
  saveDraft();changeMode('home');$('prompt').focus({preventScroll:true});
}
$('new').onclick=$('work').onclick=start;
function updateControls(){
  const disabled=busy||active(last())||!!requestId;
  for(const key of ['prompt','attach','model','ratio','send'])$(key).disabled=disabled;
  $('send').disabled=disabled||!!accessWarning||remaining===0;
  $('send').title=accessWarning||(!remaining?'No requests left':disabled?'Finish this request first':ref?'Edit image':'Generate image');
  $('send').ariaLabel=ref?'Edit image':'Generate image';
  $('compose').classList.toggle('locked',disabled);
  document.querySelectorAll('#thread .qa button,#thread .progress button').forEach(b=>b.disabled=busy);
}
async function openChat(id,focus){
  if(busy)return toast('Wait for the current request to be saved.');
  const v=++view;
  try{
    const data=await api('chats/'+id);
    if(v!==view)return;
    saveDraft();changeMode('chat',data);
    if(focus)$('img-'+focus)?.scrollIntoView({block:'center'});
  }catch(e){if(v===view){toast(e.message);observe();}}
}
$('library').onclick=async()=>{
  if(busy)return toast('Wait for the current request to be saved.');
  saveDraft();changeMode('gallery');
  const v=view;
  $('tiles').replaceChildren(node('p','','Loading images…'));
  try{
    const data=await api('gallery');
    if(v!==view)return;
    gallery=data;showGallery();
  }catch(e){if(v===view)$('tiles').replaceChildren(node('p','error',e.message));}
};
function showGallery(){
  const tiles=$('tiles');tiles.replaceChildren();
  const q=$('findImage').value.trim().toLowerCase();
  const filter=$('filter').value;
  for(const img of gallery){
    if(filter!=='all'&&filter!==(img.source?'edit':'new'))continue;
    if(![img.title,img.prompt,img.model].join(' ').toLowerCase().includes(q))continue;
    const tile=button('','',()=>openChat(img.chat,img.id),'tile');
    const photo=picture(imageUrl(img.id),'');photo.loading='lazy';
    tile.append(photo,node('span','',img.prompt),node('small','meta',img.source?'Edit':'Original'));
    tile.title=img.prompt;tiles.append(tile);
  }
  if(!tiles.children.length)tiles.append(node('p','meta',gallery.length?'No matching images.':'Generated images will appear here.'));
}
$('findImage').oninput=$('filter').onchange=showGallery;
document.querySelectorAll('[data-idea]').forEach(b=>b.onclick=()=>{
  $('prompt').value=ideas[Number(b.dataset.idea)];grow();$('prompt').focus();
});
$('attach').onclick=()=>$('upload').click();
function upload(f){
  if(!f||$('attach').disabled||mode==='gallery')return;
  if(!['image/jpeg','image/png','image/webp'].includes(f.type)||f.size>4194304)return toast('Choose a JPG, PNG or WebP up to 4 MB.');
  const v=++uploadVersion;
  const reader=new FileReader();
  reader.onload=async()=>{
    const img=picture(reader.result,'');
    try{await img.decode();}catch{return toast('This image could not be opened.');}
    if(v!==uploadVersion||$('attach').disabled)return;
    setRef({src:reader.result,image:reader.result,label:f.name||'Uploaded image'});grow();$('prompt').focus();
  };
  reader.onerror=()=>toast('Could not read this image.');reader.readAsDataURL(f);
}
$('upload').onchange=()=>{upload($('upload').files[0]);$('upload').value='';};
$('prompt').onpaste=e=>{
  const f=e.clipboardData?.files[0];
  if(f){e.preventDefault();upload(f);}
};
const files=e=>e.dataTransfer?.types.includes('Files');
$('stage').ondragover=e=>{
  if(!files(e))return;
  e.preventDefault();
  if(mode!=='gallery'&&!$('attach').disabled)$('dropZone').hidden=false;
};
$('stage').ondragleave=e=>{if(!$('stage').contains(e.relatedTarget))$('dropZone').hidden=true;};
$('stage').ondrop=e=>{
  if(!files(e))return;
  e.preventDefault();$('dropZone').hidden=true;
  if(e.dataTransfer.files.length!==1)return toast('Attach one image at a time.');
  upload(e.dataTransfer.files[0]);
};
function modal(title,...parts){
  const heading=node('h2','',title);heading.id='modalTitle';
  $('body').replaceChildren(heading,...parts);drawIcons();
  if(!$('modal').open)$('modal').showModal();
  $('modal').scrollTop=0;
}
$('closeModal').onclick=()=>$('modal').close();
$('modal').onclick=e=>{if(e.target===$('modal')){
  const rect=$('modal').getBoundingClientRect();
  if(e.clientX<rect.left||e.clientX>rect.right||e.clientY<rect.top||e.clientY>rect.bottom)$('modal').close();
}};
$('about').onclick=$('quota').onclick=()=>modal('How it works',
  node('p','','Describe an image and choose a model. Press Enter to send, or Shift + Enter for a new line. A suggested prompt never sends automatically.'),
  node('p','','Choose Edit on any result, or attach, paste or drop a JPEG, PNG or WebP up to 4 MB. Your prompt and reference go to fal.'),
  node('p','','This is a shared reviewer workspace. Anyone with the login can see the history. Don’t upload private material.'),
  node('p','',remaining+' requests left. Each send can spend fal credits. The request limit is not a dollar budget.'),
  Object.assign(node('a','demo-link','Watch the demo'),{href:'/demo'}));
$('demo').onclick=$('tryEdit').onclick=()=>{
  closeDrawer();
  const details=node('div','credits');
  details.append(node('span','','Original · FLUX Schnell'),node('span','','Edit · Nano Banana 2.1'));
  modal('Example edit',node('p','','“Change just the color of the headphones to vivid tangerine orange. Keep the composition, lighting, framing and background the same.”'),
    sampleEdit(),details,node('p','meta','Drag to compare two saved results. No credits used.'),
    button('Use original prompt','copy',()=>{
      $('modal').close();
      if(mode!=='home')start();
      if(mode==='home'&&!busy){
        setRef(null);$('model').value='schnell';$('prompt').value=ideas[0];grow();$('prompt').focus();
      }
    },'primary'));
};
function edit(img,turn){
  if(active(last())||busy)return toast('Finish the current request first.');
  if($('modal').open)$('modal').close();
  setRef({src:imageUrl(img.id),source:img.id,label:'Editing saved image'});
  $('ratio').value=turn.ratio;
  $('prompt').focus();$('prompt').scrollIntoView({block:'nearest'});
}
function copyPrompt(turn){
  if(active(last())||busy)return toast('Finish the current request first.');
  if($('modal').open)$('modal').close();
  const source=turn.source&&turn.source!=='upload'?turn.source:null;
  setRef(source?{src:imageUrl(source),source,label:'Editing saved image'}:null);
  $('prompt').value=turn.prompt;$('model').value=turn.modelKey;$('ratio').value=turn.ratio;
  grow();$('prompt').focus();
  if(turn.source==='upload')toast('Attach the original file again before sending.');
}
const revisions=()=>thread.turns.flatMap(turn=>turn.images.map(img=>({img,turn})));
function compareImage(img,turn){
  const choices=revisions().filter(r=>r.img.id!==img.id);
  const select=node('select');select.ariaLabel='Compare against';
  for(const {img:other,turn:parent} of choices){
    const label=(turn.source===other.id?'Source · ':'')+parent.prompt.slice(0,30)+(parent.prompt.length>30?"…":"");
    select.append(new Option(label,other.id));
  }
  select.value=choices.find(r=>r.img.id===turn.source)?.img.id||choices.at(-1).img.id;
  const preview=node('div','review');
  const details=node('div','credits');
  function update(){
    const other=choices.find(r=>r.img.id===select.value);
    preview.replaceChildren(comparison(imageUrl(other.img.id),imageUrl(img.id),turn.ratio));
    details.replaceChildren(node('span','','Left · '+other.turn.model),node('span','','Right · '+turn.model));
  }
  select.onchange=update;update();
  const label=node('label','against','Compare against');label.append(select);
  modal('Compare images',label,preview,details,actions(img,turn,true));
}
function actions(img,turn,comparing=false){
  const bar=node('div','actions');
  bar.append(button('Edit','square-pen',()=>edit(img,turn),'edit'));
  if(!comparing&&revisions().length>1)bar.append(button('Compare','git-compare',()=>compareImage(img,turn)));
  const download=node('a','','Download');
  download.href=imageUrl(img.id)+'?download';download.download='';
  const icon=node('i');icon.dataset.lucide='download';download.prepend(icon);
  bar.append(download);return bar;
}
function imageCard(img,turn){
  const card=node('div','image-card');card.id='img-'+img.id;
  const im=picture(imageUrl(img.id),turn.prompt);
  im.loading='lazy';
  const [w,h]=turn.ratio.split(':').map(Number);
  im.style.aspectRatio='auto '+w+' / '+h;
  im.style.width=Math.round(470*w/h)+'px';
  const show=button('','',()=>{
    const full=picture(im.src,turn.prompt);
    const metadata=node('div','meta',turn.model+' · '+turn.ratio);
    full.onload=()=>metadata.textContent=turn.model+' · '+full.naturalWidth+' × '+full.naturalHeight+' px';
    modal('Image details',full,metadata,node('p','',turn.prompt),actions(img,turn));
  },'zoom');
  show.ariaLabel='Preview image';show.append(im);
  card.append(show,actions(img,turn));return card;
}
function question(pending){
  const form=node('form','qa');form.append(node('p','',pending.prompt));
  if(pending.kind==='approval'){
    for(const decision of ['approve','reject'])form.append(button(decision==='approve'?'Approve':'Reject','',()=>act('answer',{decision,inputId:pending.id}),decision==='approve'?'primary':''));
    return form;
  }
  for(const q of pending.questions){
    const field=node('fieldset');field.append(node('legend','',q.text));
    for(const option of q.options){
      const label=node('label','',option.label);
      const input=Object.assign(node('input'),{name:q.id,type:q.multiple?'checkbox':'radio',value:option.id});
      label.prepend(input);field.append(label);
    }
    if(q.allow_text)field.append(Object.assign(node('input'),{name:q.id+'-text',type:'text',placeholder:'Your answer',maxLength:1000,ariaLabel:q.text}));
    form.append(field);
  }
  form.append(node('button','primary','Send answer'));
  form.onsubmit=e=>{
    e.preventDefault();const f=new FormData(form);
    act('answer',{inputId:pending.id,answers:pending.questions.map(q=>({question_id:q.id,selected_option_ids:f.getAll(q.id),text:f.get(q.id+'-text')}))});
  };
  return form;
}
function render(scroll){
  const pane=$('thread'),oldScroll=pane.scrollTop;
  const fragment=document.createDocumentFragment();
  for(const turn of thread.turns){
    const row=node('article','turn');
    const user=node('div','user',turn.prompt);
    const source=turn.source;
    if(source&&source!=='upload'){
      const reference=button('Source image','',()=>$('img-'+source)?.scrollIntoView({block:'center'}),'source');
      reference.prepend(picture(imageUrl(source),''));
      user.prepend(reference);
    }else if(source)user.prepend(node('span','meta','Uploaded reference'));
    const reuse=button('Reuse prompt','copy',()=>copyPrompt(turn),'reuse');
    row.append(user,reuse);
    const reply=node('section','agent');
    const title=node('div','agent-label');
    title.append(node('span','mark'),node('span','','Prism'),node('span','meta',(turn.operation||turn.model)+' · '+turn.ratio));
    if(Number.isFinite(turn.settled))title.append(node('span','meta','· $'+turn.settled.toFixed(4)));
    reply.append(title);
    const msg=turn.message?.trim();
    if(msg&&!turn.images.length&&!turn.pending)reply.append(node('p','',msg));
    for(const img of turn.images)reply.append(imageCard(img,turn));
    if(turn.failure)reply.append(node('p','error',turn.failure));
    if(turn.state==='waiting'&&turn.pending)reply.append(question(turn.pending));
    if(['running','submitting'].includes(turn.state)){
      const card=node('div','progress');card.setAttribute('role','status');
      const spin=node('i');spin.dataset.lucide='loader-circle';
      const state=turn.status==='queued'?'Waiting in queue…':turn.source?'Editing your image…':'Creating your image…';
      card.append(spin,node('span','',failedPolls?'Reconnecting…':turn.progress||state));
      if(turn.state==='running')card.append(button('Cancel','',()=>act('cancel')));
      reply.append(card);
    }
    if(turn.state==='recoverable'){
      const retry=turn.retryInput;
      reply.append(button(retry?'Retry answer':'Check and save result','refresh-cw',()=>act(retry?'answer':'refresh'),'retry'));
    }
    if(turn.state==='uncertain')reply.append(button('Check status','refresh-cw',()=>act('refresh'),'retry'));
    if(turn.state==='cancelled')reply.append(node('p','meta','Request cancelled.'));
    row.append(reply);fragment.append(row);
  }
  pane.replaceChildren(fragment);updateControls();drawIcons();
  pane.scrollTop=scroll?pane.scrollHeight:oldScroll;
}
function observe(){
  clearTimeout(timeout);
  if(last()?.state==='running'||last()?.state==='submitting'){
    const interval=failedPolls?Math.min(30000,5000*2**failedPolls):document.hidden?15000:3200;
    timeout=setTimeout(()=>act('refresh'),interval);
  }
}
let operation=0;
async function act(action,data={}){
  if(busy||!thread)return;
  const v=view,op=++operation;
  clearTimeout(timeout);
  if(action!=='refresh'){busy=true;updateControls();}
  try{
    const next=await api('chats/'+thread.id+'/'+action,{turn:last().id,...data});
    if(view!==v||op!==operation)return;
    const more=next.turns.at(-1)?.state!==last().state;
    const redraw=more||failedPolls||JSON.stringify(next)!==JSON.stringify(thread);
    failedPolls=0;thread=next;if(redraw)render(more);observe();
    if(!active(last()))await sync();
  }catch(e){
    if(view!==v||op!==operation)return;
    if(action==='refresh'&&last()?.state==='running'){
      failedPolls++;
      if(failedPolls===1){toast('Connection interrupted. Checking this request again.');render(false);}
      if(failedPolls>=4||e.status===409){
        clearTimeout(timeout);
        const card=$('thread').querySelector('.turn:last-child .progress');
        if(card)card.replaceChildren(node('span','','Updates paused.'),button('Check status','refresh-cw',()=>act('refresh')));
        drawIcons();return;
      }
    }else toast(e.message);
    observe();
  }finally{if(action!=='refresh'){busy=false;updateControls();}}
}
$('prompt').onkeydown=e=>{
  if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();$('compose').requestSubmit();}
};
async function accept(data){
  drafts.delete(draftKey());requestId=null;changeMode('chat',data);
  await sync().catch(()=>toast('The request was saved. Refresh for the latest request count.'));
  if(last()?.failure&&!last()?.images.length)checkAccess();
}
async function recover(){
  if(!requestId||busy)return;
  const v=view;busy=true;updateControls();
  try{
    const data=await api('requests/'+requestId);
    if(v===view)await accept(data);
  }catch(e){
    if(v!==view)return;
    toast(e.status===404?'Not saved yet. Check again before sending a new request.':'Cannot confirm the request yet. Check again.');
    const panel=$('accessWarning');
    panel.hidden=false;panel.replaceChildren(node('span','','Submission not confirmed. Don’t send it twice.'),button('Check request','refresh-cw',recover));
    drawIcons();
  }finally{busy=false;updateControls();}
}
$('compose').onsubmit=async e=>{
  e.preventDefault();
  if(busy||active(last())||requestId)return;
  const prompt=$('prompt').value.trim();
  if(!prompt)return toast('Describe the image you want.');
  if(accessWarning)return toast(accessWarning);
  if(!remaining)return toast('This workspace has reached its request limit.');
  const body={prompt,model:$('model').value,ratio:$('ratio').value,id:crypto.randomUUID(),chat:thread?.id,source:ref?.source,image:ref?.image};
  const v=view;busy=true;updateControls();
  $('send').replaceChildren(node('i'));$('send').firstChild.dataset.lucide='loader-circle';drawIcons();
  try{
    const data=await api('send',body);
    if(v===view)await accept(data);
  }catch(e){
    if(v!==view)return;
    if(e.status&&e.status<500){
      toast(e.message);
      if(e.status===409)await sync().catch(()=>{});
    }else requestId=body.id;
  }finally{
    busy=false;updateControls();
    $('send').replaceChildren(node('i'));$('send').firstChild.dataset.lucide='arrow-up';drawIcons();
    if(requestId)await recover();
  }
};
drawIcons();
init().catch(e=>{displayLogin();if(e.status!==401)$('loginError').textContent='Could not reach the studio. Please try again.';});
