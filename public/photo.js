export const clamp=(x,min=0,max=1)=>Math.max(min,Math.min(max,x));
export const jpeg=(canvas,quality=.9)=>new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('Image encoding failed')),'image/jpeg',quality));

export async function imageAt(url){
  const image=new Image();
  image.src=url;
  await image.decode();
  return image;
}

export async function normalize(file,maxEdge=2000,maxBytes=2200000){
  const url=URL.createObjectURL(file);
  let source;
  try {
    if(typeof createImageBitmap==='function'){
      try{source=await createImageBitmap(file,{imageOrientation:'from-image'});}catch{}
    }
    source??=await imageAt(url);
    let scale=Math.min(1,maxEdge/Math.max(source.width,source.height));
    const canvas=document.createElement('canvas');
    for(let i=0;i<9;i++){
      canvas.width=Math.max(1,Math.round(source.width*scale));
      canvas.height=Math.max(1,Math.round(source.height*scale));
      const ctx=canvas.getContext('2d',{alpha:false});
      ctx.fillStyle='#000';
      ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(source,0,0,canvas.width,canvas.height);
      const blob=await jpeg(canvas,.89);
      if(blob.size<=maxBytes)return {blob,width:canvas.width,height:canvas.height};
      scale*=.83;
    }
    throw new Error('Image too large');
  } finally {
    source?.close?.();
    URL.revokeObjectURL(url);
  }
}

export function photoSampler(image){
  const canvas=document.createElement('canvas');
  const w=96,h=128;
  canvas.width=w;canvas.height=h;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(image,0,0,w,h);
  const pixels=ctx.getImageData(0,0,w,h).data;
  const linear=v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4;
  const read=i=>[pixels[i*4]/255,pixels[i*4+1]/255,pixels[i*4+2]/255];
  const luma=([r,g,b])=>.2126*r+.7152*g+.0722*b;
  const cloud=Array.from({length:w*h},(_,i)=>({i,rgb:read(i)}));
  for(const p of cloud)p.y=luma(p.rgb);
  const ranked=[...cloud].sort((a,b)=>a.y-b.y);
  const q=p=>ranked[Math.floor(p*(ranked.length-1))];
  const threshold=q(.81).y;
  let weight=0, sx=0, sy=0;
  for(const p of cloud){
    const key=Math.max(0,p.y-threshold)**2;
    sx+=key*((p.i%w)/(w-1));sy+=key*(1-Math.floor(p.i/w)/(h-1));weight+=key;
  }
  const center=weight?[clamp(sx/weight,.15,.85),clamp(sy/weight,.22,.83)]:[.6,.58];
  let xx=0,xy=0,yy=0;
  for(const p of cloud){
    const key=Math.max(0,p.y-threshold)**2;
    const dx=(p.i%w)/(w-1)-center[0],dy=1-Math.floor(p.i/w)/(h-1)-center[1];
    xx+=key*dx*dx;xy+=key*dx*dy;yy+=key*dy*dy;
  }
  const angle=.5*Math.atan2(2*xy,xx-yy);
  const palette=[.09,.31,.49,.66,.82,.95].map(f=>{
    const centerIndex=Math.floor(f*(ranked.length-1));
    const band=ranked.slice(Math.max(0,centerIndex-155),centerIndex+156);
    const mean=[0,1,2].map(k=>band.reduce((sum,p)=>sum+p.rgb[k],0)/band.length);
    return mean.map(linear);
  });
  return {
    field:{center,axis:[Math.cos(angle),Math.sin(angle)],palette,
      secondary:[clamp(center[0]+.21,.18,.87),clamp(center[1]-.11,.18,.78)],spread:Math.sqrt((xx+yy)/(weight||1))},
    at(x,y){
      const index=Math.round(clamp(y)*(h-1))*w+Math.round(clamp(x)*(w-1));
      const rgb=read(index);
      return {rgb,lum:luma(rgb),edge:Math.abs(luma(read(Math.min(w*h-1,index+1)))-luma(rgb))};
    },
  };
}

