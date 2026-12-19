import { musicWords, artWords, streetWords } from './captions.js';
import { valid } from './caption-check.js';
import { selectStyle, palette } from './style-choice.js';
import { mergeCaption, list, put, remove, clear, newId, storedBytes, commit } from './store.js';
import { icon as i, emblem, esc, fmtTime as time, sheet, confirmSheet, toast, dismissSheet } from './ui.js';
import { getEmotion, EMOTIONS } from './icons.js';
import { normalize, imageAt, photoSampler } from './photo.js';
import { audioEngine } from './audio.js';
import { mountMusic } from './music.js';
import { createDepth } from './depth.js';
import { unpack } from './art.js';
const $ = (s) => document.querySelector(s),
  app = $('#app'),
  date = (t) => new Date(t).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' }).replace(/(月|日)/g,'$1 '),
  hm = (t) => new Date(t).toTimeString().slice(0, 5);
let records = await list('memories'),
  pref = await list('preferences'),
  settings = { id: 'config', sound: true, ai: true, ...pref.find((x) => x.id === 'config') },
  draft = pref.find((x) => x.id === 'draft')?.value;
let m,
  entry,
  cleanup,
  urls = new Map(),
  actions = {},
  back,
  version = 0,
  player,
  depth,
  reviewing,
  tab,
  filter = '',
  saving = false;
const reduced = () => settings.reduce || matchMedia('(prefers-reduced-motion: reduce)').matches;
const streetWindTrack = 'street-wind-30s';
const streetWindAudio = `/${streetWindTrack}.mp3`;
function url(blob) {
  if (!urls.has(blob)) urls.set(blob, URL.createObjectURL(blob));
  return urls.get(blob);
}
function page(name, prev) {
  if (displayedWork) cancelCaption(displayedWork);
  displayedWork = null;
  cleanup?.();
  player = depth = cleanup = null;
  dismissSheet();
  toast('');
  $('#announcement').textContent = '';
  actions = {};
  back = prev;
  version++;
  urls.forEach((x) => URL.revokeObjectURL(x));
  urls.clear();
  app.className = name;
  document.body.className = (reduced() ? 'still ' : '') + (settings.night ? 'night' : '');
  scrollTo(0, 0);
}
const accessible = {
  change:'更换作品配文',
  more: '作品操作',
  plus: '捕捉此刻',
  filter: '筛选',
  preview: '试听街角的风',
  back: '返回',
};
const b = (label, key, cls = '') =>
  `<button class="${cls}" data-do="${key}" ${accessible[key] ? 'aria-label="' + accessible[key] + '"' : ''}>${label}</button>`;
