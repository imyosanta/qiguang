import { musicWords, artWords, streetWords } from './captions.js';
import { list, put, remove, clear, newId, storedBytes, commit } from './store.js';
import { icon as i, emblem, esc, fmtTime as time, sheet, confirmSheet, toast, dismissSheet } from './ui.js';
import { getEmotion, EMOTIONS } from './icons.js';
import { normalize, imageAt, photoSampler } from './photo.js';
import { buildDeterministicScore, extractPhotoFeatures } from './music-engine.js';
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
  settings = { id: 'config', sound: true, ...pref.find((x) => x.id === 'config') },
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
function url(blob) {
  if (!urls.has(blob)) urls.set(blob, URL.createObjectURL(blob));
  return urls.get(blob);
}
function page(name, prev) {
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
  actions.direct = async () => {
    unlockAudio()
    entry = parent;
    const item = await builtin();
    if (item) {
      m = item;
      finish('music', false, true);
    }
  };
  return (
    b(i('camera') + ' 捕捉此刻', 'capture', 'primary') + b('≋　直接放松 · 无需上传', 'direct', 'secondary')
  );
}
let song;
async function builtin() {
  const rev = version;
  song ??= (async () => {
    // New records keep the byte-identical display artwork. The score and silk still sample street.jpg.
    const blob = await (await fetch('/demo-watercolor.jpg')).blob(),
      source = { blob, width: 900, height: 1200 },
      img = await imageAt('/street.jpg'),
      sample = photoSampler(img);
    const strokes = [0, 1, 2].map((j) => ({
      points: Array.from({ length: 48 }, (_, n) => {
        const x = 0.1 + n / 60,
          y = 0.29 + j * 0.2 + 0.1 * Math.sin(5 * x + j);
        return { x, y, speed: 0.5, ...sample.at(x, y) };
      }),
    }));
    const score = buildDeterministicScore(strokes, extractPhotoFeatures(img), 'neutral');
    return {
      photo: source,
      built: true,
      text: '',
      music: {
        source,
        strokes,
        score,
        field: sample.field,
        arrangement: { melody: true, harmony: true, ambient: true, tempo: 1, softness: 65 },
        duration: score.durationSec,
      },
    };
  })();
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
  app.innerHTML = `<header><strong>${i('sun')} 栖光</strong><span>${date(Date.now())}</span></header><h1>歇一会儿吧</h1><span class="intro">听一段小曲，等风吹过街角。</span>${sleeve('/demo-watercolor.jpg')}<div class="track"><div><strong>栖光内置 · 街角的风</strong><small id="preview">先试听，不记入时间线</small></div>${b(i('play') + '<span class="sr">试听</span>', 'preview', 'circle')}</div><p>拍照或选图，体验成曲与景深重绘</p>${entrances(home)}${nav('home')}`;
  fitLanding();
  let audio = new Audio(),
    busy = false;
  cleanup = () => {
    audio.onpause = audio.onplay = null;
    audio.pause();
  };
  function update() {
    $('[data-do=preview]').setAttribute('aria-label', audio.paused ? '试听街角的风' : '暂停试听');
    $('[data-do=preview]').innerHTML = i(audio.paused ? 'play' : 'pause') + '<span class="sr">试听</span>';
    $('#preview').textContent = audio.paused ? '先试听，不记入时间线' : '正在试听 · 不记入时间线';
  }
  audio.onpause = audio.onplay = update;
  actions.preview = async () => {
    if (busy) return;
    if (!audio.paused) return audio.pause();
    unlockAudio();busy = true;
    $('#preview').textContent = '正在准备试听';
    try {
      const item = await builtin();
      if (!item) return;
      const rev = version;
      if (!audio.src) {
        const file = await audioEngine.renderFrozenScoreToWav(item.music.score, item.music.arrangement);
        if (rev !== version) return;
        audio.src = url(file.blob);
      }
      await audio.play();
    } catch {
      if($('#preview'))$('#preview').textContent='点按再次试听';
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
    `<section class="pick">${img}</section><div class="memo">${emblem(m.mood)} ${mood(m)}　${esc(m.text)}</div><div class="choices">${b('<div class="glass">' + img + '</div><h3>照片成曲　›</h3>划过照片，听见琴音<br>画好后，点「演奏一次」', 'draw')}${b('<div class="stacked">' + img + '</div><h3>景深重绘　›</h3>让照片变成一幅画<br>画好后，轻拖看远近', 'art')}</div>${b('先仅记入时间线', 'only', 'wide')}`;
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
function studio(target, work, onState) {
  player = mountMusic({
    app: target,
    memory: m,
    photoUrl: url(m.photo.blob),
    work,
    settings: { ...settings, reduced: reduced() },
    bar: work ? (t) => '<div hidden>' + t + '</div>' : top,
    button: (t, _, attrs) => `<button ${attrs}>${t}</button>`,
    banner: '',
    goBack: back,
    onState,
    saveWork: (data) => {
      m.music = data;
      return save(() => finish('music'));
    },
  });
  cleanup = player.cleanup;
}
function draw() {
  page('draw', records.some((x) => x.id === m.id) ? () => review() : choose);
  studio(app);
}

async function repaint(item = null, preferred = '') {
  const previous = tab;
  const exit = records.some((x) => x.id === m.id) ? () => review(previous) : choose;
  page('wait', exit);
  const ctrl = new AbortController(),
    signal = ctrl.signal;
  cleanup = () => ctrl.abort();
  const show = (text, detail) =>
    (app.innerHTML =
      top('景深重绘') +
      `<section class="pick">${photo(url(item?.cover || m.photo.blob))}</section><div id="palette"></div><h2>${text}</h2><p>${detail}</p>${b('取消重绘', 'back', 'secondary')}`);
  const post = async (path, blob) => {
    const res = await fetch('/api/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'image/jpeg' },
      body: blob,
      signal,
    });
    if (!res.ok) throw Error();
    return res;
  };
  try {
    if (!item) {
      show('正在读取原照的光色', '原照会保留');
      const clean = await normalize(m.photo.blob, 1200, 450000),
        sampler = photoSampler(await imageAt(url(clean.blob)));
      signal.throwIfAborted();
      show('正在重绘', '新画会在这里出现，原照会保留');
      $('#palette').innerHTML = Array.from(
        { length: 6 },
        (_, n) =>
          `<span style="background:rgb(${sampler.at((n + 0.5) / 6, 0.5).rgb.map((c) => Math.round(c * 255))})"></span>`,
      ).join('');
      const res = await post(
        'repaint?' +
          new URLSearchParams({ mood: m.mood || 'neutral', preferred, previous: m.art?.style || '' }),
        clean.blob,
      );
      item = { cover: await res.blob(), style: res.headers.get('X-Art-Style') };
    }
    signal.throwIfAborted();
    show('正在分出远近层次', '重绘已完成，稍后可以轻拖查看');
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
    await save(() => finish('art'));
  } catch {
    if (signal.aborted) return;
    show(
      item ? '景深暂未就绪' : '没能完成重绘',
      item ? '新画已保留，可单独重试分层' : '原照还在，可以再试一次',
    );
    app.insertAdjacentHTML('beforeend', b(item ? '重试景深' : '重试重绘', 'retry', 'primary'));
    actions.retry = () => repaint(item, preferred);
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
  const lines = m.built
    ? streetWords
    : tab === 'art'
      ? artWords(w, depth && Math.abs(Number($('#mesh')?.dataset.parallax)) > 1, reduced())
      : musicWords(w).lines;
  return lines[choice(w)];
}
function copy() {
  if (tab === 'original') return '';
  const w = m[tab];
  return `<div class="copy"><strong>${w.hidden ? '' : caption()}</strong>${b('换一句', 'change')}${b(w.hidden ? '显示配文' : '隐藏配文', 'hide')}</div>`;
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
  const tabs = [m.music && ['music', '成曲'], m.art && ['art', '景深'], ['original', '原照']].filter(Boolean);
  const title = isReview
    ? '<div class="segments">' +
      tabs.map(([key, t]) => b(t, key, key === type ? 'selected' : '')).join('') +
      '</div>'
    : m.built
      ? '街角的风'
      : music
        ? '照片成曲'
        : '景深重绘';
  const meta = `<div class="meta">${photo(url(m.photo.blob))}${source(m)}<span>${direct ? '完成后自动记录' : '✓ 已记入时间线'}</span></div>`;
  const media = music
    ? `<div class="album">${isReview ? '' : sleeve(url(m.photo.blob), m.built ? null : m.music, m.text)}<div id="engine"></div></div><div id="hint">${direct ? '栖光内置 · 轻松聆听' : isReview ? '' : reduced() ? '按重播，听完整一曲' : '向右抽出唱片，或点按重播'}</div>${b(i('play') + (direct ? '播放' : isReview ? '重播' : '重播 ' + time(m.music.duration)), 'play', 'pill replay')}`
    : art
      ? `<div class="book">${photo(url(m.photo.blob), 'under')}<div class="paper"><div id="mesh">${photo(url(m.art.cover))}</div>${photo(url(m.photo.blob), 'original')}${b('↗', 'flip', 'fold')}</div></div><div class="controls">${b('静帧', 'angle', 'pill') + b('翻看原照', 'flip') + b(i('note') + ' 余韵', 'echo')}</div>`
      : photo(url(m.photo.blob), 'full');
  app.innerHTML =
    top(title, direct ? '' : b('···', 'more', 'more')) +
    media +
    (direct
      ? b('完成这一刻', 'complete', 'secondary') + '<small>完成后自动记录，中途退出不记录</small>'
      : (isReview ? meta : '') +
        copy() +
        (isReview
          ? (m.text ? `<aside>当时记下<p>${esc(m.text)}</p></aside>` : '') +
            (!m.built && !m.art ? b('＋ 也试试景深重绘', 'addArt', 'secondary') : '') +
            (!m.built && !m.music ? b('＋ 也把它做成曲', 'addMusic', 'secondary') : '') +
            (music ? '<small>重播不会新增记录</small>' : b('返回时间线', 'line', 'primary'))
          : `<footer>${meta}<div>${art ? b(i('brush') + ' 换一种画法', 'style') : b(i('download') + ' 导出作品', 'more')}${b('查看时间线 ›', 'line', 'outline')}</div></footer>`));
  for (const [key] of tabs) actions[key] = () => review(key);
  async function edit(prop) {
    const rev = version,
      record = m,
      work = record[tab],
      old = { alt: work.alt, hidden: work.hidden, captionIndex:work.captionIndex };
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
    if (version === rev) $('.copy').outerHTML = copy();
  }
  Object.assign(actions, {
    more,
    change: () => edit('alt'),
    hide: () => edit('hidden'),
    addArt: () => repaint(),
    addMusic: draw,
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
      btn = $('.replay');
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
      const label = String(playing) + time(clock) + (clock >= total - 0.05 ? 'end' : '');
      if (label === lastLabel) return;
      lastLabel = label;
      btn.innerHTML =
        i(playing ? 'pause' : 'play') +
        (playing ? '暂停' : clock >= total - 0.1 ? '重播' : '继续') +
        ' ' +
        time(clock) +
        ' / ' +
        time(total);
      album.classList.toggle('playing', playing);
      if (clock >= total - 0.05 && !playing) {
        album.classList.remove('out');
        $('#hint').textContent = '演奏结束';
      }
    });
    actions.play = () => {
      if(pending)return;
      lastLabel = null;
      started = true;
      album.classList.add('out');
      $('#hint').textContent = '只播放一次';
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
  const book = $('.book'),
    paper = $('.paper'),
    mesh = $('#mesh');
  const angle = $('[data-do=angle]');
  angle.disabled = true;
  let flipped = false,
    hold,
    timer,
    start,
    x = 0,
    y = 0,
    renderer,
    echo;
  function flip(v) {
    book.classList.toggle('flipped', v);
    $('.controls').classList.toggle('turned', v);
    $('.controls [data-do=flip]').textContent = v ? '翻回画页' : '翻看原照';
  }
  actions.flip = () => {
    flipped = !flipped;
    flip(flipped);
  };
  actions.angle = () => {
    x = x > 0 ? -1 : 1;
    depth?.render(x, 0);
  };
  const echoButton=$('[data-do=echo]')
  let waiting=false
  function echoState(label,pressed=false,loading=false){
    if(!echoButton.isConnected)return
    echoButton.setAttribute('aria-pressed',String(pressed))
    echoButton.setAttribute('aria-busy',String(loading))
    echoButton.setAttribute('aria-label','余韵 · '+label)
    echoButton.setAttribute('aria-live','polite')
    echoButton.disabled=loading
    echoButton.innerHTML=(label==='余韵'?i('note'):'')+label
  }
  echoState('余韵')
  actions.echo=async()=>{
    if(waiting)return
    if(echo&&!echo.paused){echo.pause();echoState('余韵');return}
    waiting=true;echoState('准备中',false,true);unlockAudio()
    try {
      const item=m.music?m:await builtin()
      if(!item||!book.isConnected)return
      if(!echo){
        const w=item.music
        const file=await audioEngine.renderFrozenScoreToWav(w.score,w.arrangement)
        if(!book.isConnected)return
        echo=new Audio(url(file.blob))
        echo.onpause=echo.onended=()=>echoState('余韵')
      }
      await echo.play()
      if(!book.isConnected){echo.pause();return}
      echoState('暂停',true)
    } catch {echoState('重试')}
    finally {waiting=false}
  }
  let origin;
  function tilt(e) {
    if (!depth || start || flipped || e.beta == null || e.gamma == null || reduced()) return;
    origin ??= [e.gamma, e.beta];
    const delta = (n) => Math.max(-1, Math.min(1, n / 15));
    depth.render(delta(e.gamma - origin[0]), delta(e.beta - origin[1]));
  }
  if (settings.tilt && !reduced()) window.addEventListener('deviceorientation', tilt);
  cleanup = () => {
    window.removeEventListener('deviceorientation', tilt);
    clearTimeout(timer);
    renderer?.dispose();
    echo?.pause();
  };
  paper.oncontextmenu = (e) => e.preventDefault();
  paper.onpointerdown = (e) => {
    if (e.clientX < 24 || e.target.closest('button') || flipped) return;
    paper.setPointerCapture(e.pointerId);
    start = [e.clientX, e.clientY, x, y];
    timer = setTimeout(() => {
      hold = true;
      flip(true);
    }, 450);
  };
  paper.onpointermove = (e) => {
    if (!start || hold) return;
    const dx = e.clientX - start[0],
      dy = e.clientY - start[1];
    if (Math.hypot(dx, dy) > 5) clearTimeout(timer);
    if (reduced() || angle.disabled) return;
    const clamp = (n) => Math.max(-1, Math.min(1, n));
    x = clamp(start[2] + dx / 95);
    y = clamp(start[3] + dy / 95);
    depth?.render(x, y);
  };
  paper.onpointerup = paper.onpointercancel = () => {
    clearTimeout(timer);
    if (hold) flip(false);
    hold = start = null;
  };
  try {
    renderer = createDepth();
    const projection = await renderer.prepare(unpack(m.art.depth));
    if (!book.isConnected) return;
    depth = renderer;
    mesh.replaceChildren(renderer.canvas);
    mesh.dataset.parallax = projection.relative[0];
    if (Math.abs(projection.relative[0]) > 1) {
      angle.disabled = false;
      angle.textContent = reduced() ? '切换视角' : '↔ 轻拖看远近';
      $('.copy strong').innerHTML = m.art.hidden ? '' : caption();
    }
  } catch {
    if (book.isConnected) toast('当前设备暂用静帧显示');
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
        ['全部', '成曲', '景深', '内置'].map((t, j) => [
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
  const label={music:'成曲',art:'景深',built:'内置'}[filter]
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
      `<time>${hm(x.created)}</time><div class="thumb ${x.music ? 'vinyl' : ''}">${photo(url(x.art?.cover || x.photo.blob))}</div><div><strong>${x.built ? i('sun') + ' 街角的风' : emblem(x.mood) + (mood(x) || '我的照片')}</strong><small>${x.built ? '栖光内置' : esc(x.text)}</small><small>${x.music ? '<span class="duration"><svg viewBox="0 0 34 16" aria-hidden="true"><path stroke="currentColor" stroke-linecap="round" stroke-width="2" d="M2 7v2m4-5v8m4-10v12m4-9v6m4-8v10m4-7v4m4-6v8m4-5v2"/></svg>' + time(x.music.duration) + '</span>' : ''}${x.art ? '<span class="depth-tag">' + i('layers') + ' 景深</span>' : ''}</small></div>`,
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
        '照片与随笔保存在本机浏览器。选择重绘时会把去除元数据的图像与可选心情交由网关处理。随笔不会随作品导出。',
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
