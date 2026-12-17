const preamble=`#version 300 es
precision highp float;
uniform sampler2D velocity,dye,pressure,divergence,vorticity;
uniform vec2 grid, outputSize, keyLight, lightAxis, teaCenter;
uniform vec4 jets[8], inks[8];
uniform vec3 palette[6];
uniform float sceneCode,time,bow,roll,ring,bodyGain;
out vec4 frag;
const float pi=3.14159265;
float shaped(float a,float b,float x){return smoothstep(a,b,x);}
float sq(float a){return a*a;}
float bell(float a,float w){return exp(-sq(a/max(w,.00001)));}
float fog(vec2 p,vec2 center,vec2 w){vec2 d=(p-center)/w;return exp(-dot(d,d));}
vec2 rot(vec2 v){return vec2(-v.y,v.x);}
vec2 border(vec2 v,vec2 p){
  v.x*=shaped(.0,.075,p.x)*shaped(.0,.075,1.-p.x);
  v.y*=shaped(.0,.075,p.y)*shaped(.0,.075,1.-p.y);
  return v;
}
vec2 readV(vec2 p){return texture(velocity,p).xy;}
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float noise(vec2 p){
  vec2 i=floor(p), f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
}
vec2 guidance(vec2 p) {
  if(sceneCode<.5){
    float t=clamp((keyLight.x-p.x+.09)/.78,0.,1.);
    float y=keyLight.y-(.48-lightAxis.y*.3)*t+.078*sin(pi*t);
    float lane=bell(p.y-y,.25);
    vec2 tangent=normalize(vec2(-1.,-.47+.24*cos(pi*t)));
    vec2 eddy=rot(p-vec2(.31,.36))*fog(p,vec2(.31,.36),vec2(.29,.20));
    return tangent*(.039+.103*lane)+eddy*.31;
  }
  vec2 center=vec2(keyLight.x-.12,keyLight.y+.06);
  vec2 d=p-center;
  vec2 direction=normalize(lightAxis+vec2(.05,-.26));
  vec2 tea=p-teaCenter;
  vec2 eddy=rot(tea*vec2(1.,1.35))*fog(p,teaCenter,vec2(.23,.24));
  return direction*(.045+.075*bell(dot(d,rot(direction)),.20))+vec2(-d.x*.13,0.)+eddy*.55;
}
float luma(vec3 v){return dot(v,vec3(.2126,.7152,.0722));}
vec3 colorize(vec3 c){return c/max(.095,luma(c));}
vec3 srgb(vec3 x){return mix(x*12.92,1.055*pow(max(x,vec3(.00001)),vec3(1./2.4))-.055,step(vec3(.0031308),x));}
`;