let dockPress;
document.addEventListener(
  'pointerdown',
  (e) => {
    const button = e.target.closest('nav button');
    dockPress = button ? { button, y: e.clientY } : null;
  },
  true,
);
document.addEventListener('click', async (e) => {
  const target = e.target.closest('[data-do]');
  // Mobile browsers may retarget near misses to the nearest link. Keep the gap inert.
  if (target?.closest('nav') && e.detail > 0) {
    const rect = target.getBoundingClientRect();
    const y = dockPress?.button === target ? dockPress.y : e.clientY;
    dockPress = null;
    if (y < rect.top || y >= rect.bottom) return;
  }
  const key = target?.dataset.do;
  if (!key || saving) return;
  try {
    await actions[key]?.();
  } catch (err) {
    toast('暂时没有完成，请重试');
  }
});
function top(title, right = '') {
  actions.back = back;
  return `<header>${b(i('back') + '<span class="sr">返回</span>', 'back')}<strong>${title}</strong>${right || '<span></span>'}</header>`;
}
function modal(title, items) {
  const dialog = sheet(
    `<h3>${title}</h3>${Object.keys(items)
      .map((k, n) => b(k, 'opt' + n, 'option'))
      .join('')}<button data-close>取消</button>`,
    { label: title },
  );
  Object.values(items).forEach(
    (fn, n) =>
      (actions['opt' + n] = () => {
        dialog.close();
        return fn();
      }),
  );
}
const photo = (src, cls = '') => `<img draggable="false" class="${cls}" src="${src}" alt="">`;
function nav(key) {
  Object.assign(actions, { home, line, settings: config });
  return `<nav>${[
    ['home', 'sun', '此刻'],
    ['line', 'calendar', '时间线'],
    ['settings', 'tune', '设置'],
  ]
    .map(([k, a, t]) => b(i(a) + t, k, key === k ? 'active' : ''))
    .join('')}</nav>`;
}
function unlockAudio(){
 // Prime Web Audio while browser user activation is still in scope. HTML media can still reject play().
 try {audioEngine.ensureContext('neutral')} catch {}
}
function entrances(parent) {
  actions.capture = () => {
    entry = parent;
    m = { id: newId(), text: '' };
    capture();
  };
  return b(i('camera') + ' 捕捉此刻', 'capture', 'primary');
}
let song;
async function builtin() {
  const rev = version;
  song ??= (async () => {
    const [cover, img, scoreFile] = await Promise.all([
      fetch('/demo-watercolor.jpg'),
      imageAt('/street.jpg'),
      fetch(`/${streetWindTrack}.json`),
    ]);
    if (!cover.ok || !scoreFile.ok) throw new Error('Built-in track assets unavailable');
    const [blob, score] = await Promise.all([cover.blob(), scoreFile.json()]);
    const source = { blob, width: 900, height: 1200 };
    const sample = photoSampler(img);
    const strokes = [0, 1, 2].map((j) => ({
      points: Array.from({ length: 48 }, (_, n) => {
        const x = 0.1 + n / 60,
          y = 0.29 + j * 0.2 + 0.1 * Math.sin(5 * x + j);
        return { x, y, speed: 0.5, ...sample.at(x, y) };
      }),
    }));
    return {
      photo: source,
      built: true,
      text: '',
      music: {
        builtinTrack: streetWindTrack,
        source,
        strokes,
        score,
        field: sample.field,
        arrangement: { melody: true, harmony: true, ambient: true, tempo: 1, softness: 65 },
        duration: score.durationSec,
      },
    };
  })().catch((error) => {
    song = null;
    throw error;
  });
  const data = await song;
  if (rev === version) return { ...data, id: newId() };
}
// Separate the dock from the scrollport. Its intrinsic height includes scaled labels.
function fitLanding() {
  const content = document.createElement('div');
  content.className = 'landing';
  const dock = app.querySelector('nav');
  while (app.firstChild !== dock) content.append(app.firstChild);
  const art = content.querySelector('.record, .empty');
  const frame = document.createElement('div');
  frame.className = 'decoration';
  art.replaceWith(frame);
  frame.append(art);
  app.prepend(content);
}
function home() {
  page('home');
  app.innerHTML = `<header><strong>${i('sun')} 栖光</strong><span>${date(Date.now())}</span></header><h1>歇一会儿吧</h1><span class="intro">听一段小曲，等风吹过街角。</span>${sleeve('/demo-watercolor.jpg')}<div class="track"><div><strong>街角的风</strong><small id="preview">试听感受</small></div>${b(i('play') + '<span class="sr">试听</span>', 'preview', 'circle')}</div><p>拍照或选图，体验成曲与光影漫游</p>${entrances(home)}${nav('home')}`;
  fitLanding();
  const audio = new Audio(streetWindAudio);
  audio.preload = 'auto';
  let busy = false;
  cleanup = () => {
    audio.onpause = audio.onplay = audio.onended = null;
    audio.pause();
  };
  function update() {
    $('[data-do=preview]').setAttribute('aria-label', audio.paused ? '试听街角的风' : '暂停试听');
    $('[data-do=preview]').innerHTML = i(audio.paused ? 'play' : 'pause') + '<span class="sr">试听</span>';
    $('#preview').textContent = audio.paused ? '试听感受' : '正在试听';
  }
  audio.onpause = audio.onplay = audio.onended = update;
  actions.preview = async () => {
    if (busy) return;
    if (!audio.paused) return audio.pause();
    busy = true;
    const rev = version;
    try {
      if (audio.error) audio.load();
      await audio.play();
    } catch {
      if (rev === version) $('#preview').textContent = '点按再次试听';
    } finally {
      busy = false;
    }
  };
}
function capture() {
  page('capture', () =>
    m.photo || m.text || m.mood
      ? modal('保留这次编辑吗？', {
          保留草稿: async () => {
            await put('preferences', { id: 'draft', value: m });
            draft = m;
            entry();
          },
          放弃本次编辑: async () => {
            if (draft?.id === m.id) {
              await remove('preferences', 'draft');
              draft = null;
            }
            entry();
          },

        })
      : entry(),
  );
  app.innerHTML =
    top('捕捉此刻') +
    `<section class="pick">${m.photo ? photo(url(m.photo.blob)) : i('camera')}${b(m.photo ? '⇄ 换照片' : '拍照或选图', 'choose', 'pill')}</section><input hidden type=file accept="image/*"><h3>此刻的心情<small>可选</small></h3><div class="moods">${EMOTIONS.map((e) => b(emblem(e.id) + e.label, e.id, e.id === m.mood ? 'selected' : '')).join('')}</div><h3>随笔<small>可选</small></h3><textarea maxlength="500" placeholder="写下想留下的话…">${esc(m.text)}</textarea>${b('下一步', 'next', 'primary')}`;
  actions.choose = () =>
    modal('捕捉此刻', {
      拍照: () => {
        $('input').setAttribute('capture', 'environment');
        $('input').click();
      },
      从相册选择: () => {
        $('input').removeAttribute('capture');
        $('input').click();
      },
    });
  $('input').onchange = async (e) => {
    const rev = version;
    try {
      const data = await normalize(e.target.files[0]);
      if (rev === version) {
        m.photo = data;
        capture();
      }
    } catch {
      toast('照片无法读取，请换一张');
    }
  };
  $('textarea').oninput = (e) => (m.text = e.target.value);
  EMOTIONS.forEach(
    (e) =>
      (actions[e.id] = () => {
        m.mood = e.id === m.mood ? null : e.id;
        document
          .querySelectorAll('.moods button')
          .forEach((x) => x.classList.toggle('selected', x.dataset.do === m.mood));
      }),
  );
  actions.next = () => (m.photo ? choose() : toast('请先拍照或选图'));
}
const mood = (x) => getEmotion(x.mood)?.label || '',
  source = (x) => (x.built ? '栖光内置 · 街角的风' : '我的照片' + (mood(x) ? ' · ' + mood(x) : ''));
function choose() {
  page('choose', capture);
  const img = photo(url(m.photo.blob));
  app.innerHTML =
    top('选择放松方式') +
    `<section class="pick">${img}</section><div class="memo">${emblem(m.mood)} ${mood(m)}　${esc(m.text)}</div><div class="choices">${b('<div class="glass">' + img + '</div><h3>照片成曲　›</h3>划过照片，听见琴音<br>画好后，点「演奏一次」', 'draw')}${b('<div class="stacked">' + img + '</div><h3>光影漫游　›</h3>云端重绘照片<br>按住聚光，轻拖看远近', 'art')}</div>${b('先仅记入时间线', 'only', 'wide')}`;
  Object.assign(actions, { draw, art: () => repaint(), only: () => save(line) });
}
async function save(done) {
  if (saving) return;
  saving = true;
  m.created ??= Date.now();
  try {
    await commit(m, draft?.id === m.id);
    records = [structuredClone(m), ...records.filter((x) => x.id !== m.id)];
    if (draft?.id === m.id) draft = null;
  } catch {
    saving = false;
    modal('还没保存，请重试', { 重试保存: () => save(done) });
    return;
  }
  saving = false;
  done();
  $('#announcement').textContent = '已记入时间线';
}
let displayedWork;
const pending = new Map();
function musicContext({strokes,score,arrangement: mix}) {
  const points = strokes.flatMap(s=>s.points);
  const delta = points.at(-1).lum - points[0].lum;
  const warmth = points.reduce((sum,p)=>sum+p.rgb[0]-p.rgb[2],0)/points.length;
  const events = score.events;
  const pitches = events.filter(e=>mix.melody && e.melody).map(e=>e.freq);
  const up = pitches.some((v,i)=>v>pitches[i-1]), down = pitches.some((v,i)=>v<pitches[i-1]);
  const voices = [];
  if (pitches.length) voices.push('主旋律');
  if (mix.harmony && events.some(e=>e.harmony && e.chordFreqs.length)) voices.push('和声');
  if (mix.harmony && events.some(e=>e.cello && e.celloFreqs.length)) voices.push('低弦');
  return {mode:'music',strokes:strokes.length,voices,
    light:delta>.17?'从暗到亮':delta<-.17?'从亮到暗':'明暗相近',
    tone:warmth>.09?'偏暖':warmth<-.09?'偏冷':'中性',
    trend:!pitches.length?null:up?(down?'起伏':'上行'):down?'下行':'平稳'};
}

