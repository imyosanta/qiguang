import * as THREE from './three.module.js';

const W=864,H=1152,GW=433,GH=577,M=24;
const fov=37, focus=3.12;
const halfY=Math.tan(THREE.MathUtils.degToRad(fov)*.5);
const halfX=halfY*W/H;
export function createDepth() {
const renderer=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true,alpha:false,powerPreference:'high-performance'});
renderer.setSize(W,H,false);
renderer.outputColorSpace=THREE.SRGBColorSpace;
renderer.setClearColor(0xe613a1);

const camera=new THREE.PerspectiveCamera(fov,W/H,.03,11);
const focalPoint=new THREE.Vector3(0,0,-focus);
camera.zoom=1.075;
camera.updateProjectionMatrix();
const world=new THREE.Scene();
const gl=renderer.getContext();
const debug=gl.getExtension('WEBGL_debug_renderer_info');
let config;
const breath = {value: 0};

function point(u,v,d) {
  const z=focus/(1+.71*(d-.50));
  return new THREE.Vector3((2*u-1)*halfX*z,(1-2*v)*halfY*z,-z);
}
function mesh(depth,texture,reverse=false) {
  const sw=GW+2*M,sh=GH+2*M,n=sw*sh;
  const position=new Float32Array(n*3),uv=new Float32Array(n*2),localDepth=new Float32Array(n);
  const interior=new Float32Array(n).fill(1);
  const indices=[];
  for(let y=0;y<sh;y++) for(let x=0;x<sw;x++){
    const cx=Math.min(GW-1,Math.max(0,x-M)),cy=Math.min(GH-1,Math.max(0,y-M));
    const u=(x-M)/(GW-1),v=(y-M)/(GH-1),idx=y*sw+x;
    const d=depth[cy*GW+cx]-(reverse?.003:0);
    const vertex=point(u,v,d);
    position.set([vertex.x,vertex.y,vertex.z],idx*3);
    uv.set([u,1-v],idx*2);
    localDepth[idx]=d;
  }
  let cut=0, maxKept=0;
  function triangle(a,b,c) {
    const da=localDepth[a],db=localDepth[b],dc=localDepth[c];
    const jump=Math.max(da,db,dc)-Math.min(da,db,dc);
    if (!reverse && jump>.035) {
      interior[a]=interior[b]=interior[c]=0;
      cut++;
      return;
    }
    maxKept=Math.max(jump,maxKept);
    indices.push(a,b,c);
  }
  for(let y=0;y<sh-1;y++) for(let x=0;x<sw-1;x++){
    const a=y*sw+x,b=a+1,c=a+sw,d=c+1;
    if(Math.abs(localDepth[a]-localDepth[d])<Math.abs(localDepth[c]-localDepth[b])){
      triangle(a,c,d);triangle(a,d,b);
    } else {
      triangle(a,c,b);triangle(c,d,b);
    }
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.BufferAttribute(position,3));
  geometry.setAttribute('uv',new THREE.BufferAttribute(uv,2));
  geometry.setAttribute('interior',new THREE.BufferAttribute(interior,1));
  geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(indices),1));
  const material=new THREE.ShaderMaterial({
    transparent:!reverse,
    uniforms:{breath,photo:{value:texture},strength:{value:reverse?.030:.019},pixel:{value:new THREE.Vector2(1/W,1/H)}},
    vertexShader:`
      attribute float interior;
      varying vec2 vUV;
      varying float vDepth;
      varying float vInterior;
      void main() {
        vUV=uv;
        vec4 view=modelViewMatrix*vec4(position,1.0);
        vDepth=-position.z;
        vInterior=interior;
        gl_Position=projectionMatrix*view;
      }`,
    fragmentShader:`
      uniform sampler2D photo;
      uniform vec2 pixel;
      uniform float strength;
      uniform float breath;
      varying vec2 vUV;
      varying float vDepth;
      varying float vInterior;
      void main() {
        float air=smoothstep(3.12,4.45,vDepth);
        vec3 core=texture2D(photo,vUV).rgb;
        vec2 b=pixel*1.25;
        vec3 soft=(texture2D(photo,vUV+b).rgb+texture2D(photo,vUV-b).rgb
                    +texture2D(photo,vUV+vec2(b.x,-b.y)).rgb+texture2D(photo,vUV+vec2(-b.x,b.y)).rgb)*0.25;
        vec3 color=mix(core,soft,air*.25);
        color=mix(color,vec3(.26,.29,.30),air*strength);
        // Lift existing light in the distance without tinting the artwork.
        color += breath * (.10 + .12 * air) * color * (1.0 - color);
        float opacity=mix(.50,1.,smoothstep(0.,.85,vInterior));
        gl_FragColor=vec4(color,opacity);
        #include <colorspace_fragment>
      }`,
  });
  return {object:new THREE.Mesh(geometry,material),stats:{vertices:n,triangles:indices.length/3,cut,maxKept}};
}
function positionCamera(x,y,scale) {
  const yaw=x*scale, pitch=y*scale*.69;
  camera.position.set(focus*Math.sin(yaw)*Math.cos(pitch),focus*Math.sin(pitch),
    focus*Math.cos(yaw)*Math.cos(pitch)-focus);
  camera.lookAt(focalPoint);
  camera.updateMatrixWorld();
}
function pixels(p) {
  const screen=p.clone().project(camera);
  return [(screen.x+1)*W*.5,(1-screen.y)*H*.5];
}
function travel(near,far,angle) {
  const sample=(x,y)=>{
    positionCamera(x,y,angle);
    const a=pixels(near),b=pixels(far);
    return [a[0]-b[0],a[1]-b[1]];
  };
  const left=sample(-1,.76),right=sample(1,.76);
  return [right[0]-left[0],right[1]-left[1]];
}

