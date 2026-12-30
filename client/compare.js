// Both panes use the same frame; clipping the top image never stretches either file.
function comparison(before,after,ratio='4:3'){
  const view=document.createElement('div');
  view.className='comparison';
  view.style.aspectRatio=ratio.replace(':',' / ');
  const first=Object.assign(new Image(),{src:before,alt:'Original'});
  const second=Object.assign(new Image(),{src:after,alt:'Edit',className:'second'});
  const line=document.createElement('span');line.className='split';
  const knob=document.createElement('span');knob.className='knob';
  line.append(knob);
  const label=text=>Object.assign(document.createElement('span'),{className:'compare-label',textContent:text});
  const left=label('Original'),right=label('Edit');
  const slider=Object.assign(document.createElement('input'),{type:'range',min:0,max:100,value:50});
  slider.setAttribute('aria-label','Compare original and edit');
  function reveal(){
    const percent=Number(slider.value);
    line.style.left=percent+'%';
    second.style.clipPath='inset(0 0 0 '+percent+'%)';
    slider.setAttribute('aria-valuetext',percent+'% original, '+(100-percent)+'% edit');
    left.hidden=percent<22;
    right.hidden=percent>84;
  }
  slider.oninput=reveal;
  view.append(first,second,line,left,right,slider);
  reveal();
  return view;
}
const sampleEdit=()=>comparison('/blue.jpg','/orange.png');
for(const target of document.querySelectorAll('[data-example]'))target.append(sampleEdit());
