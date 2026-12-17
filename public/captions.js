// Descriptions use the whole trace and the audible score, never a point-to-note correspondence.
const mean = (xs) => xs.reduce((s, n) => s + n, 0) / xs.length;
const numeral = (n) => ['零', '一', '两', '三', '四', '五', '六', '七', '八', '九', '十'][n] || String(n);
export function musicWords(work) {
  const { strokes, score, arrangement: mix = {} } = work;
  const pts = strokes.flatMap((s) => s.points);
  const n = numeral(strokes.length);
  const light = pts.map((p) => p.lum).sort((a, b) => a - b);
  const contrast = light[Math.floor((pts.length - 1) * 0.9)] - light[Math.floor((pts.length - 1) * 0.1)];
  const warmth = mean(pts.map((p) => p.rgb[0] - p.rgb[2]));
  const color =
    warmth > 0.09
      ? '暖色'
      : warmth < -0.09
        ? '冷色'
        : mean(light) > 0.62
          ? '浅色'
          : mean(light) < 0.38
            ? '深色'
            : '中间色';
  const span = strokes.reduce(
    (sum, s) =>
      sum +
      s.points.slice(1).reduce((d, p, i) => d + Math.hypot(p.x - s.points[i].x, p.y - s.points[i].y), 0),
    0,
  );
  const tiny = span < 0.055 * strokes.length;
  const trace = tiny
    ? n + '笔，轻点在' + color + '里。'
    : contrast > 0.24
      ? pts[0].lum - pts.at(-1).lum > 0.18
        ? n + '笔，从亮处走进暗处。'
        : n + '笔划过深浅不同的' + color + '。'
      : n + '笔掠过一片' + color + '。';
  const delta = pts.at(-1).lum - pts[0].lum;
  const end = tiny
    ? '指尖在' + color + '里停了停。'
    : delta > 0.17
      ? '收笔处，比起笔时更亮。'
      : delta < -0.17
        ? '收笔处，比起笔时更暗。'
        : span > 1
          ? '长长的笔迹，穿过' + color + '。'
          : '这' + n + '笔' + '，落在' + color + '里。';
  const notes = score.events.filter((e) => mix.melody !== false && e.melody);
  const chords = score.events.filter((e) => mix.harmony !== false && e.harmony && e.chordFreqs.length);
  const cello = score.events.some((e) => mix.harmony !== false && e.cello);
  const pitch = notes.map((e) => e.freq);
  const last = pitch.at(-1),
    high = Math.max(...pitch);
  const tail = pitch.slice(-4);
  const fall = tail.length > 1 ? 12 * Math.log2(last / tail[0]) : 0;
  const steps = pitch.slice(1).map((p, k) => 12 * Math.log2(p / pitch[k]));
  const climbs = steps.some((d) => d > 1),
    drops = steps.some((d) => d < -1);
  let sound, close;
  if (notes.length) {
    sound =
      climbs && drops
        ? '琴声也在高低之间起伏。'
        : climbs
          ? '琴音一层层升了起来。'
          : drops
            ? '琴音从高处缓缓落下。'
            : '琴声停在相近的音高。';
    const peak = Math.max(...tail);
    const risesThenFalls = peak > Math.max(tail[0], last) * 1.1;
    const dipsThenRises = Math.min(...tail) < Math.min(tail[0], last) * 0.9;
    close = risesThenFalls
      ? '曲尾的琴音，先扬起再落下。'
      : dipsThenRises
        ? '曲尾的琴音，落下又扬起。'
        : fall > 1
          ? '琴声在结尾轻轻扬起。'
          : fall < -1
            ? delta > 0.17
              ? '琴声却在结尾低了下来。'
              : '琴声在结尾低了下来。'
            : '曲尾几声，音高相近。';

    if (delta < -0.18 && cello && climbs && drops) sound = '旋律有起伏，低弦在轻轻和着。';
    if (tail.length === 4 && tail.slice(0, 3).every((f) => f === tail[0]) && fall < -1)
      close = '同一个音响了三次，才落下去。';
    if (tail.length === 4 && tail.every((v, i) => !i || v < tail[i - 1]) && delta < -0.18)
      close = '最后四个音，一个比一个低。';
    if (cello && mix.melody !== false && contrast < 0.24)
      sound = climbs && drops ? '低弦托着起伏的琴音。' : '低低的弦声托着琴音。';
  } else if (chords.length) {
    sound = '和弦里的音，依次散开。';
    close = cello ? '钢琴和低弦，留下一点余响。' : '琴音由低到高，叠成和弦。';
  } else if (cello) {
    sound = '弦声在低处铺开。';
    close = '低音拖着一缕长音。';
  } else {
    sound = '只留一层轻轻的底声。';
    close = '没有琴音，底声渐渐淡去。';
  }
  const contour=notes.length?(
    high/Math.min(...pitch)>=2?(cello?'高高的琴音下，弦声绵长。':'琴音从高到低，相隔八度以上。'):
    climbs&&drops?'琴音升起，又轻轻落下。':'旋律在相近的音里停留。'
  ):chords.length?'和弦一层一层铺开。':cello?'一缕低弦，慢慢消散。':'轻轻的底声，留到曲尾。'
  const third=tiny?'指尖点过一小片'+color+'。':span>1?'笔迹在'+color+'里延伸。':'一小段'+color+'，留在笔尖。'
  return {
    lines: [trace + '<br>' + sound, end + '<br>' + close,third+'<br>'+contour],
    facts: {
      strokes: strokes.length,
      span,
      contrast,
      warmth,
      delta,
      meanLuma: mean(light),
      melody: notes.length,
      chords: chords.length,
      cello,
      climbs,
      drops,
      tail,
      fall,
      low:notes.length?Math.min(...pitch):null,
      high: notes.length ? high : null,
    },
  };
}
export function artWords(work, parallax, still) {
  const diff = work.toneDelta;
  const nearer = diff > 0.12 ? '近处亮一些' : diff < -0.12 ? '远处亮一些' : '远近两处，明暗相仿';
  const third=still?'换一面，远近有了变化。<br>停在哪儿，都可以。':'轻拖时，近景和远景错开。<br>松开手，停一会儿。';
  if (!Number.isFinite(diff) && parallax)
    return [
      still ? '换个角度看远近。<br>也让眼睛歇一会儿。' : '轻轻一拖，远近错开。<br>目光也有了歇脚的地方。',
      still ? '近处和远处，换着看。<br>慢一点也好。' : '拖慢一点，看近处移开。<br>目光可以在远处停一停。',third,
    ];
  if (!parallax)
    return ['画面静静停在这里。<br>不妨让目光也歇一会儿。', '把这幅画留在眼前。<br>想看多久，就看多久。','从原照翻到画页。<br>慢一点，看看颜色的变化。'];
  const move = still ? '换个视角' : '轻轻一拖';
  return [
    move +
      '，远近错开。<br>' +
      (diff < -0.12
        ? '让目光在远处的亮色里歇一歇。'
        : diff > 0.12
          ? '就让目光停在近处的亮色里。'
          : '目光也有了歇脚的地方。'),
    nearer + '。<br>' + (still ? '换个角度，慢慢看远处。' : '慢慢拖，让目光走远一点。'),third,
  ];
}
export const streetWords = [
  '单车停在树下。<br>阳光从店门口，一直铺到后轮边。',
  '风从街角来。<br>单车还停在那片光里。',
  '树影落在车轮旁。<br>让街角的风，陪你歇一会儿。',
];
