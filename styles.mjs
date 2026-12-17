import {NEUTRAL_MOOD} from './public/icons.js';

export const moods = ['fangkong', 'pingjing', 'diluo', 'jinbeng', 'pibei', 'unknown', NEUTRAL_MOOD];

export const styles = [
  ['watercolor', '水彩记忆空间', [.85,.43,.58], ['fangkong','diluo'], 'GRIS-inspired translucent watercolor memory space. Make foreground, middle distance and far distance distinct as overlapping paper-like planes, with suspended pigment, granulated edges and luminous paper reserves. Alternate crystalline geometry and distilled washes.'],
  ['impasto', '静光厚涂', [.33,.66,.68], ['pingjing','pibei'], 'Opaque urban oil impasto with Hopper-like stillness and Hockney-like legible adjacent hues. Form broad clean light/shadow shapes first, then show palpable palette knife ridges over natural linen.'],
  ['risograph', '双色叠印', [.16,.93,.56], ['pingjing','jinbeng'], 'Risograph spot ink on matte bone paper, two dominant ink hues and a selective third accent, obvious halftone and subtle registration offset. Shape silhouettes and expose paper rather than adding line detail.'],
  ['pastel', '柔雾色粉', [.78,.35,.71], ['pibei','pingjing'], 'Fine dry pastel on warm toothy paper, powdery side strokes, lightly blended cool beyond warm near light, atmospheric separations with selective intact foreground contours.'],
  ['editorial', '几何叙事', [.31,.63,.46], ['unknown','jinbeng'], 'Contemporary geometric flat editorial art, disciplined curved and straight forms, large opaque colors and precise silhouettes, varied scale, no vector outlines around every object.'],
  ['cinema', '电影光雾', [.74,.55,.39], ['diluo','pibei'], 'Poetic cinematic soft focus, softly diffused existing light with silver or warm halation, tactile fine film grain, a sharp moment within spacious atmospheric depth and gentle bokeh.'],
  ['mineral', '岩彩微光', [.57,.52,.68], ['fangkong','unknown'], 'Mineral pigment painting on textured paper, matte opaque stone-color layers and selective fine mineral luminosity, shallow pigment relief and muted deep grounds.'],
  ['woodcut', '极简木刻', [.20,.96,.30], ['jinbeng','diluo'], 'Modern minimal relief woodcut, two folded printing values with reserved paper, restrained parallel incision following forms and broad dark flat silhouettes. Keep detail to a few carved light tracks.'],
].map(([id,name,light,emotions,recipe])=>({id,name,light,emotions,recipe}));

export const styleById = new Map(styles.map(style=>[style.id,style]));

export function chooseStyle(rgba,width,height,mood,used=[],previous='',preferred='') {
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
  if(pool.some(style=>style.id===preferred))return styleById.get(preferred);
  const score=style=>style.light.reduce((sum,v,i)=>sum+(v-traits[i])**2,0)/3+(mood===NEUTRAL_MOOD||style.emotions.includes(mood)?0:.09);
  return [...pool].sort((a,b)=>score(a)-score(b))[0] ?? styles.find(style=>style.id!==previous);
}

export function promptFor(style,mood) {
  const feeling=['airy and quiet','unhurried and calm','subdued and gentle','taut but composed','soft and low-energy','open and reflective','gentle and neutral'][moods.indexOf(mood)];
  return `Transform the supplied photograph into finished artwork. ${style.recipe}
Mood: ${feeling}. Keep the source aspect ratio, composition, camera perspective and depth ordering. Identify the most important visible subject and preserve its pose, outline, complete salient parts, position and relative size. Keep the arrangement of secondary anchors and the source's light direction. Protect distinctive contours and clear near / middle / far planes. Suppress incidental lettering, signage, retail shelving, external air-conditioning units, security grilles and wires if present. Replace those details with coherent surface tones without moving the subject or adding objects. No legible text, signatures, marks resembling writing, or borders. Produce only the full-bleed artwork.`;
}