async function textureAt(url) {
  const t=await new THREE.TextureLoader().loadAsync(url);
  t.colorSpace=THREE.SRGBColorSpace;
  t.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
  return t;
}
async function prepare({source, background, packed}) {
  const urls=[URL.createObjectURL(source),URL.createObjectURL(background)];
  let textures;
  try {
    textures=await Promise.all(urls.map(textureAt));
  } finally {
    urls.forEach(url=>URL.revokeObjectURL(url));
  }
  if(disposed){textures.forEach(t=>t.dispose());return;}
  const depths=new Float32Array(packed), d=depths.subarray(0,GW*GH);
  const main=mesh(d,textures[0]),rear=mesh(depths.subarray(GW*GH),textures[1],true);
  world.add(rear.object,main.object);

  // Calibrate on near/far points selected from the actual continuous field.
  const candidates=[];
  for(let iy=2;iy<=8;iy++) for(let ix=2;ix<=8;ix++){
    const u=ix/10,v=iy/10;
    const value=d[Math.round(v*(GH-1))*GW+Math.round(u*(GW-1))];
    candidates.push({u,v,value});
  }
  candidates.sort((a,b)=>a.value-b.value);
  const f=candidates[4], n=candidates[candidates.length-5];
  const far=point(f.u,f.v,f.value), near=point(n.u,n.v,n.value);
  let low=0,high=.041;
  for(let i=0;i<18;i++){
    const mid=(low+high)*.5;
    if(Math.abs(travel(near,far,mid)[0])<63) low=mid;
    else high=mid;
  }
  const angle=(low+high)*.5*.91;
  const relative=travel(near,far,angle);
  config={angle};
  render(0,0);
  return {angle,zoom:camera.zoom,verticalFov:camera.fov,anchors:[n,f],relative,main:main.stats,rear:rear.stats,
    renderer:debug?gl.getParameter(debug.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER)};
}
function render(x,y,light=0) {
  if(!config||disposed)return;
  breath.value=light;
  camera.zoom=1.075+.019*light;
  camera.updateProjectionMatrix();
  positionCamera(x,y,config.angle);
  renderer.render(world,camera);
}
function inspect(light=0) {
  const poses=[[-1,0],[1,0],[-1,.76],[1,.76],[1,-.76],[-1,-.76],[0,0]];
  const frames=poses.map(([x,y])=>{
    render(x,y,light);
    const pixels=new Uint8Array(4*W*H);
    gl.readPixels(0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    let uncovered=0,blackEdge=0;
    for(let i=0;i<pixels.length;i+=4) {
      const p=i/4;
      if((p<W || p>=W*(H-1) || p%W===0 || p%W===W-1) &&
          pixels[i]+pixels[i+1]+pixels[i+2]===0) blackEdge++;
      if(pixels[i]===230&&pixels[i+1]===19&&pixels[i+2]===161) uncovered++;
    }
    return {x,y,uncovered,blackEdge,png:renderer.domElement.toDataURL('image/png')};
  });
  return frames;
}
let disposed=false;
function dispose() {
  disposed=true;
  for(const child of [...world.children]){
    child.material.uniforms.photo.value.dispose();
    child.material.dispose();
    child.geometry.dispose();
    world.remove(child);
  }
  renderer.dispose();
  renderer.forceContextLoss();
}
return {canvas:renderer.domElement,prepare,render,inspect,dispose};
}