async function requestLines(record, facts, signal) {
  const {blob} = await normalize(record.photo.blob,512,450000);
  const image = await new Promise((resolve,reject)=>{
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = ()=>resolve(reader.result.split(',')[1]);
    reader.readAsDataURL(blob);
  });
  const context = {...facts,source:'personal',imageRole:'original',mood:mood(record)||null,note:record.text||null};
  const res = await fetch('/api/caption',{method:'POST',signal,headers:{'Content-Type':'application/json'},
    body:JSON.stringify({context,image})});
  if (!res.ok) return null;
  const result = await res.json();
  return valid(result,context) ? result.lines : null;
}

function beginCaption(work,facts) {
  if (!settings.ai || m.built) return;
  const id = m.id, type = facts.mode, key = work.captionVersion = newId();
  const controller = new AbortController();
  pending.set(key,controller);
  const timer = setTimeout(()=>controller.abort(),45000);
  requestLines(m,facts,controller.signal).catch(()=>null).then(lines=>{
    clearTimeout(timer);
    if (!pending.delete(key) || work.captionEdited) return;
    if (lines) {
      work.aiLines = lines;
      // If commit has already taken a snapshot, queue the merge behind it.
      if (m?.id===id && m[type]===work) {
        const cached = records.find(r=>r.id===id)?.[type];
        if (cached?.captionVersion===key) cached.aiLines=lines;
        if (saving || cached?.captionVersion===key)
          mergeCaption(id,type,key,lines).catch(()=>{});
      }
    }
    if (m?.id===id && m[type]===work && tab===type && $('.copy strong')) renderCaption(true);
  });
}
function cancelCaption(work) {
  const key = work?.captionVersion;
  pending.get(key)?.abort();
  pending.delete(key);
}
function renderCaption(fade=false) {
  const node = $('.copy strong'), w=m[tab];
  const waiting = pending.has(w.captionVersion);
  node.classList.toggle('writing',waiting);
  node.textContent = w.hidden ? '' : waiting ? '正在为你写下此刻…' : caption().replaceAll('<br>','\n');
  if (fade && !reduced()) node.animate([{opacity:0},{opacity:1}],{duration:420});
}

function presentation() {
  if (!window.WebGL2RenderingContext) return 'still';
  return reduced() ? 'switch' : 'drag';
}

async function artStyle(blob,preferred) {
  const bitmap = typeof createImageBitmap === 'function'
    ? await createImageBitmap(blob)
    : await imageAt(url(blob));
  const canvas = document.createElement('canvas');
  canvas.width=canvas.height=64;
  const ctx=canvas.getContext('2d');
  ctx.drawImage(bitmap,0,0,64,64);
  bitmap.close?.();
  return selectStyle(palette,ctx.getImageData(0,0,64,64).data,64,64,m.mood||'neutral',[],m.art?.style,preferred);
}

function studio(target, work, onState) {
  let draftWork, fingerprint;
  function prepare(data) {
    if (work || !settings.ai || m.built) return;
    const next = JSON.stringify([data.strokes,data.arrangement]);
    if (fingerprint===next) return;
    cancelCaption(draftWork);
    draftWork = {};
    fingerprint = next;
    beginCaption(draftWork,musicContext(data));
  }
  player = mountMusic({
    app: target,
    memory: m,
    photoUrl: url(m.photo.blob),
    work,
    presetAudioUrl: m.built && work?.builtinTrack === streetWindTrack ? streetWindAudio : null,
    settings: { ...settings, reduced: reduced() },
    bar: work ? (t) => '<div hidden>' + t + '</div>' : top,
    button: (t, _, attrs) => `<button ${attrs}>${t}</button>`,
    banner: '',
    goBack: back,
    onState,
    prepare,
    saveWork: (data) => {
      prepare(data);
      m.music = Object.assign(draftWork || {},data);
      return save(() => finish('music'));
    },
  });
  const stop = player.cleanup;
  cleanup = () => {
    if (draftWork && draftWork !== m.music) cancelCaption(draftWork);
    stop();
  };
}
function draw(onBack) {
  page('draw', onBack ?? (records.some((x) => x.id === m.id) ? () => review() : choose));
  studio(app);
}

function waitingLights(frame, signal) {
  const image = frame.querySelector('img');
  const lights = [];
  let sample, scale;
  function place(light) {
    // Avoid the last two positions, including the light still fading out.
    let x, y;
    for (let n = 0; n < 20; n++) {
      x = .14 + Math.random() * .72;
      y = .12 + Math.random() * .76;
      if (lights.every(p => Math.hypot(x - p.x, (y - p.y) * 4 / 3) > .34)) break;
    }
    light.x = x;
    light.y = y;
    const u = .5 + (x - .5) * 3 / (scale * image.naturalWidth);
    const v = .5 + (y - .5) * 4 / (scale * image.naturalHeight);
    const color = sample.at(u, v).rgb.map(c => Math.round(135 + c * 120));
    const style = light.node.style;
    style.left = x * 100 + '%';
    style.top = y * 100 + '%';
    style.width = 43 + Math.random() * 18 + '%';
    style.setProperty('--glow', color.join(' '));
  }
  function startLights() {
    sample = photoSampler(image);
    scale = 1.12 * Math.max(3 / image.naturalWidth, 4 / image.naturalHeight);
    if (lights.length) return;
    const count = reduced() ? 1 : 2;
    for (let j = 0; j < count; j++) {
      const light = {node: document.createElement('span')};
      light.node.className = 'waiting-light';
      light.node.setAttribute('aria-hidden', 'true');
      place(light);
      lights.push(light);
      light.node.addEventListener('animationiteration', () => place(light), {signal});
      frame.append(light.node);
    }
  }
  if (image.complete && image.naturalWidth) startLights();
  else image.addEventListener('load', startLights, {signal});
}

