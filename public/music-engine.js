// 《栖光》确定性照片成曲乐理编曲引擎 (终版室内乐 · 确定性微 Rubato / 柱式和弦微滚动 / 力度-滤波耦合)
// 真实采样照片 Canvas 的色相分布、明度均值/对比度、边缘结构密度，结合多笔手势轨迹与主情绪调式，
// 确定性生成 45–65 秒结构化完整室内乐乐曲（引子 -> 展开 -> 温暖高潮 -> 留白尾声）

import { getMusicProfile, NEUTRAL_MOOD } from './icons.js';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function rgbToHue(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d < 1e-4) return 0;
  let h = 0;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h /= 6;
  return h < 0 ? h + 1 : h;
}

// Deterministic Mulberry32 PRNG
function createRng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashNumbers(arr) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < arr.length; i++) {
    const v = Math.round((Number(arr[i]) || 0) * 1000);
    h ^= v & 0xff;
    h = Math.imul(h, 16777619) >>> 0;
    h ^= (v >>> 8) & 0xff;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

// Fold a frequency cleanly into C2 (65.41 Hz) .. G3 (196.00 Hz) for Warm Cello Pad
function foldToCelloRegister(freq) {
  let f = Number(freq) || 110;
  while (f > 196.0) f *= 0.5;
  while (f < 65.41) f *= 2.0;
  return Number(f.toFixed(2));
}

// Deterministic chord roll interval (seconds) by emotion:
// fangkong/diluo: 18-38ms | pingjing/pibei: 35-55ms | jinbeng: 8-14ms
function pickChordRollSec(emotionId, rng) {
  if (emotionId === 'jinbeng') {
    return Number((0.008 + rng() * 0.006).toFixed(4));
  }
  if (emotionId === 'pingjing' || emotionId === 'pibei' || emotionId === NEUTRAL_MOOD) {
    return Number((0.035 + rng() * 0.020).toFixed(4));
  }
  // fangkong / diluo
  return Number((0.018 + rng() * 0.020).toFixed(4));
}

/**
 * 真实从照片 Canvas 采样色相分布、明度均值/对比度、边缘结构密度与空间栅格
 */
export function extractPhotoFeatures(imageSource) {
  if (!imageSource) {
    return createNeutralPhotoFeatures();
  }
  const W = 72;
  const H = 96;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(imageSource, 0, 0, W, H);
  let px;
  try {
    px = ctx.getImageData(0, 0, W, H).data;
  } catch {
    return createNeutralPhotoFeatures();
  }

  const lumaGrid = new Float32Array(W * H);
  const hueGrid = new Float32Array(W * H);
  const edgeGrid = new Float32Array(W * H);
  const hueHist = new Float32Array(12);

  let lumSum = 0;
  let lumSqSum = 0;
  let satSum = 0;
  let warmWeight = 0;
  let coolWeight = 0;

  for (let i = 0; i < W * H; i++) {
    const r = px[i * 4] / 255;
    const g = px[i * 4 + 1] / 255;
    const b = px[i * 4 + 2] / 255;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const sat = maxC > 0.001 ? (maxC - minC) / maxC : 0;
    const hue = rgbToHue(r, g, b);

    lumaGrid[i] = lum;
    hueGrid[i] = hue;
    lumSum += lum;
    lumSqSum += lum * lum;
    satSum += sat;

    if (sat > 0.08) {
      const bin = Math.min(11, Math.floor(hue * 12));
      hueHist[bin] += sat;
      if (hue < 0.18 || hue > 0.86) warmWeight += sat;
      else if (hue >= 0.44 && hue <= 0.78) coolWeight += sat;
    }
  }

  const N = W * H;
  const lumMean = lumSum / N;
  const lumVariance = Math.max(0, lumSqSum / N - lumMean * lumMean);
  const lumContrast = Math.sqrt(lumVariance);
  const satMean = satSum / N;

  // Sobel edge structure density
  let edgeSum = 0;
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const idx = y * W + x;
      const gx =
        -lumaGrid[(y - 1) * W + (x - 1)] + lumaGrid[(y - 1) * W + (x + 1)]
        - 2 * lumaGrid[y * W + (x - 1)] + 2 * lumaGrid[y * W + (x + 1)]
        - lumaGrid[(y + 1) * W + (x - 1)] + lumaGrid[(y + 1) * W + (x + 1)];
      const gy =
        -lumaGrid[(y - 1) * W + (x - 1)] - 2 * lumaGrid[(y - 1) * W + x] - lumaGrid[(y - 1) * W + (x + 1)]
        + lumaGrid[(y + 1) * W + (x - 1)] + 2 * lumaGrid[(y + 1) * W + x] + lumaGrid[(y + 1) * W + (x + 1)];
      const mag = Math.min(1, Math.hypot(gx, gy) * 1.25);
      edgeGrid[idx] = mag;
      edgeSum += mag;
    }
  }
  const edgeDensity = edgeSum / ((W - 2) * (H - 2));

  let bestBin = 0;
  let bestVal = -1;
  for (let b = 0; b < 12; b++) {
    if (hueHist[b] > bestVal) {
      bestVal = hueHist[b];
      bestBin = b;
    }
  }
  const dominantHue = (bestBin + 0.5) / 12;
  const warmthRatio = (warmWeight + 0.01) / (warmWeight + coolWeight + 0.02);

  const quadrants = [0, 0, 0, 0];
  const qCounts = [0, 0, 0, 0];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const q = (y >= H / 2 ? 2 : 0) + (x >= W / 2 ? 1 : 0);
      quadrants[q] += lumaGrid[y * W + x];
      qCounts[q]++;
    }
  }
  for (let q = 0; q < 4; q++) quadrants[q] /= Math.max(1, qCounts[q]);

  const signature = hashNumbers([
    lumMean,
    lumContrast,
    satMean,
    edgeDensity,
    dominantHue,
    warmthRatio,
    ...quadrants,
  ]);

  return {
    width: W,
    height: H,
    lumaGrid,
    hueGrid,
    edgeGrid,
    lumMean: Number(lumMean.toFixed(4)),
    lumContrast: Number(lumContrast.toFixed(4)),
    satMean: Number(satMean.toFixed(4)),
    edgeDensity: Number(edgeDensity.toFixed(4)),
    dominantHue: Number(dominantHue.toFixed(4)),
    warmthRatio: Number(warmthRatio.toFixed(4)),
    quadrants: quadrants.map((v) => Number(v.toFixed(4))),
    signature,
  };
}

