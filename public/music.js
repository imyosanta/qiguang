import { audioEngine } from './audio.js';
import { extractPhotoFeatures, buildDeterministicScore } from './music-engine.js';
import { clamp, imageAt, jpeg, photoSampler } from './photo.js';
import { createSilk } from './silk.js';
import { getMusicProfile } from './icons.js';
import { icon, iconButton, fmtTime, sheet, confirmSheet, toast } from './ui.js';

const defaultArrangement = { melody: true, harmony: true, ambient: true, tempo: 1, softness: 65 };
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

function exportFrame(canvas) {
  // A synchronous read keeps offline frames independent of the display compositor.
  const encoded = canvas.toDataURL('image/jpeg', 0.83).split(',')[1];
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function notesFor(score, strokes, arrangement) {
  const notes = [];
  const points = strokes.flatMap((stroke) => stroke.points);
  for (const ev of score.events) {
    const point = points[Math.min(points.length - 1, Math.floor(ev.ratio * points.length))];
    const time = Math.max(0.005, ev.timeSec / arrangement.tempo);
    const push = (kind, delta, voice = 0, duration = ev.duration, velocity = ev.velocity) =>
      notes.push({ kind, time: time + delta, group: ev.index, voice, duration, velocity, point });
    if (arrangement.melody && ev.melody) {
      push('piano', ev.melodyDelaySec / arrangement.tempo);
      if (ev.sparkleFreq > 0)
        push('piano', (ev.melodyDelaySec + 0.045) / arrangement.tempo, 1, ev.duration, ev.velocity * 0.52);
    }
    if (arrangement.harmony) {
      if (ev.harmony)
        ev.chordFreqs.forEach((_, index) =>
          push('roll', (index * ev.chordRollSec) / arrangement.tempo, index, ev.duration, ev.innerVelocity),
        );
      if (ev.cello)
        ev.celloFreqs.forEach((_, index) =>
          push('cello', index * 0.04, index, ev.celloDuration / arrangement.tempo, index ? 0.46 : 0.62),
        );
    }
  }
  return notes.sort((a, b) => a.time - b.time);
}

// Match the visible cover crop, without altering the samples used for sound.
function photoLight(photo, sampler) {
  const scale = 1.08 * Math.max(300 / photo.width, 400 / photo.height);
  const at = (x, y) => sampler.at(.5 + (x - 150) / (photo.width * scale), .5 + (y - 200) / (photo.height * scale));

  // Extract highlights before defocus. The wider exposure map suppresses
  // flat bright areas (sky) while retaining small windows and reflections.
  const bloom = document.createElement('canvas');
  bloom.className = 'photo-bloom';
  bloom.setAttribute('aria-hidden', 'true');
  const w = 300, h = 400;
  bloom.width = w;
  bloom.height = h;
  const context = bloom.getContext('2d', {willReadFrequently: true});
  const width = photo.width * scale, height = photo.height * scale;
  context.drawImage(photo, (w - width) / 2, (h - height) / 2, width, height);
  const highlights = context.getImageData(0, 0, w, h);
  const pixels = highlights.data;
  const small = document.createElement('canvas');
  small.width = 15;
  small.height = 20;
  const low = small.getContext('2d');
  low.imageSmoothingQuality = 'high';
  low.drawImage(bloom, 0, 0, small.width, small.height);
  context.drawImage(small, 0, 0, w, h);
  const exposure = context.getImageData(0, 0, w, h).data;
  // Compare like with like so a flat blue sky doesn't outshine white snow.
  const intensity = (data, i) => {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    return .75 * (.21 * r + .72 * g + .07 * b) + .25 * Math.max(r, g, b);
  };
  const light = (x, y) => {
    const i = 4 * (clamp(y, 0, h - 1) * w + clamp(x, 0, w - 1));
    return intensity(exposure, i);
  };
  for (let i = 0; i < pixels.length; i += 4) {
    const peak = intensity(pixels, i);
    // Check the brighter side of edges to avoid a white outline along the skyline.
    const x = (i / 4) % w, y = Math.floor(i / (4 * w));
    const nearby = Math.max(light(x, y), light(x - 16, y), light(x + 16, y), light(x, y - 16), light(x, y + 16));
    const strength = clamp((peak - 65) / 120) * clamp((peak - nearby - 8) / 110) * .68;
    for (let k = i; k < i + 3; k++) pixels[k] *= strength;
  }
  context.putImageData(highlights, 0, 0);

  // Combine a narrow luminous core and a wider halo from the same pixels.
  for (const [size, amount] of [[60, .68], [21, .68], [9, .32]]) {
    small.width = size;
    small.height = size * 4 / 3;
    low.imageSmoothingQuality = 'high';
    low.drawImage(bloom, 0, 0, small.width, small.height);
    context.globalCompositeOperation = 'lighter';
    context.globalAlpha = amount;
    context.drawImage(small, 0, 0, w, h);
  }

  // A single luminous tint per stroke, averaged around the touch-down point.
  const colors = new WeakMap();
  function inkFor(start) {
    if (colors.has(start)) return colors.get(start);
    const rgb = [0, 0, 0];
    for (const dx of [-5, 0, 5]) {
      for (const dy of [-5, 0, 5]) {
        const sample = at(start.x * 300 + dx, start.y * 400 + dy);
        for (let k = 0; k < 3; k++) rgb[k] += sample.rgb[k] / 9;
      }
    }
    const peak = Math.max(...rgb);
    const channels = rgb.map(v => Math.round(255 * (1 - .68 * (peak - v) / Math.max(.22, peak))));
    const color = 'rgb(' + channels.join(',') + ')';
    colors.set(start, color);
    return color;
  }
  return {bloom, inkFor};
}

// Build a staff in 300 × 400 stage coordinates. Equal-distance samples keep
// the staff smooth even when a phone sends irregular batches of touch events.
function staffGeometry(points, fade = true) {
  const first = points[0];
  const samples = [{ x: first.x * 300, y: first.y * 400, index: 0 }];
  let distance = 0, next = 3;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const dx = (b.x - a.x) * 300, dy = (b.y - a.y) * 400;
    const length = Math.hypot(dx, dy);
    for (; next <= distance + length; next += 3) {
      const t = (next - distance) / length;
      samples.push({ x: a.x * 300 + dx * t, y: a.y * 400 + dy * t, index: i - 1 + t });
    }
    distance += length;
  }
  const end = points.at(-1);
  samples.push({ x: end.x * 300, y: end.y * 400, index: points.length - 1 });
  const last = samples.length - 1;
  for (let pass = 0; pass < 3; pass++) {
    let previous = samples[0];
    for (let j = 1; j < last; j++) {
      const p = samples[j], after = samples[j + 1];
      samples[j] = { x: (previous.x + 2 * p.x + after.x) / 4, y: (previous.y + 2 * p.y + after.y) / 4, index: p.index };
      previous = p;
    }
  }
  // Narrow the staff through tight turns instead of letting the rails spike.
  for (let j = 0; j <= last; j++) {
    const left = Math.max(0, j - 4), right = Math.min(last, j + 4);
    const a = samples[left], b = samples[right], p = samples[j];
    const dx = b.x - a.x, dy = b.y - a.y;
    p.angle = Math.atan2(dy, dx);
    // Keep all five lines at full spacing through the final partial sample.
    p.width = right === last ? 1 : Math.min(1, Math.hypot(dx, dy) / ((right - left) * 3));
  }
  // Distance along the curve, not screen position, determines the fade.
  // Keep a faint trace beyond the tail and batch those older rails together.
  const tail = fade ? 150 : 0;
  const opacity = j => tail ? .45 + .55 * Math.max(0, 1 - (last - j) / tail) ** 2 : 1;
  const rails = [];
  // Anchor section boundaries to the start so joins stay put as the pen moves.
  const split = fade ? Math.max(0, Math.floor((last - tail) / 6) * 6) : last;
  for (let start = 0; start < last;) {
    const stop = start < split ? split : Math.min(last, start + 6);
    rails.push({path: new Path2D(), stop, alpha: opacity((start + stop) / 2)});
    start = stop;
  }
  for (let line = -2; line <= 2; line++) {
    let section = 0;
    for (let j = 0; j <= last; j++) {
      const p = samples[j];
      const taper = Math.min(1, (j + 1) / 6);
      const offset = line * 4 * p.width * taper;
      const x = p.x - offset * Math.sin(p.angle), y = p.y + offset * Math.cos(p.angle);
      if (j) rails[section].path.lineTo(x, y);
      else rails[section].path.moveTo(x, y);
      if (j === rails[section].stop && j < last) rails[++section].path.moveTo(x, y);
    }
  }
  return {rails, samples, opacity};
}