async function repaint(item = null, preferred = '', onBack) {
  let inflight;
  const previous = tab;
  const exit = onBack ?? (records.some((x) => x.id === m.id) ? () => review(previous) : choose);
  page('wait', exit);
  const ctrl = new AbortController(),
    signal = ctrl.signal;
  const lines = ['先在这里停一会儿', '看看光落在了哪里', '慢慢呼一口气', '让目光在远处歇一歇'];
  let lineIndex = 0;
  app.innerHTML = top('光影漫游') +
    `<section class="pick breathing">${photo(url(item?.cover || m.photo.blob))}</section>
     <h2 class="pause-line">${lines[0]}</h2><p role="status">正在读取照片的光色</p>
     ${b('取消重绘', 'back', 'secondary')}`;
  waitingLights($('.breathing'), signal);
  const timer = reduced() ? null : setInterval(() => {
    if (document.hidden) return;
    lineIndex = (lineIndex + 1) % lines.length;
    $('.pause-line').textContent = lines[lineIndex];
  }, 12000);
  cleanup = () => {
    clearInterval(timer);
    ctrl.abort();
    if (!item) cancelCaption(inflight);
  };
  const post = async (path, blob) => {
    const res = await fetch('/api/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'image/jpeg' },
      body: blob,
      signal,
    });
    if (!res.ok) throw Object.assign(new Error(), {status: res.status});
    return res;
  };
  try {
    if (!item) {
      const clean = await normalize(m.photo.blob, 1200, 450000);
      signal.throwIfAborted();
      const next = inflight = {};
      if (settings.ai && !m.built) {
        const style = await artStyle(clean.blob,preferred).catch(()=>null);
        signal.throwIfAborted();
        if (style) {
          preferred = style.id;
          beginCaption(next,{mode:'art',style:style.name,presentation:presentation(),depth:null});
        }
      }
      $('.wait p').textContent = '正在重绘照片，原照会保留';
      const res = await post(
        'repaint?' +
          new URLSearchParams({ mood: m.mood || 'neutral', preferred, previous: m.art?.style || '' }),
        clean.blob,
      );
      item = Object.assign(next,{ cover: await res.blob(), style: res.headers.get('X-Art-Style') });
    }
    signal.throwIfAborted();
    $('.breathing img').src = url(item.cover);
    $('.wait p').textContent = '重绘已完成，正在分出远近层次';
    item.depth = await (await post('depth', item.cover)).arrayBuffer();
    const data = unpack(item.depth),
      values = new Float32Array(data.packed),
      grid = [];
    for (let y = 2; y <= 8; y++)
      for (let x = 2; x <= 8; x++)
        grid.push({ x, y, d: values[Math.round(y * 57.6) * 433 + Math.round(x * 43.2)] });
    grid.sort((a, b) => b.d - a.d);
    item.near = grid[4];
    item.far = grid.at(-5);
    const sample = photoSampler(await imageAt(url(data.source)));
    const lightAt = (pt) => sample.at(pt.x / 10, pt.y / 10).lum;
    item.toneDelta = lightAt(item.near) - lightAt(item.far);
    signal.throwIfAborted();
    m.art = item;
    await save(() => {
      if (signal.aborted) return;
      finish('art');
    });
  } catch (error) {
    if (signal.aborted) return;
    const reason = {
      401: '请检查重绘服务的 API 密钥',
      402: '请检查重绘服务的账户余额',
      403: '重绘请求被拒绝，请检查访问权限',
      429: '重绘请求过多，请稍后再试',
      502: '重绘服务未返回可用图片，请检查服务日志',
      503: '请检查重绘服务的接口与密钥配置',
      504: '重绘等待超时，请稍后再试',
    }[error.status];
    clearInterval(timer);
    ctrl.abort();
    $('.breathing').classList.remove('breathing');
    $('.pause-line').textContent = item ? '景深暂未就绪' : '没能完成重绘';
    $('.wait p').textContent = item ? '新画已保留，可单独重试分层' : reason || '原照还在，可以再试一次';
    app.insertAdjacentHTML('beforeend', b(item ? '重试景深' : '重试重绘', 'retry', 'primary'));
    actions.retry = () => repaint(item, preferred, exit);
  }
}
function signature(work) {
  // Drawing surface is 3:4. Bound the whole trace and preserve that geometry.
  let left = 75,
    top = 100,
    right = 0,
    bottom = 0;
  const paths = work.strokes.map((s) =>
    s.points.map(({ x, y }) => {
      x *= 75;
      y *= 100;
      left = Math.min(x, left);
      right = Math.max(right, x);
      top = Math.min(y, top);
      bottom = Math.max(y, bottom);
      return [x,y];
    }),
  );
  // Corner cutting only affects the miniature signature, never the score.
  function smooth(pts){
    if(pts.length<3)return pts
    return [pts[0],...pts.slice(1,-1).map(([x,y],i)=>[
      (pts[i][0]+2*x+pts[i+2][0])/4,(pts[i][1]+2*y+pts[i+2][1])/4
    ]),pts.at(-1)]
  }
  const w = Math.max(4, right - left),
    h = Math.max(4, bottom - top);
  return `<svg aria-hidden="true" viewBox="${left - 2} ${top - 2} ${w + 4} ${h + 4}" preserveAspectRatio="xMinYMax meet">${paths.map((pts) => `<polyline vector-effect="non-scaling-stroke" points="${smooth(pts).join(' ')} ${pts.at(-1)}"/>`).join('')}</svg>`;
}
function sleeve(src, work, note = '') {
  const lettering = work
    ? `<div class="lettering">${signature(work)}<span>${note ? '记 · ' + esc(note) : ''}</span><strong>${work.strokes.length}笔</strong><small>栖光 ${time(work.duration)}</small></div>`
    : '';
  return `<div class="record"><div class="disc"><div class="grooves"></div></div><div class="cover">${photo(src)}${lettering}</div></div>`;
}
// Existing records stored a boolean alt. Decode in memory without rewriting the record.
function choice(w){return Number.isInteger(w.captionIndex)?w.captionIndex%3:Number(!!w.alt)}
function caption() {
  const w = m[tab];
  const interactive = depth && Math.abs(Number($('#mesh')?.dataset.parallax)) > 1;
  const mode = !depth && !$('#mesh')?.dataset.failed ? presentation() : !interactive ? 'still' : reduced() ? 'switch' : 'drag';
  const compatible = tab !== 'art' || valid({lines:w.aiLines},{mode:'art',presentation:mode});
  const lines = m.built ? streetWords
    : settings.ai && w.aiLines && compatible ? w.aiLines
    : tab === 'art' ? artWords(w,interactive,reduced()) : musicWords(w).lines;
  return lines[choice(w)];
}
function copy() {
  if (tab === 'original') return '';
  const w = m[tab];
  return `<div class="copy"><strong aria-live="polite"></strong>${b('换一句', 'change')}${b(w.hidden ? '显示配文' : '隐藏配文', 'hide')}</div>`;
}
function finish(type, isReview = false, direct = false) {
  reviewing = isReview;
  tab = type;
  page(
    (isReview ? 'review ' : 'finish ') + type + (direct ? ' direct' : ''),
    isReview ? line : entry || home,
  );
  const music = type === 'music',
    art = type === 'art',
    original = !art && !music;
  const tabs = [m.music && ['music', '成曲'], m.art && ['art', '漫游'], ['original', '原照']].filter(Boolean);
  const title = isReview
    ? '<div class="segments">' +
      tabs.map(([key, t]) => b(t, key, key === type ? 'selected' : '')).join('') +
      '</div>'
    : m.built
      ? '街角的风'
      : music
        ? '照片成曲'
        : '光影漫游';
  const meta = `<div class="meta">${photo(url(m.photo.blob))}${source(m)}<span>${direct ? '完成后自动记录' : '✓ 已记入时间线'}</span></div>`;
  const otherMode = music ? 'art' : 'music';
  const otherLabel = music
    ? i('layers') + (m.art ? ' 查看光影漫游' : ' 试试光影漫游 · 云端重绘')
    : i('note') + (m.music ? ' 查看照片成曲' : ' 试试照片成曲');
  const switchButton = !m.built && !isReview && !original
    ? b(otherLabel, 'otherMode', 'secondary other-mode')
    : '';
  function playbackControls() {
    if (!isReview) return b(i('play') + (direct ? '播放' : '重播 ' + time(m.music.duration)), 'play', 'pill replay');
    return `<div class="pill replay" role="group" aria-label="播放控制">
      <button data-do="loop" aria-label="循环播放" aria-pressed="false" title="单次播放，点击切换为循环播放">${i('once')}</button>
      ${b(i('play') + '播放', 'play')}
    </div>`;
  }
  const media = music
    ? `<div class="album">${isReview ? '' : sleeve(url(m.photo.blob), m.built ? null : m.music, m.text)}<div id="engine"></div></div><div id="hint">${direct ? '栖光内置 · 轻松聆听' : isReview ? '' : reduced() ? '按重播，听完整一曲' : '向右抽出唱片，或点按重播'}</div>${playbackControls()}`
    : art
      ? `<div class="book">${photo(url(m.photo.blob), 'under')}<div class="paper"><div id="mesh">${photo(url(m.art.cover))}</div><div class="touch-light" aria-hidden="true"></div>${photo(url(m.photo.blob), 'original')}${b('↗', 'flip', 'fold')}</div></div>
        <small class="roam-hint">按住聚光，松开让光散去</small>
        <div class="controls">${b('静帧', 'angle', 'pill') + b('翻看原照', 'flip')}</div>`
      : photo(url(m.photo.blob), 'full');
  app.innerHTML =
    top(title, direct ? '' : b('···', 'more', 'more')) +
    media +
    (direct
      ? b('完成这一刻', 'complete', 'secondary') + '<small>完成后自动记录，中途退出不记录</small>'
      : (isReview ? meta : '') +
        copy() +
        switchButton +
        (isReview
          ? (m.text ? `<aside>当时记下<p>${esc(m.text)}</p></aside>` : '') +
            (!m.built && !m.art ? b('＋ 光影漫游 · 云端重绘', 'addArt', 'secondary') : '') +
            (!m.built && !m.music ? b('＋ 也把它做成曲', 'addMusic', 'secondary') : '') +
            (music ? '' : b('返回时间线', 'line', 'primary'))
          : `<footer>${meta}<div>${art ? b(i('brush') + ' 换一种画法', 'style') : b(i('download') + ' 导出作品', 'more')}${b('查看时间线 ›', 'line', 'outline')}</div></footer>`));
  if (!direct && !original) { displayedWork = m[type]; renderCaption(); }
  for (const [key] of tabs) actions[key] = () => review(key);
  async function edit(prop) {
    const rev = version,
      record = m,
      work = record[tab],
      old = { alt: work.alt, hidden: work.hidden, captionIndex:work.captionIndex };
    if (pending.has(work.captionVersion)) {
      cancelCaption(work);
      work.captionEdited = true;
    }
    if (prop==='alt'){
      work.captionIndex=(choice(work)+1)%3
      work.alt=work.captionIndex===1
      work.hidden=false
    }else work.hidden=!work.hidden;
    try {
      await put('memories', record);
    } catch (e) {
      Object.assign(work, old);
      throw e;
    }
    records = records.map((x) => (x.id === record.id ? structuredClone(record) : x));
    if (version === rev) { $('.copy').outerHTML = copy(); renderCaption(); }
  }
  Object.assign(actions, {
    more,
    change: () => edit('alt'),
    hide: () => edit('hidden'),
    addArt: () => repaint(),
    addMusic: draw,
    otherMode: () => {
      if (m[otherMode]) return finish(otherMode);
      const returnHere = () => finish(type);
      return music ? repaint(null, '', returnHere) : draw(returnHere);
    },
    complete: () => save(() => finish('music')),
    line: collect,
    style: () =>
      modal(
        '换一种画法',
        Object.fromEntries(
          ['透明水彩', '静光厚涂', '柔雾色粉', '极简木刻'].map((t, j) => [
            t,
            () => repaint(null, ['watercolor', 'impasto', 'pastel', 'woodcut'][j]),
          ]),
        ),
      ),
  });
  if (music) {
    const album = $('.album'),
      btn = $('[data-do=play]');
    let pending = false,started = false,
      lastLabel;
    if (!isReview) {
      const cover=album.querySelector('.cover')
      cover.querySelector('img').after($('#engine'))
      if(m.built)cover.insertAdjacentHTML('beforeend', `<div class="lettering track-label"><span>街角的风</span><small>栖光 ${time(m.music.duration)}</small></div>`)
    }
    studio($('#engine'), m.music, ({ playing, clock, total, preparing, failed }) => {
      if (!started) return;
      if (preparing) {
        pending=true;btn.disabled=true;
        btn.textContent = '正在准备演奏';
        return;
      }
      if(failed||playing){pending=false;btn.disabled=false}
      if (failed) {
        album.classList.remove('out','playing')
        $('#hint').textContent='点按播放，开始聆听'
        btn.innerHTML = i('play')+'播放';
        return;
      }
      if(pending)return;
      const ended = !playing && clock >= total - 0.05;
      const label = isReview
        ? playing ? '暂停' : '播放'
        : (playing ? '暂停' : clock >= total - 0.1 ? '重播' : '继续') + ' ' + time(clock) + ' / ' + time(total);
      if (ended) {
        album.classList.remove('out');
        $('#hint').textContent = '演奏结束';
      }
      if (label === lastLabel) return;
      lastLabel = label;
      btn.innerHTML = i(playing ? 'pause' : 'play') + label;
      album.classList.toggle('playing', playing);
    });
    if (isReview) {
      const mode = $('[data-do=loop]');
      actions.loop = () => {
        const enabled = mode.getAttribute('aria-pressed') !== 'true';
        player.setLoop(enabled);
        mode.setAttribute('aria-pressed', String(enabled));
        mode.innerHTML = i(enabled ? 'repeat' : 'once');
        mode.title = enabled ? '循环播放，点击切换为单次播放' : '单次播放，点击切换为循环播放';
      };
    }
    actions.play = () => {
      if(pending)return;
      lastLabel = null;
      started = true;
      album.classList.add('out');
      $('#hint').textContent = '';
      player.toggle();
    };
    if (!isReview && !reduced()) {
      const disc = $('.disc');
      let x;
      disc.onpointerdown = (e) => {
        if(pending||album.classList.contains('playing'))return;
        x = e.clientX;
        disc.setPointerCapture(e.pointerId);
      };
      disc.onpointermove = (e) => {
        if (x != null) disc.style.translate = Math.max(0, Math.min(52, e.clientX - x)) + 'px';
      };
      disc.onpointerup = (e) => {
        disc.style.translate = '';
        if (x!=null&&e.clientX-x>22&&!album.classList.contains('playing'))actions.play();
        x = null;
      };
      disc.onpointercancel = () => {
        x = null;
        disc.style.translate = '';
      };
    }
    if(direct)actions.play();
  } else if (art) mountBook();
}
function review(type = m.music ? 'music' : m.art ? 'art' : 'original') {
  finish(type, true);
}
async function mountBook() {
  const book = $('.book'), paper = $('.paper'), mesh = $('#mesh');
  const angle = $('[data-do=angle]'), hint = $('.roam-hint'), glow = $('.touch-light');
  angle.disabled = true;
  let flipped = false, start, renderer, echo, fade, x = 0, y = 0;
  actions.flip = () => {
    flipped = !flipped;
    book.classList.toggle('flipped', flipped);
    $('.controls').classList.toggle('turned', flipped);
    $('.controls [data-do=flip]').textContent = flipped ? '翻回画页' : '翻看原照';
    hint.hidden = flipped;
    syncMotion();
  };
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const clamp = (v, limit = 1) => Math.max(-limit, Math.min(limit, v));
  let paused = false, frame, last, phase = 0, light = 0, transition, tiltX = 0, tiltY = 0;
  function draw(nx, ny) {
    x = clamp(nx);
    y = clamp(ny, .76);
    renderer.render(x, y, light);
  }
  function animate(now) {
    const dt = last == null ? 0 : now - last;
    last = now;
    phase += dt * 2 * Math.PI / 7200;
    const t = Math.min(1, (transition.elapsed += dt) / 850);
    const blend = t * t * (3 - 2 * t);
    light = interpolate(transition.light, (1 - Math.cos(phase)) / 2);
    draw(interpolate(transition.x, Math.sin(phase) + tiltX),
         interpolate(transition.y, .65 * Math.cos(phase) + tiltY));
    function interpolate(from, to) { return from + (to - from) * blend; }
    frame = requestAnimationFrame(animate);
  }
  function syncMotion() {
    cancelAnimationFrame(frame);
    last = null;
    if (angle.disabled) return;
    hint.textContent = reduced() ? '按住聚光，松开散去' : '按住聚光，松开散去 · 轻拖看远近';
    angle.textContent = reduced() ? '切换视角' : paused ? '继续漫游' : '暂停漫游';
    if (paused || reduced() || document.hidden || start || book.classList.contains('flipped')) return;
    transition = { x, y, light, elapsed: 0 };
    frame = requestAnimationFrame(animate);
  }
  actions.angle = () => {
    if (reduced()) return draw(x > 0 ? -1 : 1, 0);
    paused = !paused;
    syncMotion();
  };
  document.addEventListener('visibilitychange', syncMotion);
  motion.addEventListener('change', syncMotion);
  // Keep the previous soundtrack available only as an explicit menu action.
  let waiting = false;
  actions.echoLabel = () => waiting ? '余韵准备中' : echo && !echo.paused ? '暂停余韵' : '播放余韵';
  actions.echo = async () => {
    if (waiting) return;
    if (echo && !echo.paused) return echo.pause();
    waiting = true;
    try {
      unlockAudio();
      if (!echo) {
        const work = m.music;
        if (!work || (m.built && work.builtinTrack === streetWindTrack)) {
          echo = new Audio(streetWindAudio);
        } else {
          const file = await audioEngine.renderFrozenScoreToWav(work.score, work.arrangement);
          if (!book.isConnected) return;
          echo = new Audio(url(file.blob));
        }
      }
      await echo.play();
      if (!book.isConnected) echo.pause();
    } catch {
      if (book.isConnected) toast('余韵暂未播起，请再试一次');
    } finally {
      waiting = false;
    }
  };
  let origin;
  function tilt(e) {
    if (!depth || paused || document.hidden || start || flipped || e.beta == null || e.gamma == null || reduced()) return;
    origin ??= [e.gamma, e.beta];
    const delta = (n) => Math.max(-1, Math.min(1, n / 15));
    tiltX = .25 * delta(e.gamma - origin[0]);
    tiltY = .15 * delta(e.beta - origin[1]);
  }
  if (settings.tilt) window.addEventListener('deviceorientation', tilt);
  cleanup = () => {
    cancelAnimationFrame(frame);
    document.removeEventListener('visibilitychange', syncMotion);
    motion.removeEventListener('change', syncMotion);
    window.removeEventListener('deviceorientation', tilt);
    clearTimeout(fade);
    renderer?.dispose();
    echo?.pause();
  };
  function placeLight(e) {
    const rect = mesh.getBoundingClientRect();
    glow.style.setProperty('--x', (e.clientX - rect.left) + 'px');
    glow.style.setProperty('--y', (e.clientY - rect.top) + 'px');
  }
  paper.oncontextmenu = e => e.preventDefault();
  paper.onpointerdown = e => {
    if (start || e.clientX < 24 || e.button !== 0 || e.target.closest('button') || flipped) return;
    paper.setPointerCapture(e.pointerId);
    clearTimeout(fade);
    start = {id: e.pointerId, left: e.clientX, top: e.clientY, x, y, time: performance.now()};
    syncMotion();
    placeLight(e);
    glow.classList.add('gather');
  };
  paper.onpointermove = e => {
    if (start?.id !== e.pointerId) return;
    placeLight(e);
    if (reduced() || !depth) return;
    draw(start.x + (e.clientX - start.left) / 82, start.y + (e.clientY - start.top) / 95);
  };
  paper.onpointerup = paper.onpointercancel = paper.onlostpointercapture = e => {
    if (start?.id !== e.pointerId) return;
    // Keep a short tap visible even when both events arrive in the same frame.
    const delay = Math.max(0, 380 - (performance.now() - start.time));
    fade = setTimeout(() => glow.classList.remove('gather'), delay);
    start = null;
    if (x || y) phase = Math.atan2(x, y / .65);
    syncMotion();
  };
  try {
    renderer = createDepth();
    const projection = await renderer.prepare(unpack(m.art.depth));
    if (!book.isConnected) return;
    depth = renderer;
    mesh.replaceChildren(renderer.canvas);
    mesh.dataset.parallax = projection.relative[0];
    angle.disabled = false;
    renderCaption();
    syncMotion();
  } catch {
    if (book.isConnected) {
      mesh.dataset.failed = 'true';
      renderCaption();
      toast('当前设备暂用静帧显示');
    }
  }
}
function download(src, name) {
  const a = document.createElement('a');
  a.download = '栖光.' + name;
  a.href = src;
  a.click();
}
function more() {
  const items = {};
  if(m[tab]?.hidden)items['显示配文']=actions.hide;
  if (tab === 'art') items[actions.echoLabel()] = actions.echo;
  if (tab === 'art' && reviewing) items['换一种画法'] = actions.style;
  if (tab === 'music') {
    items['导出音频（WAV）'] = async () => {
      const { score, arrangement } = m.music;
      download(url((await audioEngine.renderFrozenScoreToWav(score, arrangement)).blob), 'wav');
    };
    items['导出有声视频（MP4）'] = () => player.exportVideo();
  } else
    items['保存静帧'] = () =>
      tab === 'art' && depth && !$('.flipped')
        ? download(depth.canvas.toDataURL(), 'png')
        : download(url(tab === 'art' && !$('.flipped') ? m.art.cover : m.photo.blob), 'jpg');
  items['删除记录'] = async () => {
    if (
      await confirmSheet(
        '删除这条记录？',
        '原照、随笔和关联的 ' + (+!!m.music + +!!m.art) + ' 件作品将一起删除。',
        '确认删除',
      )
    ) {
      cancelCaption(m[tab]);
      await remove('memories', m.id);
      records = records.filter((x) => x.id !== m.id);
      line();
    }
  };
  modal('作品操作', items);
}