export function createNeutralPhotoFeatures() {
  return {
    width: 0,
    height: 0,
    lumaGrid: null,
    hueGrid: null,
    edgeGrid: null,
    lumMean: 0.45,
    lumContrast: 0.18,
    satMean: 0.25,
    edgeDensity: 0.15,
    dominantHue: 0.12,
    warmthRatio: 0.52,
    quadrants: [0.45, 0.45, 0.45, 0.45],
    signature: 1337,
  };
}

export function samplePhotoAt(features, nx, ny) {
  if (!features || !features.lumaGrid) {
    return { lum: 0.5, hue: 0.12, edge: 0.18 };
  }
  const x = clamp(Math.floor(nx * (features.width - 1)), 0, features.width - 1);
  const y = clamp(Math.floor(ny * (features.height - 1)), 0, features.height - 1);
  const idx = y * features.width + x;
  return {
    lum: features.lumaGrid[idx],
    hue: features.hueGrid[idx],
    edge: features.edgeGrid[idx],
  };
}

/**
 * 确定性结构化室内乐编曲生成器
 * - 100% 同照同手势确定性（严格绑定 seed）
 * - 4 小节 / 8 拍乐句微 Rubato：中段微推进 -2%~-3%，句尾 2 拍渐慢 +6%~+12%，句尾留出 180-320ms 呼吸气口
 * - 右手主旋律高音比左手伴奏微晚 10-22ms
 * - 柱式和弦由低到高错开滚动（放空/低落 18-38ms，平静/疲惫 35-55ms，紧绷 8-14ms）
 * - 力度按乐句弧线在 0.42-0.85 流动（主旋律高于内声部约 20%）
 */
