import {getEmotion} from './icons.js';

const paths={
  calendar:'<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M4 10h16M8 14h2m4 0h2m-8 3h2"/>',
  paper:'<rect x="5" y="3" width="14" height="18" rx="3"/><path d="M9 8h6m-6 4h6m-6 4h4"/>',
  camera:'<path d="M3 8h4l2-3h6l2 3h4v12H3z"/><circle cx="12" cy="13.7" r="3.25"/>',
  sun:'<circle cx="12" cy="12" r="4.2"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2"/>',
  gallery:'<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8" cy="9" r="1.4"/><path d="m3 17 5-4 3 2 5-6 5 6"/>',
  gear:'<path d="m9.5 3-.7 2.3-2.1 1.2-2.3-.5-2 3.5L4 11.2v2l-1.6 1.7 2 3.5 2.3-.5 2.1 1.2.7 2.3h5l.7-2.3 2-1.2 2.4.5 2-3.5-1.6-1.7v-2l1.6-1.7-2-3.5-2.4.5-2-1.2-.7-2.3z"/><circle cx="12" cy="12" r="3"/>',
  back:'<path d="m14 5-7 7 7 7"/>', arrow:'<path d="m9 6 6 6-6 6"/>', close:'<path d="m6 6 12 12M18 6 6 18"/>', more:'<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  note:'<path d="M9 18V6l11-3v12M9 9l11-3"/><ellipse cx="6" cy="18" rx="3" ry="2"/><ellipse cx="17" cy="15" rx="3" ry="2"/>',
  brush:'<path d="M15 4 7.5 13l3.5 3.5L20 8l-1-3zM7.5 13c-4-.2-3 4-5.5 7 3 .2 8 0 9-3.5"/>',
  sparkle:'<path d="M10 3c0 5-2 7-7 7 5 0 7 2 7 7 0-5 2-7 7-7-5 0-7-2-7-7Zm8 10c0 3-1 4-4 4 3 0 4 1 4 4 0-3 1-4 4-4-3 0-4-1-4-4Z"/>',
  layers:'<path d="m3 8 9-5 9 5-9 5zm0 4 9 5 9-5M3 16l9 5 9-5"/>',
  play:'<path d="m8 5 12 7-12 7z" fill="currentColor" stroke="none"/>', pause:'<path d="M9 5v14m6-14v14" stroke-width="3"/>',
  once:'<path d="M3 12h13m-5-5 5 5-5 5M20 5v14"/>',
  repeat:'<path d="m15 2 4 4-4 4M19 6H8a5 5 0 0 0-5 5v1m6 10-4-4 4-4m-4 4h11a5 5 0 0 0 5-5v-1"/>',
  undo:'<path d="M9 6 4 11l5 5m-5-5h10a5 5 0 0 1 0 10"/>', redo:'<path d="m15 6 5 5-5 5m5-5H10a5 5 0 0 0 0 10"/>',
  volume:'<path d="M3 9h4l5-4v14l-5-4H3zm12 0a4 4 0 0 1 0 6m2-9a8 8 0 0 1 0 12"/>', mute:'<path d="M3 9h4l5-4v14l-5-4H3zm13 0 5 6m0-6-5 6"/>',
  tune:'<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="2.5" fill="#141414"/><circle cx="15" cy="17" r="2.5" fill="#141414"/>',
  download:'<path d="M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4"/>',
  phone:'<path d="M5 4h4l2 5-3 2a12 12 0 0 0 5 5l2-3 5 2v4c-9 4-20-7-15-15Z"/>',
  check:'<path d="m5 12 4 4 10-9"/>', scan:'<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M12 8v8m-4-4h8"/>',
};