function collect() {
  const source = $('.book,.album'),
    rect = source?.getBoundingClientRect();
  const flying = source?.cloneNode(true);
  flying?.querySelector('#engine')?.remove();
  flying?.classList.remove('out', 'playing', 'flipped');
  if (flying?.matches('.book')) flying.querySelector('#mesh').innerHTML = photo(url(m.art.cover));
  const keep = urls;
  urls = new Map();
  filter = '';
  line();
  const release = () => {
    flying?.remove();
    keep.forEach((x) => URL.revokeObjectURL(x));
  };
  const target = $('[data-do="r' + m.id + '"] .thumb');
  target?.scrollIntoView({ block: 'nearest' });
  if (!target || !rect || reduced()) {
    release();
    return;
  }
  const dest = target.getBoundingClientRect();
  Object.assign(flying.style, {
    position: 'fixed',
    left: rect.left + 'px',
    top: rect.top + 'px',
    margin: '0',
    width: rect.width + 'px',
    height: rect.height + 'px',
    zIndex: 8,
    pointerEvents: 'none',
  });
  flying.inert = true;
  document.body.append(flying);
  const dx = dest.left - rect.left,
    dy = dest.top - rect.top;
  flying.style.transformOrigin = 'top left';
  app.animate([{ opacity: 0.22 }, { opacity: 1 }], { duration: 610 });
  flying
    .animate(
      [
        { transform: 'none' },
        { transform: 'translate(' + dx + 'px,' + dy + 'px) scale(' + dest.width / rect.width + ')' },
      ],
      { duration: 640, easing: 'cubic-bezier(.42,0,.32,1)' },
    )
    .finished.then(release, release);
}
function line() {
  page('line');
  actions.plus = () => {
    entry = line;
    m = { id: newId(), text: '' };
    capture();
  };
  actions.filter = () =>
    modal(
      '筛选时间线',
      Object.fromEntries(
        ['全部', '成曲', '漫游', '内置'].map((t, j) => [
          t,
          () => {
            filter = ['', 'music', 'art', 'built'][j];
            line();
          },
        ]),
      ),
    );
  if (records.length < 2) filter = '';
  const today=new Date(),yesterday=new Date()
  yesterday.setDate(today.getDate()-1)
  const label={music:'成曲',art:'漫游',built:'内置'}[filter]
  let last = '',
    html = '';
  for (const x of records.sort((a, b) => b.created - a.created)) {
    if (filter && !x[filter]) continue;
    const d = new Date(x.created),
      key = d.toDateString();
    if (key !== last)
      html += `<h2>${d.getDate()} <small>${d.getMonth() + 1} 月　${key===today.toDateString()?'今天':key===yesterday.toDateString()?'昨天':d.getFullYear()+'年'}</small></h2>`;
    last = key;
    actions['r' + x.id] = () => {
      m = structuredClone(x);
      entry = line;
      review();
    };
    html += b(
      `<time>${hm(x.created)}</time><div class="thumb ${x.music ? 'vinyl' : ''}">${photo(url(x.art?.cover || x.photo.blob))}</div><div><strong>${x.built ? i('sun') + ' 街角的风' : emblem(x.mood) + (mood(x) || '我的照片')}</strong><small>${x.built ? '栖光内置' : esc(x.text)}</small><small>${x.music ? '<span class="duration"><svg viewBox="0 0 34 16" aria-hidden="true"><path stroke="currentColor" stroke-linecap="round" stroke-width="2" d="M2 7v2m4-5v8m4-10v12m4-9v6m4-8v10m4-7v4m4-6v8m4-5v2"/></svg>' + time(x.music.duration) + '</span>' : ''}${x.art ? '<span class="depth-tag">' + i('layers') + ' 漫游</span>' : ''}</small></div>`,
      'r' + x.id,
      'row',
    );
  }
  app.innerHTML =
    `<header><h1>时间线</h1>${records.length > 1 ? b('<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 6h18M6 12h12M10 18h4"/></svg>', 'filter') : ''}${b('＋', 'plus')}</header>` +
    (records.length
      ? html || b('暂无匹配记录 · 查看全部', 'all', 'secondary')
      : `<section class="empty">${i('sun')}</section><h2>还没有记录</h2><p>完成一次放松，就能在这里回看</p>${entrances(line)}`) +
    nav('line');
  if (!records.length) fitLanding();
  else {
    app.classList.add('populated')
    const band=document.createElement('section')
    band.className='sky'
    band.append($('header'))
    if(label){
      band.querySelector('[data-do=filter]').setAttribute('aria-pressed','true')
      band.insertAdjacentHTML('beforeend',b('筛选 · '+label+'　清除 ×','all','condition'))
    }
    const first=app.querySelector('h2')
    if(first)band.append(first)
    app.prepend(band)
  }
  actions.all = () => {
    filter = '';
    line();
  };
}
function config() {
  page('settings');
  function toggle(key, t) {
    actions[key] = async () => {
      if (key === 'tilt' && !settings.tilt) {
        if (!window.DeviceOrientationEvent) return toast('设备未提供倾斜感应，可手动拖动');
        if (
          DeviceOrientationEvent.requestPermission &&
          (await DeviceOrientationEvent.requestPermission()) !== 'granted'
        )
          return toast('未开启倾斜权限');
      }
      settings[key] = !settings[key];
      if (key==='ai' && !settings.ai) {
        pending.forEach(c=>c.abort());
        pending.clear();
      }
      await put('preferences', settings);
      config();
    };
    return b(t + '<span class="switch ' + (settings[key] ? 'on' : '') + '"></span>', key, 'option').replace(
      '<button',
      '<button role="switch" aria-checked="' + Boolean(settings[key]) + '"',
    );
  }
  app.innerHTML =
    '<header><h1>设置</h1></header><h3>声音与画面</h3><section>' +
    toggle('ai', 'AI 实时配文') +
    '<div class="ai-info">生成专属配文时会发送去元数据的缩略图、所选心情与随笔。</div>' +
    toggle('sound', i('volume') + ' 默认开启声音') +
    b(i('play') + ' 声音试听<span class="end">播放 ›</span>', 'listen', 'option') +
    toggle('reduce', '≋ 减少动态效果') +
    toggle('tilt', i('layers') + ' 倾斜查看景深') +
    toggle('night', '☾ 晚安模式') +
    '</section><h3>个人记录</h3><section>' +
    b(i('paper') + ' 草稿管理<span class="end">' + Number(!!draft) + ' 条 ›</span>', 'draft', 'option') +
    b(
      i('layers') +
        ' 存储用量<span class="end">' +
        (storedBytes([records, draft]) / 1048576).toFixed(1) +
        ' MB ›</span>',
      'storage',
      'option',
    ) +
    b(i('check') + ' 隐私与本机存储<span class="end">›</span>', 'privacy', 'option') +
    b('清空本机记录<span class="end">›</span>', 'clear', 'option') +
    '</section><p>栖光 R17.1 · B</p>' +
    nav('settings');
  Object.assign(actions, {
    listen: () => {
      audioEngine.setMuted(false);
      audioEngine.playStrokeSample(0.4, 0.5, 0.5, 'neutral', 0.4);
    },
    draft: () =>
      draft
        ? modal('草稿管理', {
            继续编辑: () => {
              entry = home;
              m = structuredClone(draft);
              capture();
            },
            删除草稿: async () => {
              await remove('preferences', 'draft');
              draft = null;
              config();
            },
          })
        : toast('还没有草稿'),
    storage: () => modal('本机保存了 ' + records.length + ' 条记录', { 查看时间线: line }),
    privacy: () =>
      modal(
        '照片与随笔保存在本机浏览器。选择重绘时会把去除元数据的图像与可选心情交由网关处理。开启 AI 实时配文时会发送去元数据的缩略图、所选心情、随笔和创作摘要。随笔不会随作品导出。',
        {},
      ),
    clear: async () => {
      if (
        await confirmSheet(
          '清空本机记录？',
          records.length +
            ' 条记录、' +
            records.reduce((n, x) => n + Number(!!x.music) + Number(!!x.art), 0) +
            ' 件作品及草稿将删除。',
          '确认清空',
        )
      ) {
        await clear();
        records = [];
        draft = null;
        await put('preferences', settings);
        config();
      }
    },
  });
}
home();
