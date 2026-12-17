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

export function mountMusic({
  app,
  memory,
  photoUrl,
  work,
  settings,
  example,
  bar,
  button,
  banner,
  goBack,
  showSource,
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
  let sampler = null,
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
    for (const [index, stroke] of list.entries()) {
      const currentStroke = stroke === drawing;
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
        ctx.fillStyle = '#183452';
        ctx.strokeStyle = '#fff';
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
    onState({ preparing: true, clock, total: duration() });
    const checkpoint = ++previewVersion;
    if (clock >= duration() - 0.08) {
      clock = 0;
      if (engine) redraw(0);
    }
    try {
      audioEngine.ensureContext(mood);
      setHint('正在准备演奏');
      const rendered = await audioForSnapshot();
      if (!rendered || !alive || checkpoint !== previewVersion) return;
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
      `<h2>编曲</h2><p>毛毡钢琴 · 温暖大提琴 · 2.5 秒木房混响</p>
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
      features = extractPhotoFeatures(loaded);
      field ??= sampler.field;
      if (score) {
        prepareView();
        setHint('可继续落笔');
        if (work) audioForSnapshot().catch(() => {});
      }
      strokePanel();
      sync();
      paint();
    })
    .catch(() => {
      if (alive) setHint('照片无法读取');
    });
  audioEngine.setMuted(mute);
  sync();
  return {
    toggle: () => (playing ? pause() : play()),
    pause,
    exportVideo: () => get('[data-export]').click(),
    back() {
      if (replaceIndex >= 0) cancelReplacement();
      else goBack();
    },
    cleanup() {
      alive = false;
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