export function buildDeterministicScore(strokes, photoFeatures, emotionId) {
  if (!Array.isArray(strokes) || strokes.length === 0) {
    return null;
  }

  const emo = getMusicProfile(emotionId);
  const pf = photoFeatures || createNeutralPhotoFeatures();

  let totalPathLen = 0;
  let totalPoints = 0;
  let meanY = 0;
  let meanX = 0;
  let meanLum = 0;
  let meanEdge = 0;
  let meanSpeed = 0;
  let slopeSum = 0;
  const allPts = [];

  for (const s of strokes) {
    const pts = s.points || [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const sampled = samplePhotoAt(pf, p.x, p.y);
      const lum = typeof p.lum === 'number' && pf.lumaGrid ? sampled.lum : (typeof p.lum === 'number' ? p.lum : sampled.lum);
      const edge = typeof p.edge === 'number' && pf.edgeGrid ? sampled.edge : (typeof p.edge === 'number' ? p.edge : sampled.edge);
      const hue = pf.hueGrid ? sampled.hue : (typeof p.hue === 'number' ? p.hue : pf.dominantHue);
      const speed = typeof p.speed === 'number' ? p.speed : 0.25;
      allPts.push({ x: p.x, y: p.y, lum, edge, hue, speed });
      meanX += p.x;
      meanY += p.y;
      meanLum += lum;
      meanEdge += edge;
      meanSpeed += speed;
      totalPoints++;
      if (i > 0) {
        const dx = p.x - pts[i - 1].x;
        const dy = p.y - pts[i - 1].y;
        totalPathLen += Math.hypot(dx, dy);
        slopeSum += -dy;
      }
    }
  }

  if (totalPoints === 0) return null;
  meanX /= totalPoints;
  meanY /= totalPoints;
  meanLum /= totalPoints;
  meanEdge /= totalPoints;
  meanSpeed /= totalPoints;

  const strokeHash = hashNumbers([
    strokes.length,
    totalPathLen,
    meanX,
    meanY,
    meanSpeed,
    slopeSum,
    ...allPts.slice(0, 12).flatMap((p) => [p.x, p.y]),
  ]);
  const seed = hashNumbers([pf.signature, strokeHash, emo.bpm]);
  const rng = createRng(seed);

  // Photo-driven tonal transposition (-4..+4 semitones based on dominantHue + warmthRatio)
  const hueSemitoneOffset = Math.round((pf.dominantHue - 0.5) * 6 + (pf.warmthRatio - 0.5) * 3);
  const transposeRatio = Math.pow(2, clamp(hueSemitoneOffset, -4, 4) / 12);

  // Density & duration strictly within 46..62s (45-65s contract)
  const strokeDensityFactor = clamp(0.65 + strokes.length * 0.14 + totalPathLen * 0.28 + meanSpeed * 0.35, 0.7, 1.55);
  const photoDensityFactor = clamp(0.75 + pf.edgeDensity * 1.1 + pf.lumContrast * 0.9, 0.8, 1.45);
  const combinedDensity = (strokeDensityFactor + photoDensityFactor) * 0.5;

  const targetDurationSec = Math.round(
    clamp(46 + strokes.length * 2.4 + totalPathLen * 5.2 + (pf.signature % 7) * 0.9, 46, 61)
  );

  // Align steps nicely to 8-beat phrase architecture (56..88 steps)
  const rawSteps = Math.round(clamp((targetDurationSec / 60) * emo.bpm * 0.94 * combinedDensity, 56, 88));
  const baseSteps = rawSteps;
  const scale = emo.scale;
  const chords = emo.chordDegrees;

  // Build motif phrase from user stroke trajectory
  const motifLen = clamp(6 + strokes.length * 2, 8, 12);
  const motif = [];
  for (let m = 0; m < motifLen; m++) {
    const idx = Math.min(allPts.length - 1, Math.floor((m / Math.max(1, motifLen - 1)) * (allPts.length - 1)));
    const pt = allPts[idx];
    const rawDeg = (1 - pt.y) * (scale.length - 1) + (pt.lum - 0.5) * 2.2;
    const scaleIdx = clamp(Math.round(rawDeg), 0, scale.length - 1);
    motif.push({
      scaleIdx,
      lum: pt.lum,
      edge: pt.edge,
      pan: clamp((pt.x - 0.5) * 1.15, -0.65, 0.65),
      speed: pt.speed,
    });
  }

  // First pass: build raw relative timing with exact 4-bar / 8-beat phrase rubato + breath gap
  const rawStepDurs = [];
  let rawTotalSpan = 0;
  for (let i = 0; i < baseSteps; i++) {
    const ratio = i / Math.max(1, baseSteps - 1);
    const section =
      ratio < 0.22 ? 'intro'
      : ratio < 0.52 ? 'development'
      : ratio < 0.78 ? 'climax'
      : 'outro';

    const beatInPhrase = i % 8;
    // Phrase elastic rubato:
    // Mid-phrase (beats 2..5): gentle push forward -2% ~ -3%
    // Last 2 beats (beats 6..7): gentle ritardando +6% ~ +12%
    let phraseRubato = 1.0;
    if (beatInPhrase >= 2 && beatInPhrase <= 5) {
      phraseRubato = 1.0 - (0.02 + rng() * 0.01); // 0.97..0.98
    } else if (beatInPhrase === 6) {
      phraseRubato = 1.0 + (0.06 + rng() * 0.025); // 1.06..1.085
    } else if (beatInPhrase === 7) {
      phraseRubato = 1.0 + (0.09 + rng() * 0.03); // 1.09..1.12
    }

    const sectionPace =
      section === 'outro'
        ? 1.0 + ((ratio - 0.78) / 0.22) * 0.36
        : section === 'climax'
        ? 0.95
        : 1.0;

    const microBreath = beatInPhrase === 7 && i < baseSteps - 1 ? 0.18 + rng() * 0.14 : 0; // 180-320ms
    const relWeight = phraseRubato * sectionPace * (0.94 + rng() * 0.12);
    rawStepDurs.push({ relWeight, microBreath, phraseRubato, beatInPhrase, section });
    rawTotalSpan += relWeight;
  }

  const totalBreathSec = rawStepDurs.reduce((acc, s) => acc + s.microBreath, 0);
  const playableSpanSec = Math.max(36, targetDurationSec - 3.6 - totalBreathSec);
  const unitBeatSec = playableSpanSec / Math.max(1, rawTotalSpan);

  const events = [];
  let cursorTime = 0.28;

  for (let i = 0; i < baseSteps; i++) {
    const stepMeta = rawStepDurs[i];
    const { section, beatInPhrase, phraseRubato, relWeight, microBreath } = stepMeta;
    const isFinal = i === baseSteps - 1;

    const mIdx =
      section === 'development'
        ? (motifLen - 1 - (i % motifLen))
        : (i % motifLen);
    const mNote = motif[mIdx];

    let scaleIdx = mNote.scaleIdx;
    if (section === 'development' && i % 3 === 1) {
      scaleIdx = clamp(scaleIdx + (slopeSum >= 0 ? 1 : -1), 0, scale.length - 1);
    } else if (section === 'climax') {
      scaleIdx = clamp(scaleIdx + (i % 2 === 0 ? 2 : 1), 0, scale.length - 1);
    } else if (section === 'outro' && i >= baseSteps - 3) {
      scaleIdx = i === baseSteps - 1 ? 0 : (i === baseSteps - 2 ? 2 : 4);
    }

    let octave = 1.0;
    if (section === 'climax' && (mNote.lum > 0.52 || i % 4 === 0)) {
      octave = 1.5;
    } else if (section === 'intro' && mNote.lum < 0.36) {
      octave = 0.5;
    } else if (mNote.lum > 0.72) {
      octave = 1.5;
    }

    const restChance =
      section === 'intro' ? 0.22
      : section === 'development' ? 0.13
      : section === 'climax' ? 0.08
      : 0.30;
    const playMelody = isFinal || beatInPhrase === 0 || rng() > restChance;

    // Harmonic progression aligned to phrase downbeats & mid-phrase breath
    const chordPhraseIdx = Math.floor(i / 4) % chords.length;
    const playHarmony = (beatInPhrase === 0) || (beatInPhrase === 4) || (section === 'climax' && beatInPhrase === 6) || isFinal;
    const playCello = (beatInPhrase === 0) || (section === 'climax' && beatInPhrase === 4) || isFinal;
    const chord = chords[chordPhraseIdx];

    // Counter-melody delicate upper bell/felt response
    const playSparkle =
      (section === 'climax' || (section === 'development' && pf.edgeDensity > 0.16)) &&
      playMelody &&
      (i % 3 === 0);

    const freq = scale[scaleIdx] * transposeRatio * octave;

    // Natural phrase velocity arc strictly within 0.42 .. 0.85
    // Melody voice ~20% louder than inner accompaniment voices
    const phraseArc = Math.sin(((beatInPhrase + 0.6) / 8.2) * Math.PI); // smooth rise & fall per 8-beat phrase
    const sectionVelCenter =
      section === 'intro' ? 0.50
      : section === 'development' ? 0.62
      : section === 'climax' ? 0.74
      : isFinal ? 0.54
      : 0.47;
    const rawVel = sectionVelCenter + (phraseArc - 0.55) * 0.18 + (mNote.lum - 0.5) * 0.06 + (rng() - 0.5) * 0.06;
    const velocity = Number(clamp(rawVel, 0.42, 0.85).toFixed(3));
    const innerVelocity = Number(clamp(velocity / 1.2, 0.34, 0.71).toFixed(3));

    // Right-hand melody slightly later than left-hand accompaniment (10-22ms)
    const melodyDelaySec = Number((0.010 + rng() * 0.012).toFixed(4));
    const chordRollSec = pickChordRollSec(emo.id, rng);

    // Felt piano natural exponential decay duration in 1.6..3.2s
    const noteDuration = Number(
      clamp(
        isFinal ? 3.2
          : section === 'outro' ? 2.75
          : section === 'climax' ? 2.15
          : beatInPhrase === 7 ? 2.55
          : mNote.lum > 0.64 ? 1.72
          : 2.05,
        1.6,
        3.2
      ).toFixed(2)
    );

    const chordFreqs = playHarmony
      ? chord
          .map((deg) => Number((scale[deg % scale.length] * transposeRatio * 0.5).toFixed(2)))
          .sort((a, b) => a - b)
      : [];

    // Warm Cello Pad root + fifth strictly in C2..G3 (65.41Hz .. 196.00Hz)
    const celloFreqs = playCello
      ? (() => {
          const root = foldToCelloRegister(scale[chord[0] % scale.length] * transposeRatio * 0.5);
          const fifthRaw = root * 1.4983; // pure-tempered fifth
          const fifth = fifthRaw <= 196.0 ? Number(fifthRaw.toFixed(2)) : foldToCelloRegister(root * 1.4983 * 0.5);
          return root === fifth ? [root] : [root, fifth].sort((a, b) => a - b);
        })()
      : [];

    const timbre = 'felt';

    events.push({
      index: i,
      timeSec: Number(cursorTime.toFixed(3)),
      ratio: 0,
      section,
      beatInPhrase,
      phraseRubato: Number(phraseRubato.toFixed(3)),
      scaleIdx,
      freq: Number(freq.toFixed(2)),
      octave,
      melody: playMelody,
      melodyDelaySec,
      timbre,
      duration: noteDuration,
      velocity,
      innerVelocity,
      isAccent: playMelody && (velocity >= 0.64 || (beatInPhrase === 0 && velocity >= 0.56)),
      pan: Number(mNote.pan.toFixed(3)),
      harmony: playHarmony,
      chordRollSec,
      chordFreqs,
      cello: playCello,
      celloFreqs,
      celloDuration: Number((isFinal ? 4.4 : 3.6 + rng() * 0.6).toFixed(2)),
      sparkleFreq: playSparkle
        ? Number((scale[(scaleIdx + 2) % scale.length] * transposeRatio * 2.0).toFixed(2))
        : 0,
    });

    cursorTime += relWeight * unitBeatSec + microBreath;
    if (cursorTime >= 61.2 && i < baseSteps - 1) {
      cursorTime = 61.2;
    }
  }

  const finalTime = Math.max(42.2, events[events.length - 1]?.timeSec || 48.0);
  const actualDuration = Math.round(clamp(finalTime + 3.4, 50, 65));
  for (const ev of events) {
    ev.ratio = Number(clamp(ev.timeSec / actualDuration, 0, 0.985).toFixed(4));
  }

  const melodyEvents = events.filter((e) => e.melody);
  const meanPitchHz =
    melodyEvents.reduce((acc, e) => acc + e.freq, 0) / Math.max(1, melodyEvents.length);
  const minVel = melodyEvents.reduce((m, e) => Math.min(m, e.velocity), 1);
  const maxVel = melodyEvents.reduce((m, e) => Math.max(m, e.velocity), 0);

  return {
    version: 'qiguang-score-v3-chamber',
    seed,
    emotionId: emo.id,
    modeName: emo.modeName,
    transposeSemitones: clamp(hueSemitoneOffset, -4, 4),
    durationSec: actualDuration,
    bpm: emo.bpm,
    photoSummary: {
      lumMean: pf.lumMean,
      lumContrast: pf.lumContrast,
      edgeDensity: pf.edgeDensity,
      dominantHue: pf.dominantHue,
      warmthRatio: pf.warmthRatio,
      signature: pf.signature,
    },
    strokeSummary: {
      strokeCount: strokes.length,
      pointCount: totalPoints,
      totalPathLen: Number(totalPathLen.toFixed(3)),
      meanY: Number(meanY.toFixed(3)),
      meanSpeed: Number(meanSpeed.toFixed(3)),
      strokeHash,
    },
    analytics: {
      totalEvents: events.length,
      melodyNoteCount: melodyEvents.length,
      harmonyChordCount: events.filter((e) => e.harmony).length,
      celloPadCount: events.filter((e) => e.cello).length,
      meanPitchHz: Number(meanPitchHz.toFixed(2)),
      velocityRange: [Number(minVel.toFixed(3)), Number(maxVel.toFixed(3))],
      phraseRubato: true,
      sections: {
        intro: events.filter((e) => e.section === 'intro').length,
        development: events.filter((e) => e.section === 'development').length,
        climax: events.filter((e) => e.section === 'climax').length,
        outro: events.filter((e) => e.section === 'outro').length,
      },
    },
    events,
  };
}