export const fragments={
  advect:preamble+`
  void main() {
    vec2 p=gl_FragCoord.xy/grid, old=readV(p);
    vec2 guide=guidance(p);
    vec2 flow=readV(p-old/60.)*.963 + guide*.034;
    float pattern=noise(p*vec2(6.4,5.5)+time*.061);
    flow+=rot(guide)*(.019*(pattern-.46)+bow*.010*sin(time*1.38+8.*p.x));
    for(int i=0;i<8;i++) {
      vec2 offset=p-jets[i].xy;
      float r=max(.01,inks[i].w);
      float amplitude=length(jets[i].zw);
      float eddy=exp(-dot(offset,offset)/(r*r*1.85))*amplitude;
      flow+=jets[i].zw*exp(-dot(offset,offset)/(r*r));
      flow+=rot(offset)*eddy*(i%2==0?13.:-9.);
    }
    frag=vec4(border(clamp(flow,-.61,.61),p),0.,1.);
  }`,
  curl:preamble+`
  void main(){
    vec2 p=gl_FragCoord.xy/grid,d=1./grid;
    vec2 x=readV(p+vec2(d.x,0.))-readV(p-vec2(d.x,0.));
    vec2 y=readV(p+vec2(0.,d.y))-readV(p-vec2(0.,d.y));
    frag=vec4((x.y-y.x)*.5,0.,0.,1.);
  }`,
  divergence:preamble+`
  void main(){
    vec2 p=gl_FragCoord.xy/grid,d=1./grid;
    vec2 x=readV(p+vec2(d.x,0.))-readV(p-vec2(d.x,0.));
    vec2 y=readV(p+vec2(0.,d.y))-readV(p-vec2(0.,d.y));
    frag=vec4((x.x+y.y)*.5,0.,0.,1.);
  }`,
  pressure:preamble+`
  void main() {
    vec2 p=gl_FragCoord.xy/grid,d=1./grid;
    float sides=texture(pressure,p+vec2(d.x,0.)).r+texture(pressure,p-vec2(d.x,0.)).r+
      texture(pressure,p+vec2(0.,d.y)).r+texture(pressure,p-vec2(0.,d.y)).r;
    frag=vec4((sides-texture(divergence,p).r)*.25,0.,0.,1.);
  }`,
  project:preamble+`
  void main(){
    vec2 p=gl_FragCoord.xy/grid,d=1./grid;
    vec2 dx=vec2(d.x,0.), dy=vec2(0.,d.y);
    vec2 g=vec2(texture(pressure,p+dx).r-texture(pressure,p-dx).r,
                texture(pressure,p+dy).r-texture(pressure,p-dy).r);
    vec2 c=vec2(abs(texture(vorticity,p+dx).r)-abs(texture(vorticity,p-dx).r),
                abs(texture(vorticity,p+dy).r)-abs(texture(vorticity,p-dy).r));
    vec2 confined=rot(c/max(.00012,length(c)))*texture(vorticity,p).r;
    frag=vec4(border(readV(p)-.5*g+.20*confined,p),0.,1.);
  }`,
  pigment:preamble+`
  void main(){
    vec2 p=gl_FragCoord.xy/grid;
    vec2 v=mix(readV(p),guidance(p),.12);
    vec2 sampleAt=p-v/60.;
    vec4 ink=texture(dye,sampleAt)*vec4(.979,.979,.979,.967);
    vec2 n=normalize(rot(v)+vec2(.0002,.0001));
    for(int i=0;i<8;i++) {
      vec2 d=p-jets[i].xy;
      float r=max(.012,inks[i].w), speed=length(jets[i].zw);
      vec2 t=normalize(jets[i].zw+vec2(.00001,.00002));
      float a=dot(d,t), b=dot(d,rot(t));
      float center=bell(a,r*1.7)*bell(b,r*.70);
      float fibres=.73+.27*sin(b/(r+.001)*18.+5.*noise((p+jets[i].xy)*38.));
      ink.rgb+=inks[i].rgb*(speed*center*fibres*.94);
      ink.a+=speed*center;
    }
    ink.a+=abs(texture(vorticity,p).r)*.20*shaped(.007,.052,luma(ink.rgb));
    frag=clamp(ink,0.,1.2);
  }`,
  composite:preamble+`
  vec3 ribs(vec2 p,float t,float y,float width,float seed,vec3 tint,float gain) {
    float local=(p.y-y)/width;
    float spread=bell(local,1.);
    float detail=noise(vec2(t*9.+seed*.77,local*3.8-seed));
    float fold=.58+.27*sin(local*6.+sin(t*9.-time*.62+seed)*.9)
                   +.15*sin(local*9.5-t*6.+seed);
    float fibres=.52+.48*sin(local*61.+3.*sin(t*7.+seed)+detail*3.9);
    float bands=.82+.18*sin(local*19.3+2.*sin(t*11.-time*.58)+seed);
    float light=spread*(.11+.69*pow(max(0.,fold),2.35))*(.69+.31*detail);
    float threads=spread*(.017+.18*pow(fibres,4.3))*bands;
    return tint*(light+threads)*gain;
  }
  float edgeFade(float t) {return shaped(-.065,.15,t)*(1.-shaped(.82,1.19,t));}
  vec3 streetSilk(vec2 p){
    float t=(keyLight.x+.118-p.x)/.83;
    float wave=.015*sin(t*10.-time*.91)+.018*bow*sin(t*8.+time*1.38)
      +.013*roll*sin(t*12.-time*3.);
    float ref=keyLight.y-(.48-lightAxis.y*.3)*t+.083*sin(pi*t);
    float flutter=sin(pi*clamp(t,0.,1.));
    vec3 amber=mix(colorize(palette[4]),colorize(palette[5]),.16);
    vec3 slate=colorize(palette[2]), moss=colorize(palette[1]);
    vec3 c=vec3(0.);
    c+=ribs(p,t,ref+wave,.026+.027*flutter+.009*roll,1.8,
      mix(amber,moss,shaped(.38,.93,t)*.83),.27*edgeFade(t));
    c+=ribs(p,t,ref+.071*flutter+wave*.57,.039+.052*flutter,5.2,
      mix(amber,slate,shaped(.12,.89,t)),.116*edgeFade(t+.021));
    c+=ribs(p,t,ref-.112*flutter-.021+wave*1.63,.031+.040*flutter,9.1,
      mix(moss,slate,.59+.31*sin(t*3.2)),.124*edgeFade(t+.087));
    c+=ribs(p,t,ref-.18*flutter-.035+wave*2.1,.024+.072*flutter,3.6,
      mix(moss,slate,.64),.076*edgeFade(t+.021));
    c+=ribs(p,t,ref+.077+.173*flutter+wave*.6,.021+.065*flutter,2.2,
      slate,.060*edgeFade(t+.01));
    float lamp=fog(p,keyLight+vec2(.027,.012),vec2(.100,.076));
    c+=amber*lamp*(.062+.036*ring);
    c+=slate*fog(p,vec2(.50,.45),vec2(.53,.32))*(.008+.016*bow);
    return c;
  }
  vec3 deskSilk(vec2 p){
    float u=(p.x-.102)/.83;
    float bend=sin(pi*clamp(u,0.,1.));
    float s=lightAxis.y/max(.35,lightAxis.x);
    float y=keyLight.y+(s-.076)*(p.x-keyLight.x)
      -.087*sin(2.*pi*(u-.08))+.016*sin(11.*u+time*.70)
      +.018*bow*cos(12.*u+time*1.38)+.013*roll*sin(10.*u-time*2.6);
    float longFold=bell(u-.48,.53)*edgeFade(u+.045);
    vec3 paper=mix(colorize(palette[4]),colorize(palette[5]),.43);
    vec3 rust=colorize(palette[2]), wood=colorize(palette[1]), tea=colorize(palette[3]);
    vec3 c=ribs(p,u,y,.041+.049*bend+.017*roll,8.2,mix(paper,rust,.25),.228*longFold);
    c+=ribs(p,u,y+.096*bend+.029,.032+.034*bend+.012*roll,5.7,
      mix(paper,wood,.49),.181*longFold);
    c+=ribs(p,u,y-.081*bend-.017,.030+.055*bend,1.2,wood,.129*longFold);
    c+=ribs(p,u,y-.159*bend-.045,.038+.047*bend,9.4,mix(tea,rust,.29),.107*longFold);
    c+=ribs(p,u,y+.172*bend+.017,.028+.057*bend,2.,mix(wood,paper,.28),.079*longFold);
    vec2 cup=p-teaCenter;
    float ang=atan(cup.y*1.56,cup.x);
    float r=length(cup*vec2(1.,1.56));
    float ripple=bell(r-.104-.008*sin(time*1.51+2.*ang),.016)+.44*bell(r-.155,.010);
    c+=mix(tea,rust,.38)*ripple*(.44+.51*sin(ang-.7)*sin(ang-.7))*(.075+.058*ring);
    float steamH=(p.y-teaCenter.y)/.282;
    float curlX=teaCenter.x-.008+.045*sin(steamH*6.8-time*.71)+.015*sin(steamH*12.5+time*.47);
    float mist=bell(p.x-curlX,.032+.033*max(0.,steamH))*edgeFade(steamH+.03);
    mist*=.23+.77*bell(p.x-curlX+.014*cos(steamH*9.),.009+.030*max(0.,steamH));
    c+=paper*mist*(.035+.041*bow);
    c+=rust*fog(p,vec2(.48,.40),vec2(.43,.37))*(.007+.013*bow);
    return c;
  }
  void main(){
    vec2 p=gl_FragCoord.xy/outputSize;
    vec4 sampleDye=texture(dye,p);
    vec2 v=readV(p), n=normalize(rot(v)+vec2(.00004,.00007));
    vec2 px=n/grid;
    vec3 adv=.57*sampleDye.rgb+.215*(texture(dye,p+px).rgb+texture(dye,p-px).rgb);
    float shear=abs(texture(vorticity,p).r);
    float ridge=abs(luma(texture(dye,p+px).rgb-texture(dye,p-px).rgb));
    float fiber=shaped(.001,.013,ridge)*shaped(.001,.018,shear);
    float tiny=noise(p*vec2(372.,522.));
    adv*=.83+fiber*.24+tiny*.094;
    adv=adv/(vec3(1.)+adv*2.48);
    vec3 material=sceneCode<.5?streetSilk(p):deskSilk(p);
    float darkness=1.-shaped(.009,.17,luma(material+adv));
    vec3 floorColor=palette[0]*(sceneCode<.5?.17:.195);
    vec3 ambient=floorColor*(.34+.64*fog(p,vec2(.51,.47),vec2(.73,.60)));
    ambient+=floorColor*darkness*bow*.25;
    vec3 light=(material*(.83+.14*bow+.17*roll)+adv*(.40+.11*ring+.088*roll))*bodyGain;
    light*=.87+.13*fog(p,vec2(.53,.5),vec2(.68,.67));
    vec3 c=ambient+light/(1.+light*.91);
    float noiseFine=(hash(gl_FragCoord.xy)-.5)*.0057+(tiny-.5)*.0024;
    vec3 silk=clamp(srgb(c)+noiseFine,0.,.94);
    vec3 lifted=silk*(1.+.13*(1.-smoothstep(.64,.94,max(silk.r,max(silk.g,silk.b)))));
    frag=vec4(min(lifted,vec3(.94)),1.);
  }`,
};

export const particleVertex=`#version 300 es
precision highp float;
layout(location=0) in vec4 point;
layout(location=1) in vec2 extent;
uniform vec2 outputSize;
uniform float bodyGain;
out float strength;
out float hue;
void main(){
  strength=point.z*bodyGain;
  hue=point.w;
  gl_Position=vec4(point.xy*2.-1.,0.,1.);
  gl_PointSize=extent.x*outputSize.x/576.;
}
`;
export const particleFragment=`#version 300 es
precision highp float;
uniform vec3 palette[6];
in float strength;
in float hue;
out vec4 frag;
void main(){
  vec2 p=gl_PointCoord-.5;
  float d=dot(p,p);
  float l=exp(-d*15.)*(1.-smoothstep(.13,.25,d))*strength;
  int i=int(hue+.5);
  vec3 c=sqrt(palette[i])*.78+.09;
  frag=vec4(c,l);
}
`;
