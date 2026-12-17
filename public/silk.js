const vertex=`#version 300 es
void main(){
  vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
  gl_Position=vec4(p*2.-1.,0.,1.);
}`;
import {fragments,particleVertex,particleFragment} from './silk-shaders.js';

const W=540,H=720,SW=264,SH=352,DT=1/60;
const luma=c=>.2126*c[0]+.7152*c[1]+.0722*c[2];
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t);};
export function createSilk() {
const canvas=document.createElement('canvas');
canvas.width=W;canvas.height=H;

const gl=canvas.getContext('webgl2',{alpha:false,antialias:false,preserveDrawingBuffer:true,
  depth:false,stencil:false,powerPreference:'high-performance'});
if(!gl || !gl.getExtension('EXT_color_buffer_float')) throw Error('Half float WebGL2 rendering unavailable');
gl.disable(gl.DITHER);
const face=gl.createVertexArray();

function compile(vs,fs) {
  function shader(type,code) {
    const handle=gl.createShader(type);
    gl.shaderSource(handle,code);
    gl.compileShader(handle);
    if(!gl.getShaderParameter(handle,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(handle));
    return handle;
  }
  const vsid=shader(gl.VERTEX_SHADER,vs),fsid=shader(gl.FRAGMENT_SHADER,fs);
  const program=gl.createProgram();
  gl.attachShader(program,vsid);
  gl.attachShader(program,fsid);
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.deleteShader(vsid);gl.deleteShader(fsid);
  const locations={};
  for(let i=0;i<gl.getProgramParameter(program,gl.ACTIVE_UNIFORMS);i++){
    const name=gl.getActiveUniform(program,i).name.replace(/\[0\]$/,'');
    locations[name]=gl.getUniformLocation(program,name);
  }
  return {program,locations};
}
const passes=Object.fromEntries(Object.entries(fragments).map(([name,src])=>[name,compile(vertex,src)]));
const particleProgram=compile(particleVertex,particleFragment);
const particleVAO=gl.createVertexArray();
const particleBuffer=gl.createBuffer();
gl.bindVertexArray(particleVAO);
gl.bindBuffer(gl.ARRAY_BUFFER,particleBuffer);
gl.enableVertexAttribArray(0);
gl.vertexAttribPointer(0,4,gl.FLOAT,false,20,0);
gl.enableVertexAttribArray(1);
gl.vertexAttribPointer(1,1,gl.FLOAT,false,20,16);

function target() {
  const tex=gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D,tex);
  for(const setting of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D,setting,gl.LINEAR);
  for(const setting of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D,setting,gl.CLAMP_TO_EDGE);
  gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA16F,SW,SH);
  const fb=gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,tex,0);
  if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE) throw Error('Silk target incomplete');
  return {tex,fb};
}
function clear({fb}) {
  gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
  gl.clearColor(0,0,0,0);
  gl.clear(gl.COLOR_BUFFER_BIT);
}
function readback(){
  const pixels=new Uint8Array(W*H*4);
  gl.readPixels(0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
  return pixels;
}
const vel=[target(),target()],dye=[target(),target()],press=[target(),target()];
const div=target(),curl=target();
let current;

function uniform(loc,name,value) {
  const u=loc[name];
  if(u===undefined) return;
  if(typeof value==='number') return gl.uniform1f(u,value);
  if(name==='palette') return gl.uniform3fv(u,value);
  if(value.length===2) return gl.uniform2fv(u,value);
  gl.uniform4fv(u,value);
}
function pass(name,dest,textures,values={}) {
  const {program,locations}=passes[name];
  gl.useProgram(program);
  gl.bindFramebuffer(gl.FRAMEBUFFER,dest?.fb??null);
  gl.viewport(0,0,dest?SW:W,dest?SH:H);
  let unit=0;
  for(const [field,source] of Object.entries(textures)) {
    gl.activeTexture(gl.TEXTURE0+unit);
    gl.bindTexture(gl.TEXTURE_2D,source.tex);
    gl.uniform1i(locations[field],unit++);
  }
  for(const [field,value] of Object.entries(current.params)) uniform(locations,field,value);
  for(const [field,value] of Object.entries(values)) uniform(locations,field,value);
  gl.drawArrays(gl.TRIANGLES,0,3);
}
const impulses=new Float32Array(32),inks=new Float32Array(32);
function physical(jets,time){
  impulses.fill(0);inks.fill(0);
  for(const [i,j] of jets.slice(0,8).entries()){
    impulses.set([j.x,j.y,j.vx,j.vy],4*i);
    inks.set([...j.tint,j.radius],4*i);
  }
  const driving={jets:impulses,inks,time,bow:current.bow};
  gl.bindVertexArray(face);
  pass('advect',vel[1],{velocity:vel[0]},driving);
  pass('curl',curl,{velocity:vel[1]});
  pass('divergence',div,{velocity:vel[1]});
  clear(press[0]);
  for(let i=0;i<8;i++) {
    pass('pressure',press[1],{pressure:press[0],divergence:div});
    press.reverse();
  }
  pass('project',vel[0],{velocity:vel[1],pressure:press[0],vorticity:curl});
  pass('pigment',dye[1],{dye:dye[0],velocity:vel[0],vorticity:curl},driving);
  dye.reverse();
}
function seeded(n) {
  let state=n|0;
  return ()=>{
    state^=state<<13;state^=state>>>17;state^=state<<5;
    return (state>>>0)/4294967296;
  };
}
function flow(x,y) {
  const [lx,ly]=current.params.keyLight;
  if(current.code===0){
    const t=clamp((lx-x+.09)/.78,0,1),arc=ly-.425*t+.078*Math.sin(Math.PI*t);
    const lane=Math.exp(-Math.pow((y-arc)/.25,2));
    return [-.050-.10*lane,-(.037-.020*Math.cos(Math.PI*t))];
  }
  const [tx,ty]=current.params.teaCenter;
  const radius=Math.hypot((x-tx)/.23,(y-ty)/.24),eddy=Math.exp(-radius*radius);
  return [.082-.21*(y-ty)*eddy,-.036+.31*(x-tx)*eddy];
}
function inkFor(i){
  const c=current.color[i];
  const exposure=clamp(.72/Math.max(.041,luma(c)),1.1,7.4);
  return c.map(v=>Math.min(1.36,v*exposure));
}
function jet(x,y,vx,vy,radius,ink){
  return {x,y,vx,vy,radius,tint:inkFor(ink)};
}
function baseJets(t){
  const [x,y]=current.params.keyLight;
  if(current.code===0){
    return [
      jet(x+.035,y+.005,-.042,-.013,.066,4),
      jet(x-.18,y-.036,-.031,-.016,.072,2),
      jet(.337,.376,-.019,-.008,.062,1),
    ];
  }
  return [
    jet(x+.083,y+.045,.031,-.019,.075,5),
    jet(x-.29,y+.018,.039,-.012,.069,2),
    jet(current.params.teaCenter[0]+.019,current.params.teaCenter[1]-.020,
      -.016-.008*Math.sin(t*.83),.028,.048,3),
  ];
}
function particle(time,index,p){
  const event=.41+.59*current.roll;
  const r=current.random;
  if(!p||p.age>p.life||p.x<-.03||p.x>1.03||p.y<-.03||p.y>1.03){
    const q=r(), a=r(), b=r();
    const [lx,ly]=current.params.keyLight;
    const x=current.code===0?lx+.11-q*.84:.13+q*.75;
    const y=current.code===0?ly-.44*q+.09*Math.sin(Math.PI*q):
      ly-.31*(x-lx)-.09*Math.sin(Math.PI*2*(q-.08));
    const age=p?0:r()*2.8;
    return {x,y:y+(b-.49)*(.12+.18*Math.sin(Math.PI*q)),age,life:2.7+r()*3.5,
      size:.8+r()**2*2.25,hue:current.code===0?(a>.60?4:q>.48?1:2):(a>.51?5:a>.22?2:3),
      weight:(.054+r()*.25)*event,seed:r()*9+index*.126};
  }
  const [vx,vy]=flow(p.x,p.y);
  p.x+=(vx+.017*Math.cos(p.y*13.+p.seed+time*.83))*DT;
  p.y+=(vy+.022*Math.sin(p.x*11.+p.seed-time*.91))*DT;
  p.age+=DT;
  return p;
}
function advanceParticles(t){
  for(let i=0;i<current.particles.length;i++) current.particles[i]=particle(t,i,current.particles[i]);
}
function eventJets(t){
  const active=[];
  let cello=0,roll=0,ring=0;
  for(let i=0;i<current.cursor;i++){
    const note=current.notes[i];
    const age=t-note.time;
    if(note.kind==='cello'){
      const envelope=age<1.2?smooth(0,1.2,age):Math.exp(-2.4*Math.max(0,age-note.duration));
      cello+=note.velocity*envelope*(.90+.10*Math.sin(age*2*Math.PI*.22));
      continue;
    }
    const isRoll=note.kind==='roll';
    if(isRoll) roll+=note.velocity*shapedImpulse(age,.026,.70)*.60;
    else ring+=note.velocity*shapedImpulse(age,.039,.49)*.64;
    if(age>.56) continue;
    const id=(note.group+(isRoll?note.voice:0))%5;
    const [lx,ly]=current.params.keyLight;
    const send=note.velocity*shapedImpulse(age,.036,isRoll?.43:.23);
    if(send<.001) continue;
    const x=note.point?.x??lx+.045-id*.119;
    const y=note.point?1-note.point.y:ly-.047*id+.03*Math.sin(id);
    const [vx,vy]=flow(x,y);
    const radius=isRoll?.049+note.voice*.006:.040;
    const dir=note.group%2===0?1:-1;
    const ink=current.code===0?(id<2?4:id===4?1:2):(isRoll?5:id%2===0?2:3);
    const emission=jet(x,y,vx*send*(isRoll?.75:1.27),vy*send+dir*.053*send,radius,ink);
    if(note.point?.rgb) emission.tint=blend(emission.tint,note.point.rgb,.55);
    active.push(emission);
  }
  current.bow=clamp(cello,0,1.15);
  current.roll=clamp(roll,0,1);
  current.ring=clamp(ring,0,1);
  return active.sort((a,b)=>Math.hypot(b.vx,b.vy)-Math.hypot(a.vx,a.vy));
}
function shapedImpulse(age,attack,release) {
  return smooth(0,attack,age)*Math.exp(-Math.max(age-attack,0)*3.6/release);
}

function blend(a,b,t){return a.map((v,i)=>v*(1-t)+b[i]*t);}

function prepare(input) {
  [...vel,...dye,...press,div,curl].forEach(clear);
  const {field,notes,strokes,duration,seed}=input;
  const color=field.palette;
  const code=field.spread>.25?1:0;
  const params={grid:[SW,SH],outputSize:[W,H],palette:color.flat(),sceneCode:code,
    keyLight:field.center,lightAxis:field.axis,teaCenter:field.secondary};
  current={input,code,color,params,notes,duration,tick:0,cursor:0,bow:0,roll:0,ring:0,
    particles:new Array(620),particleData:new Float32Array(620*5),random:seeded(seed||773537)};
  const gesture=strokes.flatMap(stroke=>stroke.points.map((point,i)=>({...point,previous:stroke.points[Math.max(0,i-1)]})));
  for(let i=0;i<78;i++){
    const time=(i-78)*DT;
    const jets=baseJets(time);
    const p=gesture[Math.floor(i/78*gesture.length)];
    if(p){
      const vx=(p.x-p.previous.x)*7.8,vy=(p.previous.y-p.y)*7.8;
      const emission=jet(p.x,1-p.y,vx,vy,.040+clamp(p.speed*.009,0,.013),code===0?4:2);
      if(p.rgb) emission.tint=blend(emission.tint,p.rgb,.56);
      jets.push(emission);
    }
    physical(jets,time);
    advanceParticles(time);
  }
}
function advance(to) {
  while(current.tick<to){
    const end=(current.tick+1)*DT;
    while(current.cursor<current.notes.length&&current.notes[current.cursor].time<end){
      current.cursor++;
    }
    const notes=eventJets(end);
    physical([...notes.slice(0,5),...baseJets(end)],end);
    advanceParticles(end);
    current.tick++;
  }
}
function composite() {
  const time=current.tick*DT;
  const bodyGain=1-.49*smooth(current.duration-2,current.duration,time);
  gl.bindVertexArray(face);
  pass('composite',null,{velocity:vel[0],dye:dye[0],vorticity:curl},{
    time,bow:current.bow,roll:current.roll,ring:current.ring,bodyGain,
  });
  gl.bindVertexArray(particleVAO);
  for(const [i,p] of current.particles.entries()){
    const alpha=p.weight*smooth(0,.38,p.age)*(1-smooth(p.life*.62,p.life,p.age))*(.68+.32*Math.sin(time*2.1+p.seed)**2);
    current.particleData.set([p.x,p.y,alpha,p.hue,p.size],i*5);
  }
  gl.bindBuffer(gl.ARRAY_BUFFER,particleBuffer);
  gl.bufferData(gl.ARRAY_BUFFER,current.particleData,gl.DYNAMIC_DRAW);
  gl.useProgram(particleProgram.program);
  for(const [key,value] of Object.entries({outputSize:[W,H],palette:current.params.palette,bodyGain}))
    uniform(particleProgram.locations,key,value);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);
  gl.drawArrays(gl.POINTS,0,current.particles.length);
  gl.disable(gl.BLEND);
}
function render(time,budget=Infinity){
  const step=Math.max(0,Math.floor(time/DT+1e-5));
  if(current.tick>step) prepare(current.input);
  advance(Math.min(step,current.tick+budget));
  composite();
  return current.tick===step;
}
function metrics(){
  const pixels=readback();
  let sum=0,hi=0,clip=0,hash=2166136261;
  for(let i=0;i<pixels.length;i+=4){
    sum+=(.2126*pixels[i]+.7152*pixels[i+1]+.0722*pixels[i+2]);
    hi=Math.max(hi,pixels[i],pixels[i+1],pixels[i+2]);
    if(Math.min(pixels[i],pixels[i+1],pixels[i+2])>=242)clip++;
    for(let j=0;j<3;j++) hash=Math.imul(hash^pixels[i+j],16777619);
  }
  return {yMean:sum/(W*H),hi,clip,hash:(hash>>>0).toString(16),step:current.tick,grid:[SW,SH]};
}
function dispose(){gl.getExtension('WEBGL_lose_context')?.loseContext();}
return {canvas,prepare,render,metrics,dispose};
}
