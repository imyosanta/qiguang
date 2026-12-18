import {NEUTRAL_MOOD} from './icons.js';
export function selectStyle(styles,rgba,width,height,mood,used=[],previous='',preferred='') {
  const values = [];
  for(let i=0;i<rgba.length;i+=4) values.push((.2126*rgba[i]+.7152*rgba[i+1]+.0722*rgba[i+2])/255);
  const ranked=[...values].sort((a,b)=>a-b);
  const q=p=>ranked[Math.floor(p*(ranked.length-1))];
  const threshold=q(.85);
  let jump=0, light=0, count=0;
  for(let y=1;y<height-1;y++) for(let x=1;x<width-1;x++){
    const i=y*width+x;
    jump+=Math.hypot(values[i+1]-values[i-1],values[i+width]-values[i-width]);
    if(values[i]>threshold){light+=x/(width-1);count++;}
  }
  const traits=[1-Math.min(1,jump/((width-2)*(height-2))*10),Math.min(1,(q(.92)-q(.08))*1.5),count?light/count:.5];
  const unused=styles.filter(style=>!used.includes(style.id));
  const pool=(unused.length?unused:styles).filter(style=>style.id!==previous);
  if(pool.some(style=>style.id===preferred))return pool.find(s=>s.id===preferred);
  const score=style=>style.light.reduce((sum,v,i)=>sum+(v-traits[i])**2,0)/3+(mood===NEUTRAL_MOOD||style.emotions.includes(mood)?0:.09);
  return [...pool].sort((a,b)=>score(a)-score(b))[0] ?? styles.find(style=>style.id!==previous);
}

export const palette = [
  ['watercolor', '水彩记忆空间', [.85,.43,.58], ['fangkong','diluo' ]],
  ['impasto', '静光厚涂', [.33,.66,.68], ['pingjing','pibei' ]],
  ['risograph', '双色叠印', [.16,.93,.56], ['pingjing','jinbeng' ]],
  ['pastel', '柔雾色粉', [.78,.35,.71], ['pibei','pingjing' ]],
  ['editorial', '几何叙事', [.31,.63,.46], ['unknown','jinbeng' ]],
  ['cinema', '电影光雾', [.74,.55,.39], ['diluo','pibei' ]],
  ['mineral', '岩彩微光', [.57,.52,.68], ['fangkong','unknown' ]],
  ['woodcut', '极简木刻', [.20,.96,.30], ['jinbeng','diluo' ]],
].map(([id,name,light,emotions])=>({id,name,light,emotions}));