const clef = new Path2D('M -1 5 C -7 0 1 -4 4 0 C 9 8 -4 13 -6 5 C -9 -3 7 -6 2 -16 C -1 -13 -2 -10 -1 -5 L 2 12 Q 2 17 -2 16 Q -5 15 -3 13');
const flag = new Path2D('M0 0 Q1 3 4 5 Q7 8 4 13 Q5 8 2 7 L0 6Z');

// Reserve room for glyphs even when a stroke curls back across itself.
function reserveNote(occupied, p) {
  const col = Math.floor(p.x / 21), row = Math.floor(p.y / 21);
  for (let x = col - 1; x <= col + 1; x++) {
    for (let y = row - 1; y <= row + 1; y++) {
      const other = occupied.get(y * 32 + x);
      if (other && Math.hypot(p.x - other.x, p.y - other.y) < 21) return false;
    }
  }
  occupied.set(row * 32 + col, p);
  return true;
}

function drawStaff(ctx, geometry, ink, pitchAt, occupied) {
  const {rails, samples, opacity} = geometry;
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.strokeStyle = ctx.fillStyle = ink;
  ctx.shadowColor = ink;
  ctx.shadowBlur = 7;
  ctx.lineWidth = 2;
  for (const {path, alpha, stop} of rails) {
    ctx.lineCap = stop === samples.length - 1 ? 'butt' : 'round';
    ctx.globalAlpha = .13 * alpha;
    ctx.stroke(path);
  }
  // A small neutral shadow keeps the fine lines visible over bright skies.
  ctx.shadowColor = 'rgba(16,28,46,.8)';
  ctx.shadowBlur = 2;
  ctx.lineWidth = .78;
  for (const {path, alpha, stop} of rails) {
    ctx.lineCap = stop === samples.length - 1 ? 'butt' : 'round';
    ctx.globalAlpha = .73 * alpha;
    ctx.stroke(path);
  }
  ctx.lineCap = 'round';
  const showClef = samples.length > 22 && samples[8].width > .88 && reserveNote(occupied, samples[8]);
  if (showClef) {
    const p = samples[8];
    ctx.save();
    ctx.globalAlpha = opacity(8);
    ctx.translate(p.x, p.y);
    ctx.rotate(p.angle);
    ctx.lineWidth = 1.55;
    ctx.stroke(clef);
    ctx.beginPath();
    ctx.arc(-2.5, 13.7, 1.65, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  for (let j = showClef ? 17 : 7; j < samples.length - 3; j += 10) {
    const p = samples[j];
    if (p.width < .82 || !reserveNote(occupied, p)) continue;
    const pitch = pitchAt(p);
    const y = (4 - pitch) * 2;
    ctx.save();
    ctx.globalAlpha = opacity(j);
    ctx.translate(p.x, p.y);
    ctx.rotate(p.angle);
    ctx.translate(0, y);
    if (y < 0) ctx.rotate(Math.PI);
    ctx.beginPath();
    ctx.ellipse(0, 0, 3.45, 2.28, -.38, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 1.22;
    ctx.beginPath();
    ctx.moveTo(2.78, -.7);
    ctx.lineTo(2.78, -15);
    ctx.stroke();
    if (j % 4 < 2) {
      ctx.translate(2.78, -15);
      if (y < 0) ctx.scale(-1, 1);
      ctx.fill(flag);
    }
    ctx.restore();
  }
  ctx.restore();
}

// The guide paints only on the preview canvas. It never creates input or audio.
function gesturePreview(ctx, canvas, ink) {
  const pointAt = t => ({x: .19 + .59 * t, y: .53 - .09 * Math.sin(t * 1.75 * Math.PI) - .08 * t});
  const points = Array.from({length: 65}, (_, j) => pointAt(j / 64));
  const hand = new Path2D('M -3 14 L -3 0 C -3 -4 3 -4 3 0 L 3 9 Q 6 6 9 10 Q 13 8 15 12 Q 21 10 21 17 L 20 26 L 17 33 L 2 33 L -9 20 Q -13 14 -8 14 L -3 18 Z');
  const demo = staffGeometry(points, false);
  let request;
  const start = performance.now() + 1350;
  function frame(now) {
    const t = now - start;
    if (t >= 0) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (t >= 3000) {
        canvas.style.opacity = '';
        return;
      }
      const f = clamp((t - 350) / 1950);
      const tip = pointAt(f * f * (3 - 2 * f));
      const x = tip.x * 300, y = tip.y * 400;
      canvas.style.opacity = String(Math.min(1, t / 300, (3000 - t) / 500));
      ctx.save();
      ctx.scale(canvas.width / 300, canvas.height / 400);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, x, 400);
      ctx.clip();
      drawStaff(ctx, demo, ink, p => 2 + Math.round(4 * (.62 - p.y / 400) / .25), new Map());
      ctx.restore();
      ctx.translate(x, y);
      ctx.shadowColor = 'rgba(10,26,46,.55)';
      ctx.shadowBlur = 5;
      ctx.strokeStyle = 'white';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(0, 0, 10 + 3 * Math.sin(f * Math.PI), 0, Math.PI * 2);
      ctx.stroke();
      ctx.rotate(-.32);
      ctx.fillStyle = 'rgba(255,255,255,.96)';
      ctx.fill(hand);
      ctx.restore();
    }
    request = requestAnimationFrame(frame);
  }
  request = requestAnimationFrame(frame);
  return () => {
    cancelAnimationFrame(request);
    canvas.style.opacity = '';
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  };
}

export function mountMusic({
  app,
  memory,
  photoUrl,
  work,
  presetAudioUrl,
  settings,
  example,
  bar,
  button,
  banner,
  goBack,
  showSource,
  prepare,
  saveWork,
  onState = () => {},
}) {
  const mood = getMusicProfile(memory.mood).id;
  app.innerHTML = `<main class="screen studio music">${bar('<span class="segments" role="group" aria-label="画面切换"><button data-mode="photo" aria-pressed="true">原照</button><button data-mode="silk" aria-pressed="false" disabled>声画</button></span>', work ? iconButton('gallery', '查看来源', 'data-source') : iconButton('volume', '静音', 'data-mute'))}${banner}
  <div class="studio-content"><div class="stage" data-stage><img class="photo-layer" src="${photoUrl}" alt="成曲原照" draggable="false"><canvas class="trace" aria-hidden="true"></canvas></div>
  <div class="studio-caption"><span data-hint>沿照片画一笔</span><button class="text-button" data-reset hidden>重划</button></div>
  <div class="seek"><span data-elapsed>0:00</span><input type="range" min="0" max="1000" value="0" aria-label="播放进度" disabled><span data-duration>0:00</span></div>
  <div class="stroke-panel" data-strokes></div>
  <div class="studio-tools row">${iconButton('play', '播放', 'data-play disabled')}${iconButton('undo', '撤销末笔', 'data-undo disabled')}${iconButton('redo', '重做', 'data-redo disabled')}<span class="grow"></span>
  ${work ? iconButton('volume', '静音', 'data-mute') : ''}${iconButton('tune', '编曲', 'data-arrange disabled')}</div>
  <div class="studio-footer split">${example ? button('退出示例', null, 'data-exit', 'soft compact') : button(work ? '另存作品' : '保存作品', null, 'data-save disabled', 'soft compact')}${example ? '' : button('导出有声视频', 'download', 'data-export disabled', 'compact')}</div>
  </div></main>`;
  const root = app.querySelector('.music');
  const get = (sel) => root.querySelector(sel);
  const stage = get('[data-stage]'),
    image = get('.photo-layer'),
    trace = get('.trace'),
    ctx = trace.getContext('2d');
  const staffCache = new WeakMap();
  let clearGuide;
  const seek = get('.seek input'),
    media = new Audio();
  media.preload = 'auto';
  const source = work?.source || memory.photo;
  stage.style.setProperty('--photo-aspect', String(source.width / source.height));
  const sourceUrl = work?.source ? URL.createObjectURL(work.source.blob) : null;
  if (sourceUrl) image.src = sourceUrl;
  let alive = true,
    engine = null,
    engineError = false,
    arrangement = { ...defaultArrangement, ...work?.arrangement };
  let strokes = structuredClone(work?.strokes || []),
    redo = [],
    score = work?.score || null,
    field = work?.field || null;
  let inkFor = null,
    sampler = null,
    features = null,
    mode = score ? 'silk' : 'photo',
    drawing = null,
    replaceIndex = -1,
    clock = 0;
  let currentInput = null,
    audioUrl = null,
    audioTask = null,
    renderAudioVersion = 0,
    raf = 0,
    mute = !settings.sound,
    playing = false,
    wantsResume = false;
  let dragHead = false,
    priorPlay = false,
    pendingSeek = null,
    saving = false,
    exporting = false,
    lastArtSecond = -1;
  let previewVersion = 0,
    exportAbort = null;
  let penButtons = [],
    penEnds = [],
    currentPen = null;
  if (!work) {
    get('.studio-tools').append(get('[data-reset]'));
    get('.studio-footer').prepend(get('[data-play]'));
    get('.studio-footer').insertAdjacentHTML('afterend', '<small>不用听完，点「完成这一刻」就会记录</small>');
  }
  const resize = new ResizeObserver(() => {
    const bounds = stage.getBoundingClientRect();
    const ratio = Math.min(2, devicePixelRatio);
    trace.width = Math.max(1, Math.round(bounds.width * ratio));
    trace.height = Math.max(1, Math.round(bounds.height * ratio));
    paint();
  });
  resize.observe(stage);

  function setHint(text) {
    get('[data-hint]').textContent = text;
  }
  function duration() {
    return score ? score.durationSec / arrangement.tempo : 0;
  }
  function buildInput() {
    currentInput =
      score && field
        ? {
            field,
            strokes,
            notes: notesFor(score, strokes, arrangement),
            duration: duration(),
            seed: score.seed,
          }
        : null;
  }
  function sync() {
    const has = Boolean(score);
    get('[data-mode="silk"]').disabled = !has || engineError;
    for (const element of root.querySelectorAll('[data-mode]'))
      element.setAttribute('aria-pressed', String(element.dataset.mode === mode));
    image.classList.toggle('concealed', mode === 'silk' && !drawing && !engineError);
    seek.disabled = !has;
    get('[data-reset]').hidden = !strokes.length;
    get('[data-play]').disabled = !has;
    get('[data-play]').classList.add('play-button');

    get('[data-play]').setAttribute('aria-label', playing ? '暂停' : '播放');
    get('[data-mute]').innerHTML = icon(mute ? 'mute' : 'volume');
    get('[data-mute]').setAttribute('aria-label', mute ? '开启监听' : '静音');
    get('[data-undo]').disabled = !strokes.length || Boolean(drawing);
    get('[data-redo]').disabled = !redo.length || Boolean(drawing);
    get('[data-arrange]').disabled = !has;
    if (!example) {
      get('[data-save]').disabled = !has || saving;
      get('[data-export]').disabled = !has || exporting || engineError;
    }
    get('[data-duration]').textContent = fmtTime(duration());
    get('[data-play]').innerHTML =
      icon(playing ? 'pause' : 'play') +
      (playing ? '暂停' : clock > 0 && clock < duration() - 0.1 ? '继续演奏' : '演奏一次');
    get('[data-save]').textContent = '完成这一刻';
    get('[data-undo]').innerHTML = icon('undo') + '撤销';
    get('[data-arrange]').innerHTML = icon('tune') + '编曲';
    get('[data-reset]').textContent = '重划';
    get('[data-hint]').textContent = drawing
      ? '抬手，留下这一笔'
      : playing
        ? '只演奏一次'
        : score
          ? '已画 ' + strokes.length + ' 笔 · ' + (clock >= duration() - 0.08 ? '演奏结束' : '待演奏')
          : '沿照片画一笔';
    head();
  }
  function head() {
    const progress = duration() ? clock / duration() : 0;
    onState({ playing, clock, total: duration() });
    seek.value = String(Math.round(progress * 1000));
    get('[data-elapsed]').textContent = fmtTime(clock);
    const index = penEnds.findIndex((end) => progress < end);
    const pen = penButtons[index < 0 ? penButtons.length - 1 : index];
    if (pen !== currentPen) {
      currentPen?.removeAttribute('aria-current');
      pen?.setAttribute('aria-current', 'true');
      currentPen = pen;
    }
  }
  function paint() {
    ctx.clearRect(0, 0, trace.width, trace.height);
    if (!drawing && mode === 'silk') return;
    const list = strokes.map((stroke, i) => (i === replaceIndex && drawing ? drawing : stroke));
    if (drawing && replaceIndex < 0) list.push(drawing);
    const occupied = new Map();
    if (!work) for (const {points} of list) {
      reserveNote(occupied, {x: points[0].x * 300, y: points[0].y * 400});
    }
    const melody = score?.events.filter(event => event.melody);
    for (const [index, stroke] of list.entries()) {
      const currentStroke = stroke === drawing;
      if (!work) {
        const {points} = stroke;
        const ink = inkFor(points[0]);
        const geometry = staffCache.get(stroke) || staffGeometry(points);
        if (!currentStroke) staffCache.set(stroke, geometry);
        const from = penEnds[index - 1] || 0;
        const to = penEnds[index] || 1;
        // Sketch with the finger's height, then sample the generated melody
        // using the same point-to-time mapping as playback.
        const pitchAt = p => {
          if (currentStroke || !melody?.length) return Math.round(8 * (1 - p.y / 400));
          const ratio = from + (to - from) * p.index / points.length;
          const note = melody.find(event => event.ratio >= ratio) || melody.at(-1);
          return clamp(note.scaleIdx, 0, 8);
        };
        ctx.save();
        ctx.scale(trace.width / 300, trace.height / 400);
        drawStaff(ctx, geometry, ink, pitchAt, occupied);
        if (currentStroke) {
          const end = points.at(-1);
          ctx.shadowColor = ctx.fillStyle = ink;
          ctx.shadowBlur = 10;
          ctx.beginPath();
          ctx.arc(end.x * 300, end.y * 400, 3, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
        continue;
      }
      for (let i = 0; i < stroke.points.length; i++) {
        const p = stroke.points[i],
          a = stroke.points[Math.max(0, i - 1)],
          c = p.rgb.map((v) => Math.round((v * 0.68 + 0.32) * 255));
        ctx.lineWidth = (currentStroke ? 3 : 2) * Math.max(1, trace.width / 500);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = `rgba(${c.join(',')},${currentStroke ? 0.96 : index === replaceIndex ? 0.46 : 0.95})`;
        ctx.shadowColor = `rgb(${c.join(',')})`;
        ctx.shadowBlur = currentStroke ? 8 : 3;
        ctx.beginPath();
        ctx.moveTo(a.x * trace.width, a.y * trace.height);
        ctx.lineTo(p.x * trace.width + 0.1, p.y * trace.height + 0.1);
        if (p.lum > 0.52) {
          ctx.save();
          ctx.shadowBlur = 0;
          ctx.strokeStyle = 'rgba(31,20,12,.55)';
          ctx.lineWidth += 2;
          ctx.stroke();
          ctx.restore();
        }
        ctx.stroke();
      }
    }
    if (!work)
      list.forEach((s, j) => {
        const pt = s.points[0],
          r = trace.width * 0.027,
          x = pt.x * trace.width,
          y = pt.y * trace.height;
        ctx.fillStyle = 'rgba(22,46,75,.72)';
        ctx.strokeStyle = 'rgba(255,255,255,.78)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#fff';
        ctx.font = 'bold ' + r * 1.3 + 'px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(j + 1, x, y);
      });
    ctx.shadowBlur = 0;
  }
  function strokePanel() {
    const area = get('[data-strokes]');
    area.innerHTML = strokes
      .map((_, i) => `<button aria-pressed="${i === replaceIndex}" data-pen="${i}">第 ${i + 1} 笔</button>`)
      .join('');
    penButtons = [...area.querySelectorAll('button')];
    // Score events sample the flattened points by their position in the track.
    const total = strokes.reduce((count, stroke) => count + stroke.points.length, 0);
    let points = 0;
    penEnds = strokes.map((stroke) => (points += stroke.points.length) / total);
    for (const el of penButtons)
      el.onclick = () => {
        pause();
        if (replaceIndex === Number(el.dataset.pen)) {
          cancelReplacement();
          return;
        }
        replaceIndex = Number(el.dataset.pen);
        mode = 'photo';
        setHint(`重画第 ${replaceIndex + 1} 笔 · 再点此笔可取消`);
        strokePanel();
        sync();
        paint();
      };
  }
  function ensureEngine() {
    if (!engine) {
      try {
        engine = createSilk();
        engine.canvas.className = 'silk';
        engine.canvas.setAttribute('aria-label', '丝绸艺术');
        stage.prepend(engine.canvas);
      } catch {
        engineError = true;
        setHint('此浏览器暂不支持丝绸画面');
        sync();
      }
    }
    return engine;
  }
  function redraw(time = clock, limit = Infinity) {
    if (!currentInput || !ensureEngine()) return true;
    const done = engine.render(time, limit);
    if (done && Math.floor(time) !== lastArtSecond) {
      const { yMean, hi, clip, step, hash } = engine.metrics();
      lastArtSecond = Math.floor(time);
      stage.dataset.silk = JSON.stringify({ yMean, hi, clip, step, hash });
    }
    return done;
  }
  function prepareView() {
    buildInput();
    if (!currentInput || !ensureEngine()) return;
    lastArtSecond = -1;
    engine.prepare(currentInput);
    redraw(0);
  }

  function invalidateAudio() {
    renderAudioVersion++;
    media.pause();
    media.removeAttribute('src');
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    audioUrl = null;
    audioTask = null;
  }
  function usePresetAudio() {
    if (!presetAudioUrl || score !== work.score ||
        !Object.entries(defaultArrangement).every(([key, value]) => arrangement[key] === value)) return false;
    if (media.getAttribute('src') !== presetAudioUrl) media.src = presetAudioUrl;
    else if (media.error) media.load();
    media.muted = mute;
    return true;
  }
  function audioForSnapshot() {
    if (!audioTask) {
      const version = renderAudioVersion;
      audioTask = audioEngine
        .renderFrozenScoreToWav(score, arrangement)
        .then((file) => {
          if (!alive || version !== renderAudioVersion) return null;
          audioUrl = URL.createObjectURL(file.blob);
          media.src = audioUrl;
          media.muted = mute;
          return file;
        })
        .catch((error) => {
          if (version === renderAudioVersion) audioTask = null;
          throw error;
        });
    }
    return audioTask;
  }

  function loop() {
    raf = 0;
    if (!alive) return;
    let redrawNext = false;
    if (playing) {
      clock = Math.min(duration(), media.currentTime);
      head();
      if (mode === 'silk') redrawNext = !redraw(clock, 14);
    }
    if (pendingSeek !== null && !playing) {
      if (redraw(pendingSeek, 60)) {
        pendingSeek = null;
        if (wantsResume) {
          wantsResume = false;
          play();
        }
      } else redrawNext = true;
    }
    if (playing || redrawNext) schedule();
  }
  function schedule() {
    if (!raf) raf = requestAnimationFrame(loop);
  }
  async function play() {
    if (!score || playing || !alive) return;
    if (!work) prepare?.({strokes,score,arrangement});
    onState({ preparing: true, clock, total: duration() });
    const checkpoint = ++previewVersion;
    if (clock >= duration() - 0.08) {
      clock = 0;
      if (engine) redraw(0);
    }
    try {
      if (!usePresetAudio()) {
        audioEngine.ensureContext(mood);
        setHint('正在准备演奏');
        const rendered = await audioForSnapshot();
        if (!rendered || !alive || checkpoint !== previewVersion) return;
      }
      media.currentTime = clock;
      if (!settings.reduced && !engineError) mode = 'silk';
      await media.play();
      if (!alive || checkpoint !== previewVersion) {
        media.pause();
        return;
      }
      playing = true;
      setHint('正在演奏');
      sync();
      paint();
      schedule();
    } catch {
      if (alive && checkpoint === previewVersion) {
        setHint('点击播放以重试声音');
        onState({ failed: true, clock, total: duration() });
      }
    }
  }
  function pause() {
    previewVersion++;
    wantsResume = false;
    if (playing) clock = Math.min(duration(), media.currentTime);
    playing = false;
    media.pause();
    if (score) setHint('可继续落笔');
    sync();
  }
  media.onended = () => {
    if (alive) {
      pause();
      setHint('演奏结束');
    }
  };

  function rebuild(keepPlace = false) {
    const ratio = keepPlace && duration() ? clock / duration() : 0;
    pause();
    invalidateAudio();
    score = strokes.length ? buildDeterministicScore(strokes, features, mood) : null;
    clock = duration() * ratio;
    pendingSeek = null;
    if (score) {
      prepareView();
      mode = 'photo';
      if (clock) pendingSeek = clock;
    } else {
      mode = 'photo';
      currentInput = null;
    }
    setHint(score ? '可继续落笔' : '沿照片画一笔');
    strokePanel();
    sync();
    paint();
    schedule();
  }
  function cancelReplacement() {
    replaceIndex = -1;
    mode = score ? 'silk' : 'photo';
    setHint('可继续落笔');
    strokePanel();
    sync();
    paint();
  }

  let lastSound = 0;
  function addPoint(event) {
    const area = stage.getBoundingClientRect();
    const x = clamp((event.clientX - area.left) / area.width),
      y = clamp((event.clientY - area.top) / area.height);
    const previous = drawing.points.at(-1);
    if (previous && Math.hypot(x - previous.x, y - previous.y) < 0.0025) return;
    const now = performance.now();
    const speed = previous
      ? (Math.hypot(x - previous.x, y - previous.y) * 1000) / Math.max(8, now - previous.at)
      : 0;
    const sampled = sampler.at(x, y);
    drawing.points.push({ x, y, at: now, speed, ...sampled });
    if (!mute && (!previous || now - lastSound > Math.max(90, 190 - speed * 40))) {
      lastSound = now;
      audioEngine.setMuted(false);
      audioEngine.playStrokeSample(x, y, sampled.lum, mood, sampled.edge);
    }
  }
  stage.addEventListener('pointerdown', (event) => {
    if (work || event.clientX < 24 || !sampler || drawing || event.button > 0 || exporting) return;
    event.preventDefault();
    clearGuide?.();
    clearGuide = null;
    pause();
    mode = 'photo';
    drawing = { id: event.pointerId, points: [] };
    stage.setPointerCapture(event.pointerId);
    addPoint(event);
    sync();
    paint();
  });
  stage.addEventListener('pointermove', (event) => {
    if (drawing?.id !== event.pointerId) return;
    for (const point of event.getCoalescedEvents?.() || [event]) addPoint(point);
    paint();
  });
  stage.addEventListener('pointerup', (event) => {
    if (drawing?.id !== event.pointerId) return;
    addPoint(event);
    const stroke = { points: drawing.points.map(({ at, ...p }) => p) };
    if (replaceIndex < 0) strokes = [...strokes, stroke];
    else strokes = strokes.map((item, i) => (i === replaceIndex ? stroke : item));
    redo = [];
    drawing = null;
    replaceIndex = -1;
    rebuild();
  });
  stage.addEventListener('pointercancel', () => {
    drawing = null;
    sync();
    paint();
  });
  seek.addEventListener('pointerdown', () => {
    priorPlay = playing;
    dragHead = true;
    pause();
  });
  seek.addEventListener('input', () => {
    const desired = (Number(seek.value) / 1000) * duration();
    if (!dragHead) {
      priorPlay = playing;
      pause();
    }
    clock = desired;
    if (media.src) media.currentTime = clock;
    pendingSeek = clock;
    if (!dragHead) wantsResume = priorPlay;
    head();
    schedule();
  });
  function stopSeek() {
    if (dragHead) {
      dragHead = false;
      wantsResume = priorPlay;
      if (wantsResume && pendingSeek === null) {
        wantsResume = false;
        play();
      }
    }
  }
  for (const name of ['pointerup', 'pointercancel', 'change']) seek.addEventListener(name, stopSeek);

  for (const el of root.querySelectorAll('[data-mode]'))
    el.onclick = () => {
      mode = el.dataset.mode;
      if (mode === 'silk' && currentInput) {
        pendingSeek = clock;
        schedule();
      }
      sync();
      paint();
    };
  get('[data-play]').onclick = () => (playing ? pause() : play());
  get('[data-mute]').onclick = () => {
    mute = !mute;
    media.muted = mute;
    audioEngine.setMuted(mute);
    sync();
  };
  get('[data-undo]').onclick = () => {
    redo.push(strokes.at(-1));
    strokes = strokes.slice(0, -1);
    replaceIndex = -1;
    rebuild();
  };
  get('[data-redo]').onclick = () => {
    strokes = [...strokes, redo.pop()];
    rebuild();
  };
  get('[data-reset]').onclick = async () => {
    pause();
    if (!(await confirmSheet('重新落笔？', '会移除本次画布上的所有笔画。', '重新落笔'))) return;
    strokes = [];
    redo = [];
    replaceIndex = -1;
    rebuild();
  };
  get('[data-source]')?.addEventListener('click', showSource);
  get('[data-exit]')?.addEventListener('click', goBack);

  get('[data-arrange]').onclick = () => {
    const original = { ...arrangement };
    const proposed = { ...arrangement };
    let applied = false,
      timer;
    function apply(value) {
      const fraction = duration() ? clock / duration() : 0,
        wasPlaying = playing;
      pause();
      arrangement = { ...value };
      clock = fraction * duration();
      invalidateAudio();
      prepareView();
      pendingSeek = clock;
      wantsResume = wasPlaying;
      sync();
      schedule();
    }
    const dialog = sheet(
      `<h2>编曲</h2><p>温暖大提琴&nbsp;&nbsp;毛毡钢琴</p>
    ${[
      ['melody', '主旋律'],
      ['harmony', '和声'],
      ['ambient', '环境'],
    ]
      .map(
        ([id, label]) =>
          `<div class="setting-row"><strong>${label}</strong><button class="switch" data-track="${id}" role="switch" aria-checked="${proposed[id]}" aria-label="${label}"></button></div>`,
      )
      .join('')}
    <label class="range-row">速度<input type="range" min="80" max="120" step="1" value="${proposed.tempo * 100}" data-tempo><output>${proposed.tempo.toFixed(2)}×</output></label>
    <label class="range-row">柔和度<input type="range" min="0" max="100" value="${proposed.softness}" data-softness><output>${proposed.softness}%</output></label>
    <div class="split"><button class="button soft" data-close>取消</button><button class="button" data-apply>应用</button></div>`,
      {
        label: '编曲',
        className: 'frosted',
        onClose: () => {
          clearTimeout(timer);
          if (!applied && alive && JSON.stringify(original) !== JSON.stringify(arrangement)) apply(original);
        },
      },
    );
    const audition = () => {
      clearTimeout(timer);
      timer = setTimeout(() => apply(proposed), 130);
    };
    for (const toggle of dialog.querySelectorAll('[data-track]'))
      toggle.onclick = () => {
        const id = toggle.dataset.track;
        if (proposed[id] && ['melody', 'harmony', 'ambient'].filter((k) => proposed[k]).length === 1) {
          toast('请保留至少一层声音');
          return;
        }
        proposed[id] = !proposed[id];
        toggle.setAttribute('aria-checked', String(proposed[id]));
        audition();
      };
    for (const id of ['tempo', 'softness']) {
      const input = dialog.querySelector(`[data-${id}]`),
        output = input.nextElementSibling;
      input.oninput = () => {
        const n = Number(input.value);
        proposed[id] = id === 'tempo' ? n / 100 : n;
        output.textContent = id === 'tempo' ? `${(n / 100).toFixed(2)}×` : `${n}%`;
        audition();
      };
    }
    dialog.querySelector('[data-apply]').onclick = () => {
      applied = true;
      clearTimeout(timer);
      if (JSON.stringify(proposed) !== JSON.stringify(arrangement)) apply(proposed);
      dialog.close();
    };
  };

  get('[data-save]')?.addEventListener('click', async () => {
    if (saving || !score) return;
    pause();
    saving = true;
    sync();
    try {
      const cover = source.blob;
      await saveWork({
        type: 'music',
        cover,
        source,
        strokes: structuredClone(strokes),
        score: structuredClone(score),
        field: structuredClone(field),
        arrangement: { ...arrangement },
        duration: duration(),
      });
    } catch {
      if (alive) toast('作品未保存，请重试');
    } finally {
      saving = false;
      if (alive) sync();
    }
  });

  function clearExport() {
    exportAbort?.abort();
    exportAbort = null;
  }
  get('[data-export]')?.addEventListener('click', () => {
    if (exporting || !score) return;
    pause();
    const snapshot = structuredClone(currentInput),
      frozen = structuredClone(score),
      mix = { ...arrangement };
    const urls = [];
    const dialog = sheet(
      `<h2>导出有声视频</h2><p>540 × 720 · 立体声 · 丝绸画面</p><div data-preview></div>
    <div data-progress hidden><p class="export-status" data-export-status></p><progress max="1" value="0"></progress></div>
    <div class="stack"><button class="button" data-render>生成预览</button><button class="button soft" data-close>取消</button></div>`,
      {
        label: '导出有声视频',
        onClose: () => {
          clearExport();
          urls.forEach((url) => URL.revokeObjectURL(url));
        },
      },
    );
    const action = dialog.querySelector('[data-render]');
    const status = dialog.querySelector('[data-export-status]');
    const progress = dialog.querySelector('progress');
    const panel = dialog.querySelector('[data-progress]');
    const container = dialog.querySelector('[data-preview]');
    action.onclick = async () => {
      if (exporting) return;
      exporting = true;
      sync();
      action.disabled = true;
      panel.hidden = false;
      progress.value = 0;
      const controller = new AbortController(),
        signal = controller.signal;
      exportAbort = controller;
      let renderer;
      try {
        status.textContent = '正在合成声音';
        const result = await audioEngine.renderFrozenScoreToWav(frozen, mix);
        signal.throwIfAborted();
        const wav = result.blob;
        status.textContent = '正在逐帧渲染丝绸';
        renderer = createSilk();
        renderer.prepare(snapshot);
        const count = Math.ceil(snapshot.duration * 30),
          frames = [];
        for (let frame = 0; frame < count; frame++) {
          signal.throwIfAborted();
          renderer.render(frame / 30);
          frames.push(exportFrame(renderer.canvas));
          if (frame % 10 === 0) {
            progress.value = (0.9 * frame) / count;
            await nextFrame();
          }
        }
        renderer.dispose();
        renderer = null;
        const header = new DataView(new ArrayBuffer(4));
        header.setUint32(0, wav.size);
        status.textContent = '正在封装声画';
        progress.value = 0.94;
        const payload = new Blob([header.buffer, wav, ...frames], { type: 'application/octet-stream' });
        const response = await fetch('/api/video', {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: payload,
          signal,
        });
        if (!response.ok) throw new Error('Video encoding failed');
        const mp4 = await response.blob();
        signal.throwIfAborted();
        const videoUrl = URL.createObjectURL(mp4),
          wavUrl = URL.createObjectURL(wav);
        urls.push(videoUrl, wavUrl);
        container.innerHTML = `<video controls playsinline src="${videoUrl}" aria-label="声画预览"></video><div class="split"><a class="button soft compact" download="qiguang-music.wav" href="${wavUrl}">下载 WAV</a><a class="button compact" download="qiguang-digital-art.mp4" href="${videoUrl}">下载 MP4</a></div>`;
        if (
          navigator.canShare?.({ files: [new File([mp4], 'qiguang-digital-art.mp4', { type: 'video/mp4' })] })
        ) {
          const share = document.createElement('button');
          share.className = 'button soft compact';
          share.textContent = '分享视频';
          container.append(share);
          share.onclick = () =>
            navigator
              .share({ files: [new File([mp4], 'qiguang-digital-art.mp4', { type: 'video/mp4' })] })
              .catch(() => {});
        }
        progress.value = 1;
        status.textContent = '声画预览已就绪';
        action.hidden = true;
        dialog.querySelector('[data-close]').textContent = '完成';
      } catch (error) {
        if (!signal.aborted && dialog.open) {
          status.textContent = '导出中断，可以重试。';
          action.textContent = '重试导出';
        }
      } finally {
        renderer?.dispose();
        if (exportAbort === controller) exportAbort = null;
        exporting = false;
        action.disabled = false;
        if (alive) sync();
      }
    };
  });

  imageAt(sourceUrl || photoUrl)
    .then((loaded) => {
      if (!alive) return;
      sampler = photoSampler(loaded);
      if (!work) {
        const light = photoLight(loaded, sampler);
        image.after(light.bloom);
        inkFor = light.inkFor;
        stage.classList.add('soft-focus');
        if (!settings.reduced) clearGuide = gesturePreview(ctx, trace, inkFor({x: .19, y: .53}));
      }
      features = extractPhotoFeatures(loaded);
      field ??= sampler.field;
      if (score) {
        prepareView();
        setHint('可继续落笔');
        if (work && !usePresetAudio()) audioForSnapshot().catch(() => {});
      }
      strokePanel();
      sync();
      paint();
    })
    .catch(() => {
      if (alive) setHint('照片无法读取');
    });
  audioEngine.setMuted(mute);
  usePresetAudio();
  sync();
  return {
    toggle: () => (playing ? pause() : play()),
    setLoop(enabled) {
      media.loop = enabled;
    },
    pause,
    exportVideo: () => get('[data-export]').click(),
    back() {
      if (replaceIndex >= 0) cancelReplacement();
      else goBack();
    },
    cleanup() {
      alive = false;
      clearGuide?.();
      resize.disconnect();
      cancelAnimationFrame(raf);
      clearExport();
      invalidateAudio();
      if (sourceUrl) URL.revokeObjectURL(sourceUrl);
      engine?.dispose();
      audioEngine.setMuted(!settings.sound);
    },
  };
}