export function icon(name,active=false){
  let svg=paths[name]||'';
  if(active&&name==='sun')svg=svg.replace('<circle','<circle fill="currentColor"');
  if(active&&name==='gallery')svg='<rect x="3" y="4" width="18" height="16" rx="3" fill="currentColor"/><circle cx="8" cy="9" r="1.4" fill="#000" stroke="none"/><path d="m4 17 4-4 3 2 5-6 4 6" stroke="#000"/>';
  if(active&&name==='gear')svg=svg.replace('<path','<path fill="currentColor"').replace('<circle','<circle fill="#000" stroke="#000"');
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${svg}</svg>`;
}

const emotionShapes={
  fangkong:'<path d="M4 12a12 12 0 0 1 24 0v5a12 12 0 0 1-24 0z"/><path d="M8 15h16" stroke="#000" stroke-width="2"/>',
  pingjing:'<circle cx="16" cy="16" r="12"/><path d="M7 16q4-5 9 0t9 0" fill="none" stroke="#000" stroke-width="2"/>',
  diluo:'<path d="m16 2 10 13a12 12 0 1 1-20 0z"/><path d="M11 21q5 4 10 0" stroke="#000" fill="none" stroke-width="2"/>',
  jinbeng:'<path d="m16 1 4 8 9-1-4 8 4 8-9-1-4 8-4-8-9 1 4-8-4-8 9 1z"/><circle cx="16" cy="16" r="2" fill="#000"/>',
  pibei:'<path d="M3 16h26a13 13 0 0 1-26 0Z"/><path d="M8 10h16" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  unknown:'<path d="M4 16c0-7 5-12 12-12s12 5 12 12-5 12-12 12S4 23 4 16Z"/><circle cx="10" cy="16" r="1.6" fill="#000"/><circle cx="16" cy="16" r="1.6" fill="#000"/><circle cx="22" cy="16" r="1.6" fill="#000"/>',
};

export function emblem(id){
  const mood=getEmotion(id);
  if(!mood)return '';
  return `<svg class="emotion-icon" viewBox="0 0 32 32" style="color:${mood.color}" fill="currentColor" aria-hidden="true">${emotionShapes[mood.id]}</svg>`;
}

const periods={
  morning:{label:'早上好',a:'#FFC47B',b:'#78A5E8',c:'#F28D80',rotate:-23},
  noon:{label:'中午好',a:'#F3C366',b:'#6DBDA6',c:'#E28671',rotate:0},
  afternoon:{label:'下午好',a:'#F78775',b:'#878ADC',c:'#EAB87B',rotate:15},
  evening:{label:'晚上好',a:'#F78775',b:'#8382DA',c:'#9E9AEF',rotate:0},
  night:{label:'夜深了',a:'#CA8DB5',b:'#777ED4',c:'#A9B1ED',rotate:27},
};

export function clock(date=new Date()){
  const hour=date.getHours();
  const period=periods[hour<5||hour>=23?'night':hour<11?'morning':hour<14?'noon':hour<18?'afternoon':'evening'];
  return {date:`${date.getMonth()+1}月${date.getDate()}日`,greeting:period.label,
    graphic:`<svg class="totem" viewBox="0 0 208 208" role="img" aria-label="时段图形"><g transform="translate(104 104) scale(1.16) rotate(${period.rotate}) translate(-104 -104)"><path fill="${period.b}" d="M105 31a80 80 0 0 1 80 80 80 80 0 0 1-80 80H31v-7a73 73 0 0 1 73-73h1Z"/><circle cx="76" cy="83" r="54" fill="${period.a}"/><path fill="${period.c}" d="M105 111h80a80 80 0 0 1-80 80Z" opacity=".45"/></g></svg>`};
}

export const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const fmtTime=sec=>`${Math.floor(sec/60)}:${String(Math.floor(sec%60)).padStart(2,'0')}`;
export const dateLabel=time=>new Intl.DateTimeFormat('zh-CN',{month:'long',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(time);
export const iconButton=(name,label,attrs='')=>`<button type="button" class="icon-button" aria-label="${label}" ${attrs}>${icon(name)}</button>`;

let toastTimer;
export function toast(message){
  const element=document.querySelector('#toast');
  clearTimeout(toastTimer);
  element.textContent=message;
  element.classList.toggle('visible',Boolean(message));
  toastTimer=setTimeout(()=>element.classList.remove('visible'),2200);
}

export function dismissSheet(){
  const dialog=document.querySelector('#overlay dialog');
  if(dialog?.open)dialog.close();
  dialog?.remove();
}

export function sheet(html,{label='操作',onClose=()=>{},className=''}={}){
  dismissSheet();
  const layer=document.querySelector('#overlay');
  layer.innerHTML=`<dialog aria-label="${label}" class="sheet ${className}"><div class="sheet-grip"></div>${html}</dialog>`;
  const dialog=layer.firstElementChild;
  dialog.addEventListener('close',()=>{dialog.remove();onClose();},{once:true});
  dialog.addEventListener('click',event=>{if(event.target===dialog)dialog.close();});
  dialog.querySelectorAll('[data-close]').forEach(el=>el.addEventListener('click',()=>dialog.close()));
  dialog.showModal();
  return dialog;
}

export function confirmSheet(title,description,cta='确认'){
  return new Promise(resolve=>{
    let confirmed=false;
    const dialog=sheet(`<h2>${esc(title)}</h2><p>${esc(description)}</p><button class="button danger" data-confirm>${esc(cta)}</button><button class="button soft" data-close>取消</button>`,{label:title,onClose:()=>resolve(confirmed)});
    dialog.querySelector('[data-confirm]').onclick=()=>{confirmed=true;dialog.close();};
  });
}
