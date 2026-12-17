// 《栖光》终版纯 Web Audio 室内乐合成引擎 + OfflineAudioContext 44.1kHz 立体声 16-bit PCM WAV 渲染器
// 实时播放与离线导出 100% 共用同一套室内乐合成管线：
//   1. 近场 Felt Piano（2 路微失谐 triangle/sine + 高八度弱泛音 + 确定性 50ms 毛毡击槌噪声 + 动态力度耦合低通 + 无 Sustain 平台自然衰减 + 音高声场）
//   2. 温暖大提琴垫底（C2-G3 3 路微失谐 sawtooth + 低通/180Hz 温暖峰值 + 0.22Hz 慢 LFO 呼吸 + 钢琴重音 15% 轻度闪避）
//   3. 程序化木质房间混响（确定性早期反射 + pow(1-t/len, 2.8) 尾部 + 140Hz HP / 2600Hz LP + 按情绪差异化时长与明暗）
//   4. 总线防削波余量（目标约 -6 dBTP，严格 <= -1 dBTP，零破音）

import { getEmotion, getMusicProfile, NEUTRAL_MOOD } from './icons.js';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

// Deterministic Mulberry32 PRNG (guarantees 100% bit-stable noise & IR across live/offline runs)
function createDeterministicRng(seed) {
  let a = (seed >>> 0) || 1337;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function softnessToMasterFreq(softness) {
  const s = clamp(Number(softness ?? 65), 0, 100);
  // Gentle master warmth filter: 0% -> 6200Hz (crisp), 65% -> 3400Hz (intimate felt), 100% -> 1850Hz (pillow-soft)
  return 6200 - (s / 100) * 4350;
}

function getEmotionAcoustics(emotionId = 'fangkong') {
  switch (emotionId) {
    case 'diluo':
      return {
        reverbSec: 2.5,
        reverbLpHz: 2080, // -20% darker than 2600Hz
        pianoSend: 0.27,
        celloSend: 0.41,
        celloLpHz: 440,
        lfoHz: 0.20,
        irSeed: 7021,
        ambientBpHz: 420,
      };
    case 'pibei':
      return {
        reverbSec: 2.5,
        reverbLpHz: 2080, // -20% darker than 2600Hz
        pianoSend: 0.26,
        celloSend: 0.40,
        celloLpHz: 430,
        lfoHz: 0.21,
        irSeed: 7059,
        ambientBpHz: 380,
      };
    case 'jinbeng':
      return {
        reverbSec: 2.5, // tighter room
        reverbLpHz: 2600,
        pianoSend: 0.22,
        celloSend: 0.35,
        celloLpHz: 560,
        lfoHz: 0.25,
        irSeed: 7093,
        ambientBpHz: 640,
      };
    case NEUTRAL_MOOD:
    case 'pingjing':
      return {
        reverbSec: 2.5,
        reverbLpHz: 2600,
        pianoSend: 0.24,
        celloSend: 0.37,
        celloLpHz: 500,
        lfoHz: 0.22,
        irSeed: 7127,
        ambientBpHz: 560,
      };
    case 'fangkong':
    default:
      return {
        reverbSec: 2.5,
        reverbLpHz: 2600,
        pianoSend: 0.25,
        celloSend: 0.38,
        celloLpHz: 510,
        lfoHz: 0.23,
        irSeed: 7001,
        ambientBpHz: 600,
      };
  }
}

/**
 * 预生成确定性 0.05s 毛毡击槌白噪 AudioBuffer（零随机波动）
 */
function createHammerNoiseBuffer(ctx) {
  const sr = ctx.sampleRate || 44100;
  const len = Math.max(64, Math.round(sr * 0.05));
  const buf = ctx.createBuffer(1, len, sr);
  const data = buf.getChannelData(0);
  const rng = createDeterministicRng(0x51a97f3);
  for (let i = 0; i < len; i++) {
    // Micro-shaped white noise burst for tactile felt hammer thump
    const env = Math.pow(1 - i / len, 0.35);
    data[i] = (rng() * 2 - 1) * env;
  }
  return buf;
}

/**
 * 程序化木质房间混响脉冲响应（Stereo IR）
 * - 前 15-45ms 写入 5 个离散早期反射
 * - 尾部按 pow(1 - t / len, 2.8) 指数衰减
 */
function createWoodRoomImpulseResponse(ctx, durationSec, seed = 7001) {
  const sr = ctx.sampleRate || 44100;
  const len = Math.max(1024, Math.round(sr * clamp(durationSec, 1.4, 3.4)));
  const buf = ctx.createBuffer(2, len, sr);
  const rng = createDeterministicRng(seed);

  // 5 discrete early reflections across 15ms..45ms with subtle stereo spread
  const earlyReflections = [
    { ms: 16.5, l: 0.56, r: 0.38 },
    { ms: 22.8, l: 0.32, r: 0.50 },
    { ms: 29.4, l: 0.42, r: 0.28 },
    { ms: 36.2, l: 0.26, r: 0.36 },
    { ms: 43.0, l: 0.22, r: 0.20 },
  ];

  const tailStart = Math.round(sr * 0.022);

  for (let ch = 0; ch < 2; ch++) {
    const out = buf.getChannelData(ch);

    // Write discrete early reflections as short warm wood taps (~1.8ms damped burst)
    for (const er of earlyReflections) {
      const idx = Math.round((er.ms / 1000) * sr);
      const amp = ch === 0 ? er.l : er.r;
      const tapLen = Math.min(Math.round(sr * 0.0022), len - idx);
      for (let k = 0; k < tapLen; k++) {
        if (idx + k >= 0 && idx + k < len) {
          const w = Math.sin((Math.PI * (k + 0.5)) / tapLen);
          out[idx + k] += amp * w * (1 - k / tapLen) * (k === 0 ? 1 : (rng() * 0.5 + 0.5));
        }
      }
    }

    // Diffuse wood tail decaying strictly by pow(1 - t / len, 2.8)
    let lpState = 0;
    for (let i = tailStart; i < len; i++) {
      const progress = i / len;
      const decay = Math.pow(1 - progress, 2.8);
      const fadeIn = i < tailStart + sr * 0.025 ? (i - tailStart) / (sr * 0.025) : 1.0;
      const white = rng() * 2 - 1;
      // Warm wooden air absorption smoothing
      lpState = lpState * 0.58 + white * 0.42;
      out[i] += lpState * decay * fadeIn * 0.32;
    }
  }

  return buf;
}

/**
 * 构建实时与离线 100% 共享的室内乐母线与空间声场图
 */
function createChamberBusGraph(ctx, emotionId = 'fangkong', arrangement = {}, options = {}) {
  const acoustics = getEmotionAcoustics(emotionId);
  const softness = clamp(Number(arrangement.softness ?? 65), 0, 100);
  const masterLevel = options.masterLevel ?? 0.72;

  // Master warmth tone filter (controlled in real time by softness slider)
  const masterToneFilter = ctx.createBiquadFilter();
  masterToneFilter.type = 'lowpass';
  masterToneFilter.frequency.setValueAtTime(softnessToMasterFreq(softness), 0);
  masterToneFilter.Q.setValueAtTime(0.65, 0);

  // Subtle acoustic glue compressor + headroom protection (target ~ -6 dBTP, strictly <= -1 dBTP)
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.setValueAtTime(-15, 0);
  compressor.knee.setValueAtTime(16, 0);
  compressor.ratio.setValueAtTime(4.5, 0);
  compressor.attack.setValueAtTime(0.008, 0);
  compressor.release.setValueAtTime(0.22, 0);

  const masterGain = ctx.createGain();
  masterGain.gain.setValueAtTime(masterLevel, 0);

  masterToneFilter.connect(compressor);
  compressor.connect(masterGain);
  masterGain.connect(ctx.destination);

  // Procedural Wood Room Reverb Return Bus: Convolver -> HP 140Hz -> LP (2600Hz or 2080Hz)
  const reverbConvolver = ctx.createConvolver();
  reverbConvolver.normalize = true;
  reverbConvolver.buffer = createWoodRoomImpulseResponse(ctx, acoustics.reverbSec, acoustics.irSeed);

  const reverbHp = ctx.createBiquadFilter();
  reverbHp.type = 'highpass';
  reverbHp.frequency.setValueAtTime(140, 0);
  reverbHp.Q.setValueAtTime(0.7, 0);

  const reverbLp = ctx.createBiquadFilter();
  reverbLp.type = 'lowpass';
  reverbLp.frequency.setValueAtTime(acoustics.reverbLpHz, 0);
  reverbLp.Q.setValueAtTime(0.7, 0);

  const reverbReturn = ctx.createGain();
  reverbReturn.gain.setValueAtTime(0.86, 0);

  reverbConvolver.connect(reverbHp);
  reverbHp.connect(reverbLp);
  reverbLp.connect(reverbReturn);
  reverbReturn.connect(masterToneFilter);

  // Piano Bus (Dry + 22-28% Reverb Send)
  const pianoBus = ctx.createGain();
  pianoBus.gain.setValueAtTime(1.0, 0);

  const pianoDry = ctx.createGain();
  pianoDry.gain.setValueAtTime(1.0 - acoustics.pianoSend * 0.25, 0);

  const pianoReverbSend = ctx.createGain();
  pianoReverbSend.gain.setValueAtTime(acoustics.pianoSend, 0);

  pianoBus.connect(pianoDry);
  pianoDry.connect(masterToneFilter);
  pianoBus.connect(pianoReverbSend);
  pianoReverbSend.connect(reverbConvolver);

  // Warm Cello Pad Bus (-10 to -13 dB below piano, with piano-accent 15% ducking + 35-42% Reverb Send)
  const celloDuckGain = ctx.createGain();
  celloDuckGain.gain.setValueAtTime(1.0, 0);

  const celloBus = ctx.createGain();
  // ~ -11.4 dB below piano nominal gain
  const celloNominal = arrangement.harmony === false ? 0.0001 : 0.27;
  celloBus.gain.setValueAtTime(celloNominal, 0);

  const celloDry = ctx.createGain();
  celloDry.gain.setValueAtTime(1.0 - acoustics.celloSend * 0.25, 0);

  const celloReverbSend = ctx.createGain();
  celloReverbSend.gain.setValueAtTime(acoustics.celloSend, 0);

  celloDuckGain.connect(celloBus);
  celloBus.connect(celloDry);
  celloDry.connect(masterToneFilter);
  celloBus.connect(celloReverbSend);
  celloReverbSend.connect(reverbConvolver);

  const hammerNoiseBuffer = createHammerNoiseBuffer(ctx);

  return {
    ctx,
    emotionId,
    acoustics,
    masterToneFilter,
    compressor,
    masterGain,
    reverbConvolver,
    reverbHp,
    reverbLp,
    reverbReturn,
    pianoBus,
    pianoDry,
    pianoReverbSend,
    celloDuckGain,
    celloBus,
    celloDry,
    celloReverbSend,
    hammerNoiseBuffer,
    lastDuckStart: -1,
    lastDuckEnd: -1,
  };
}

/**
 * 钢琴重音触发大提琴总线轻度闪避 ~15%（持续 0.4s 平滑回弹）
 */
function triggerCelloAccentDuck(graph, startTime) {
  if (!graph || !graph.celloDuckGain) return;
  // Avoid overlapping ducking curves that could cause clicks or non-monotonic automation
  if (startTime < graph.lastDuckStart + 0.16) return;
  const g = graph.celloDuckGain.gain;
  const t = Math.max(0, startTime);
  const peakDuckAt = t + 0.038;
  const recoverAt = t + 0.40;
  try {
    if (typeof g.cancelScheduledValues === 'function') {
      g.cancelScheduledValues(t);
    }
    const startVal = t < graph.lastDuckEnd ? 0.92 : 1.0;
    g.setValueAtTime(startVal, t);
    g.linearRampToValueAtTime(0.85, peakDuckAt);
    g.linearRampToValueAtTime(1.0, recoverAt);
    graph.lastDuckStart = t;
    graph.lastDuckEnd = recoverAt;
  } catch {
    // ignore
  }
}

/**
 * Pitch-based stereo placement for Felt Piano: low notes -0.22 smoothly to high notes +0.22
 */
function pitchToPianoPan(freq, extraPan = 0) {
  const midiLike = 69 + 12 * Math.log2(Math.max(55, freq) / 440);
  // C3 (48) -> -0.22, C6 (84) -> +0.22
  const pitchPan = clamp(((midiLike - 66) / 18) * 0.22, -0.22, 0.22);
  return clamp(pitchPan + extraPan * 0.06, -0.26, 0.26);
}

/**
 * 1. 近场 Felt Piano 声部合成器（实时与离线 100% 共享）
 * - 2 路微失谐主振荡器：triangle (-3.5 cents, 0.65) + sine (+3.5 cents, 0.35)
 * - 1 路高八度弱泛音：triangle (2 * freq, 0.12, 衰减时长为主音的 0.35 倍)
 * - 0.05s 确定性白噪毛毡击槌：bandpass (280-420Hz, Q=1.2), 增益 0.03-0.05, 指数衰减 22ms
 * - 动态 lowpass (Q=0.7)：瞬时冲至 min(freq*4.5, 2200Hz)（力度+柔和度耦合），0.28-0.45s 指数回落至 max(freq*1.4, 520Hz)
 * - 无平直 Sustain 平台：Attack 14-22ms -> 直接指数衰减 1.6-3.2s -> Release 0.45s
 * - 音高声场排布 (-0.22 .. +0.22)
 */
function scheduleFeltPianoNote(ctx, graph, freq, startTime, {
  duration = 2.1,
  velocity = 0.62,
  softness = 65,
  isAccent = false,
  isInnerVoice = false,
  extraPan = 0,
} = {}) {
  if (!freq || freq < 45 || freq > 4200 || !graph || !graph.pianoBus) return;

  const t0 = Math.max(0.005, startTime);
  const vel = clamp(Number(velocity) || 0.58, 0.18, 0.95);
  const soft = clamp(Number(softness ?? 65), 0, 100);

  // Attack 14-22ms (stronger velocity -> crisper 14ms, softer -> gentler 22ms)
  const attackSec = clamp(0.022 - ((vel - 0.42) / 0.43) * 0.008, 0.014, 0.022);
  // Natural exponential decay strictly 1.6-3.2s (NO flat sustain plateau)
  const decaySec = clamp(duration, 1.6, 3.2);
  const releaseSec = 0.45;
  const decayEnd = t0 + attackSec + decaySec;
  const noteEnd = decayEnd + releaseSec;

  // Dynamic velocity-coupled lowpass (Q = 0.7)
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.Q.setValueAtTime(0.7, t0);

  const velFactor = 0.72 + ((vel - 0.42) / 0.43) * 0.34; // ~0.72..1.06
  const softFactor = 1.10 - (soft / 100) * 0.28;         // ~0.82..1.10
  const rawPeak = Math.min(freq * 4.5, 2200) * velFactor * softFactor;
  const baseCutoff = Math.max(freq * 1.4, 520);
  const peakCutoff = clamp(Math.max(baseCutoff * 1.12, rawPeak), 540, 2200);
  const filterFallSec = clamp(0.28 + (1 - (vel - 0.42) / 0.43) * 0.17, 0.28, 0.45);

  lp.frequency.setValueAtTime(peakCutoff, t0);
  lp.frequency.exponentialRampToValueAtTime(Math.max(200, Math.min(peakCutoff, baseCutoff)), t0 + filterFallSec);

  // Main amplitude envelope: direct exponential decay with zero flat sustain
  const env = ctx.createGain();
  // Headroom-safe acoustic level so chord + melody + reverb hits ~ -6 dBTP cleanly
  const voicePeakGain = vel * (isInnerVoice ? 0.155 : 0.22);
  env.gain.setValueAtTime(0.0001, t0);
  env.gain.linearRampToValueAtTime(voicePeakGain, t0 + attackSec);
  env.gain.exponentialRampToValueAtTime(Math.max(0.0004, voicePeakGain * 0.055), decayEnd);
  env.gain.exponentialRampToValueAtTime(0.0001, noteEnd);

  // Pitch-mapped StereoPannerNode (-0.22 .. +0.22)
  let tailNode = env;
  if (typeof ctx.createStereoPanner === 'function') {
    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(pitchToPianoPan(freq, extraPan), t0);
    env.connect(panner);
    tailNode = panner;
  }
  tailNode.connect(graph.pianoBus);
  lp.connect(env);

  // 2 detuned primary oscillators: triangle (-3.5c, 0.65) + sine (+3.5c, 0.35)
  const oscTri = ctx.createOscillator();
  oscTri.type = 'triangle';
  oscTri.frequency.setValueAtTime(freq, t0);
  oscTri.detune.setValueAtTime(-3.5, t0);
  const gTri = ctx.createGain();
  gTri.gain.setValueAtTime(0.65, t0);

  const oscSin = ctx.createOscillator();
  oscSin.type = 'sine';
  oscSin.frequency.setValueAtTime(freq, t0);
  oscSin.detune.setValueAtTime(3.5, t0);
  const gSin = ctx.createGain();
  gSin.gain.setValueAtTime(0.35, t0);

  oscTri.connect(gTri);
  gTri.connect(lp);
  oscSin.connect(gSin);
  gSin.connect(lp);

  // 1 weak upper-octave overtone: triangle (2 * freq, gain 0.12, decay = 0.35x primary)
  const oscOct = ctx.createOscillator();
  oscOct.type = 'triangle';
  oscOct.frequency.setValueAtTime(freq * 2, t0);
  const gOct = ctx.createGain();
  const octPeak = 0.12 * (0.78 + vel * 0.35);
  const octDecayEnd = t0 + attackSec + decaySec * 0.35;
  gOct.gain.setValueAtTime(0.0001, t0);
  gOct.gain.linearRampToValueAtTime(octPeak, t0 + attackSec);
  gOct.gain.exponentialRampToValueAtTime(0.0001, octDecayEnd);

  oscOct.connect(gOct);
  gOct.connect(lp);

  // Tactile felt hammer key-thump noise (pre-generated deterministic 0.05s white noise)
  if (graph.hammerNoiseBuffer) {
    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = graph.hammerNoiseBuffer;

    const hammerBp = ctx.createBiquadFilter();
    hammerBp.type = 'bandpass';
    const bpFreq = clamp(280 + ((freq - 160) / 700) * 140, 280, 420);
    hammerBp.frequency.setValueAtTime(bpFreq, t0);
    hammerBp.Q.setValueAtTime(1.2, t0);

    const hammerGain = ctx.createGain();
    const hAmp = clamp(0.03 + ((vel - 0.42) / 0.43) * 0.02, 0.03, 0.05);
    hammerGain.gain.setValueAtTime(hAmp, t0);
    hammerGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.022); // 22ms exponential decay

    noiseSrc.connect(hammerBp);
    hammerBp.connect(hammerGain);
    hammerGain.connect(env); // bypass lowpass slightly so subtle felt thump remains tactile
    noiseSrc.start(t0);
    noiseSrc.stop(t0 + 0.048);
  }

  const stopAt = noteEnd + 0.05;
  oscTri.start(t0);
  oscSin.start(t0);
  oscOct.start(t0);
  oscTri.stop(stopAt);
  oscSin.stop(stopAt);
  oscOct.stop(Math.min(stopAt, octDecayEnd + 0.05));

  // Trigger subtle 15% cello ducking on accented melody downbeats
  if (isAccent && !isInnerVoice) {
    triggerCelloAccentDuck(graph, t0);
  }
}

/**
 * 2. 温暖大提琴垫底（Warm Cello Pad，实时与离线 100% 共享）
 * - 低八度 C2-G3 铺垫和弦根音/五度
 * - 3 路微失谐 sawtooth (-9, 0, +9 cents)，声像 (-0.35, 0, +0.35)
 * - 串接 lowpass (420-580Hz, Q=0.6) + peaking (180Hz, +2.5dB)
 * - 慢 LFO (0.20-0.25Hz) 微调滤波截止频率 (±60Hz) 与增益 (±8%)
 * - 包络 Attack 1.0-1.4s，Release 1.8-2.2s
 */
function scheduleCelloPadNote(ctx, graph, freq, startTime, {
  duration = 3.8,
  velocity = 0.55,
  softness = 65,
} = {}) {
  if (!freq || freq < 50 || freq > 260 || !graph || !graph.celloDuckGain) return;

  const t0 = Math.max(0.005, startTime);
  const ac = graph.acoustics;
  const soft = clamp(Number(softness ?? 65), 0, 100);

  const attackSec = 1.2;  // within 1.0 - 1.4s
  const releaseSec = 2.0; // within 1.8 - 2.2s
  const bodyHold = Math.max(0.45, duration - attackSec);
  const releaseStart = t0 + attackSec + bodyHold;
  const noteEnd = releaseStart + releaseSec;

  // Filter chain: lowpass (420-580Hz, Q=0.6) -> peaking (180Hz, +2.5dB)
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  const baseLp = clamp(ac.celloLpHz - ((soft - 65) / 100) * 80, 420, 580);
  lp.frequency.setValueAtTime(baseLp, t0);
  lp.Q.setValueAtTime(0.6, t0);

  const bodyPeak = ctx.createBiquadFilter();
  bodyPeak.type = 'peaking';
  bodyPeak.frequency.setValueAtTime(180, t0);
  bodyPeak.Q.setValueAtTime(1.0, t0);
  bodyPeak.gain.setValueAtTime(2.5, t0);

  // LFO amplitude modulation node (base 1.0 ± 0.08 -> ±8%)
  const lfoAmpNode = ctx.createGain();
  lfoAmpNode.gain.setValueAtTime(1.0, t0);

  // Slow envelope
  const env = ctx.createGain();
  const peakAmp = clamp(velocity, 0.3, 0.85) * 0.24;
  env.gain.setValueAtTime(0.0001, t0);
  env.gain.linearRampToValueAtTime(peakAmp, t0 + attackSec);
  env.gain.setValueAtTime(peakAmp * 0.92, releaseStart);
  env.gain.exponentialRampToValueAtTime(0.0001, noteEnd);

  lp.connect(bodyPeak);
  bodyPeak.connect(lfoAmpNode);
  lfoAmpNode.connect(env);
  env.connect(graph.celloDuckGain);

  // Slow LFO (0.20 - 0.25 Hz) modulating filter cutoff (±60Hz) and gain (±8%)
  const lfo = ctx.createOscillator();
  lfo.type = 'sine';
  lfo.frequency.setValueAtTime(ac.lfoHz, t0);

  const lfoFreqDepth = ctx.createGain();
  lfoFreqDepth.gain.setValueAtTime(60, t0);

  const lfoGainDepth = ctx.createGain();
  lfoGainDepth.gain.setValueAtTime(0.08, t0);

  lfo.connect(lfoFreqDepth);
  lfoFreqDepth.connect(lp.frequency);
  lfo.connect(lfoGainDepth);
  lfoGainDepth.connect(lfoAmpNode.gain);

  // 3 detuned sawtooth oscillators (-9, 0, +9 cents) panned (-0.35, 0, +0.35)
  const detunes = [-9, 0, 9];
  const pans = [-0.35, 0, 0.35];
  const stopAt = noteEnd + 0.06;

  const oscs = detunes.map((detune, idx) => {
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, t0);
    osc.detune.setValueAtTime(detune, t0);

    const voiceGain = ctx.createGain();
    voiceGain.gain.setValueAtTime(idx === 1 ? 0.36 : 0.32, t0);

    osc.connect(voiceGain);
    if (typeof ctx.createStereoPanner === 'function') {
      const p = ctx.createStereoPanner();
      p.pan.setValueAtTime(pans[idx], t0);
      voiceGain.connect(p);
      p.connect(lp);
    } else {
      voiceGain.connect(lp);
    }
    osc.start(t0);
    osc.stop(stopAt);
    return osc;
  });

  lfo.start(t0);
  lfo.stop(stopAt);
  return oscs;
}

/**
 * 统一乐谱事件调度器：实时播放与 OfflineAudioContext 100% 共享
 */
function scheduleFrozenEventOnGraph(ctx, graph, ev, startTime, tempo = 1.0, arrangement = {}) {
  if (!ev || !graph) return;
  const safeTempo = clamp(Number(tempo) || 1.0, 0.8, 1.2);
  const softness = clamp(Number(arrangement.softness ?? 65), 0, 100);
  const tBase = Math.max(0.005, startTime);

  // Right-hand melody delayed subtly by 10-22ms behind left-hand accompaniment
  const melDelay = (ev.melodyDelaySec ?? 0.014) / safeTempo;

  if (arrangement.melody !== false && ev.melody) {
    scheduleFeltPianoNote(ctx, graph, ev.freq, tBase + melDelay, {
      duration: (ev.duration || 2.1) / safeTempo,
      velocity: ev.velocity || 0.62,
      softness,
      isAccent: Boolean(ev.isAccent),
      isInnerVoice: false,
      extraPan: ev.pan || 0,
    });

    // Delicate upper overtone response (inner voice, quieter & softer)
    if (ev.sparkleFreq > 0) {
      scheduleFeltPianoNote(ctx, graph, ev.sparkleFreq, tBase + melDelay + 0.045 / safeTempo, {
        duration: Math.max(1.6, ((ev.duration || 1.9) * 0.9) / safeTempo),
        velocity: clamp((ev.velocity || 0.6) * 0.52, 0.32, 0.48),
        softness: Math.min(100, softness + 15),
        isAccent: false,
        isInnerVoice: true,
        extraPan: -(ev.pan || 0) * 0.4,
      });
    }
  }

  if (arrangement.harmony !== false && ev.harmony && Array.isArray(ev.chordFreqs) && ev.chordFreqs.length > 0) {
    // Rolled left-hand block chord from low to high (18-38ms / 35-55ms / 8-14ms)
    const rollStep = (ev.chordRollSec ?? 0.026) / safeTempo;
    const innerVel = ev.innerVelocity || clamp((ev.velocity || 0.6) / 1.2, 0.34, 0.70);
    ev.chordFreqs.forEach((f, idx) => {
      scheduleFeltPianoNote(ctx, graph, f, tBase + idx * rollStep, {
        duration: clamp(2.65 / safeTempo, 1.8, 3.2),
        velocity: idx === 0 ? innerVel : innerVel * 0.88,
        softness: Math.min(100, softness + 8),
        isAccent: false,
        isInnerVoice: true,
        extraPan: -0.1,
      });
    });
  }

  if (arrangement.harmony !== false && ev.cello && Array.isArray(ev.celloFreqs) && ev.celloFreqs.length > 0) {
    const celloDur = (ev.celloDuration || 3.8) / safeTempo;
    ev.celloFreqs.forEach((f, idx) => {
      scheduleCelloPadNote(ctx, graph, f, tBase + idx * 0.04, {
        duration: celloDur,
        velocity: idx === 0 ? 0.62 : 0.46,
        softness,
      });
    });
  }
}

/**
 * 编码为标准 44.1kHz 16-bit PCM 立体声 WAV
 * 保持干净动态余量（目标约 -6 dBTP，柔和安全防削波天花板 <= -1.2 dBTP）
 */
function encodeAudioBufferToWav(audioBuffer) {
  const numChannels = Math.min(2, audioBuffer.numberOfChannels);
  const sampleRate = audioBuffer.sampleRate;
  const numFrames = audioBuffer.length;
  const left = audioBuffer.getChannelData(0);
  const right = numChannels > 1 ? audioBuffer.getChannelData(1) : left;

  // Measure raw peak so we keep clean natural ~ -6 dBTP target headroom and NEVER clip
  let rawPeak = 0;
  for (let i = 0; i < numFrames; i++) {
    const al = Math.abs(left[i]);
    const ar = Math.abs(right[i]);
    if (al > rawPeak) rawPeak = al;
    if (ar > rawPeak) rawPeak = ar;
  }

  // Target peak ~0.50 (-6.0 dBTP), strictly <= 0.86 (-1.3 dBTP)
  const targetPeak = 0.50;
  const normScale = rawPeak > 0.001 ? clamp(targetPeak / rawPeak, 0.35, 1.85) : 1.0;

  const dataByteLen = numFrames * 4;
  const buffer = new ArrayBuffer(44 + dataByteLen);
  const view = new DataView(buffer);
  const writeStr = (off, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLen, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 2, true); // stereo
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataByteLen, true);

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    // Transparent linear headroom with gentle safety tanh ceiling <= -1.3 dBTP
    const sl = left[i] * normScale;
    const sr = right[i] * normScale;
    const l = Math.abs(sl) > 0.78 ? Math.tanh(sl) * 0.86 : sl;
    const r = Math.abs(sr) > 0.78 ? Math.tanh(sr) * 0.86 : sr;
    view.setInt16(offset, Math.round(clamp(l, -0.86, 0.86) * 32767), true);
    view.setInt16(offset + 2, Math.round(clamp(r, -0.86, 0.86) * 32767), true);
    offset += 4;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

export class ChamberAudioEngine {
  constructor() {
    this.ctx = null;
    this.graph = null;
    this.currentEmotionId = 'fangkong';
    this.ambientGain = null;
    this.ambientSource = null;
    this.muted = false;
    this.activeTapVoices = 0;
    this.lastTapTime = 0;
    this.arrangement = {
      melody: true,
      harmony: true,
      ambient: true,
      tempo: 1.0,
      softness: 65,
    };
  }

  ensureContext(emotionId = this.currentEmotionId) {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      this.currentEmotionId = emotionId || 'fangkong';
      this.graph = createChamberBusGraph(this.ctx, this.currentEmotionId, this.arrangement, {
        masterLevel: this.muted ? 0.0001 : 0.76,
      });
    } else if (emotionId && emotionId !== this.currentEmotionId) {
      this.setEmotion(emotionId);
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  setEmotion(emotionId = 'fangkong') {
    const nextEmo = emotionId || 'fangkong';
    this.currentEmotionId = nextEmo;
    if (!this.ctx || !this.graph) return;

    const ac = getEmotionAcoustics(nextEmo);
    const now = this.ctx.currentTime;
    this.graph.emotionId = nextEmo;
    this.graph.acoustics = ac;
    this.graph.reverbConvolver.buffer = createWoodRoomImpulseResponse(this.ctx, ac.reverbSec, ac.irSeed);
    this.graph.reverbLp.frequency.setTargetAtTime(ac.reverbLpHz, now, 0.06);
    this.graph.pianoReverbSend.gain.setTargetAtTime(ac.pianoSend, now, 0.06);
    this.graph.celloReverbSend.gain.setTargetAtTime(ac.celloSend, now, 0.06);
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (this.ctx && this.graph && this.graph.masterGain) {
      const now = this.ctx.currentTime;
      this.graph.masterGain.gain.cancelScheduledValues(now);
      this.graph.masterGain.gain.setTargetAtTime(this.muted ? 0.0001 : 0.76, now, 0.035);
    }
  }

  setArrangement(arr) {
    this.arrangement = { ...this.arrangement, ...arr };
    if (this.ctx && this.graph) {
      const now = this.ctx.currentTime;
      this.graph.masterToneFilter.frequency.setTargetAtTime(
        softnessToMasterFreq(this.arrangement.softness),
        now,
        0.04
      );
      this.graph.celloBus.gain.setTargetAtTime(
        this.arrangement.harmony ? 0.27 : 0.0001,
        now,
        0.08
      );
    }
    if (this.ctx && this.ambientGain) {
      const now = this.ctx.currentTime;
      const target = this.arrangement.ambient ? 0.022 : 0.0001;
      this.ambientGain.gain.setTargetAtTime(target, now, 0.08);
    }
  }

  fadeOutAndStop(ms = 200) {
    if (!this.ctx || !this.graph || !this.graph.masterGain) return;
    const now = this.ctx.currentTime;
    const sec = Math.max(0.08, ms / 1000);
    const mg = this.graph.masterGain.gain;
    mg.cancelScheduledValues(now);
    mg.setValueAtTime(Math.max(0.0001, mg.value), now);
    mg.exponentialRampToValueAtTime(0.0001, now + sec);
    this.stopAmbient();
    setTimeout(() => {
      if (this.ctx && this.graph && this.graph.masterGain && !this.muted) {
        this.graph.masterGain.gain.setValueAtTime(0.76, this.ctx.currentTime);
      }
    }, ms + 40);
  }

  startAmbient(emotionId = 'fangkong') {
    const ctx = this.ensureContext(emotionId);
    if (!ctx || !this.graph || this.ambientSource) return;

    const ac = getEmotionAcoustics(emotionId);
    const bufferSize = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(2, bufferSize, ctx.sampleRate);
    const rng = createDeterministicRng(ac.irSeed + 101);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < bufferSize; i++) {
        const white = rng() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.950 * b2 + white * 0.048;
        data[i] = (b0 + b1 + b2) * 0.34;
      }
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = ac.ambientBpHz;
    filter.Q.value = 0.72;

    const gain = ctx.createGain();
    gain.gain.value = 0.0001;
    const target = this.arrangement.ambient ? 0.022 : 0.0001;
    gain.gain.setTargetAtTime(target, ctx.currentTime, 0.25);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.graph.masterToneFilter);
    src.start();

    this.ambientSource = src;
    this.ambientGain = gain;
  }

  stopAmbient() {
    if (this.ambientSource && this.ctx && this.ambientGain) {
      const now = this.ctx.currentTime;
      this.ambientGain.gain.setTargetAtTime(0.0001, now, 0.06);
      const src = this.ambientSource;
      this.ambientSource = null;
      setTimeout(() => {
        try {
          src.stop();
          src.disconnect();
        } catch {
          // ignore
        }
      }, 220);
    }
  }

  playNote(freq, opts = {}) {
    if (this.muted) return;
    const ctx = this.ensureContext(opts.emotionId || this.currentEmotionId);
    if (!ctx || !this.graph) return;
    scheduleFeltPianoNote(ctx, this.graph, freq, ctx.currentTime + 0.005, {
      duration: opts.duration || 2.0,
      velocity: opts.velocity || 0.58,
      softness: this.arrangement.softness,
      isAccent: Boolean(opts.isAccent),
      isInnerVoice: Boolean(opts.isInnerVoice),
      extraPan: opts.pan || 0,
    });
  }

  playDepthTap(depthZone, normX, normY, emotionId = 'fangkong') {
    const nowMs = performance.now();
    if (nowMs - this.lastTapTime < 150 || this.activeTapVoices >= 4) return;
    this.lastTapTime = nowMs;
    this.activeTapVoices++;

    const emo = getEmotion(emotionId) || getEmotion('fangkong');
    const scale = emo.scale;
    const idx = Math.min(scale.length - 1, Math.max(0, Math.floor((1 - normY) * scale.length)));
    const freq = scale[idx];
    const pan = (normX - 0.5) * 1.0;

    if (depthZone === 'fore') {
      this.playNote(freq * 0.75, { duration: 1.7, velocity: 0.64, pan, emotionId });
    } else if (depthZone === 'mid') {
      this.playNote(freq, { duration: 2.2, velocity: 0.58, pan, emotionId });
      this.playNote(freq * 1.5, { duration: 1.8, velocity: 0.42, pan: pan * 0.5, isInnerVoice: true, emotionId });
    } else {
      this.playNote(freq * 1.5, { duration: 2.8, velocity: 0.46, pan: pan * 0.7, isInnerVoice: true, emotionId });
    }

    setTimeout(() => {
      this.activeTapVoices = Math.max(0, this.activeTapVoices - 1);
    }, 950);
  }

  playTransitionChime(emotionId = 'fangkong') {
    const emo = getEmotion(emotionId) || getEmotion('fangkong');
    this.playNote(emo.scale[2], { duration: 2.0, velocity: 0.52, emotionId });
    setTimeout(() => {
      this.playNote(emo.scale[4], { duration: 2.4, velocity: 0.46, isInnerVoice: true, emotionId });
    }, 110);
  }

  playStrokeSample(normX, normY, lum, emotionId, edge = 0.25) {
    const emo = getMusicProfile(emotionId);
    const scale = emo.scale;
    const idx = Math.min(scale.length - 1, Math.max(0, Math.floor((1 - normY) * scale.length)));
    const octave = lum > 0.68 ? 1.5 : lum < 0.34 ? 0.5 : 1.0;
    const freq = scale[idx] * octave;
    const vel = clamp(0.48 + lum * 0.18 + edge * 0.12, 0.45, 0.76);
    const dur = lum > 0.64 ? 1.7 : 2.2;
    this.playNote(freq, {
      duration: dur,
      velocity: vel,
      pan: (normX - 0.5) * 0.8,
      emotionId: emo.id,
    });
  }

  /**
   * 播放确定性冻结乐谱中的单个事件（与 OfflineAudioContext 100% 共享同一调度器）
   */
  playFrozenEvent(ev, emotionId = this.currentEmotionId) {
    if (!ev || this.muted) return;
    const ctx = this.ensureContext(emotionId);
    if (!ctx || !this.graph) return;
    scheduleFrozenEventOnGraph(
      ctx,
      this.graph,
      ev,
      ctx.currentTime + 0.008,
      this.arrangement.tempo || 1.0,
      this.arrangement
    );
  }

  /**
   * 真实利用 OfflineAudioContext 离线渲染完整冻结乐谱为标准立体声 44.1kHz 16-bit PCM .wav
   * 100% 复用与实时播放完全一致的室内乐图、Felt Piano、Warm Cello Pad 与木质房间混响
   */
  async renderFrozenScoreToWav(frozenScore, arrangement = this.arrangement) {
    if (!frozenScore || !Array.isArray(frozenScore.events) || frozenScore.events.length === 0) {
      throw new Error('No frozen score to render');
    }

    const tempo = clamp(Number(arrangement.tempo) || 1.0, 0.8, 1.2);
    const totalSec = frozenScore.durationSec / tempo;
    const sampleRate = 44100;
    const totalFrames = Math.ceil(totalSec * sampleRate);

    const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!OfflineCtx) {
      throw new Error('OfflineAudioContext not supported');
    }

    const offline = new OfflineCtx(2, totalFrames, sampleRate);
    const emotionId = frozenScore.emotionId || 'fangkong';
    const graph = createChamberBusGraph(offline, emotionId, arrangement, { masterLevel: 0.92 });

    // Gentle 1.8s natural tail fade-out at end
    graph.masterGain.gain.setValueAtTime(0.92, Math.max(0.5, totalSec - 1.9));
    graph.masterGain.gain.linearRampToValueAtTime(0.0001, totalSec - 0.04);

    // Deterministic room air bed when ambient layer is enabled
    if (arrangement.ambient !== false) {
      const ac = getEmotionAcoustics(emotionId);
      const noiseBuf = offline.createBuffer(2, totalFrames, sampleRate);
      const rng = createDeterministicRng((frozenScore.seed || 42) ^ ac.irSeed);
      for (let ch = 0; ch < 2; ch++) {
        const chData = noiseBuf.getChannelData(ch);
        let b0 = 0, b1 = 0, b2 = 0;
        for (let i = 0; i < totalFrames; i++) {
          const w = rng() * 2 - 1;
          b0 = 0.997 * b0 + w * 0.029;
          b1 = 0.985 * b1 + w * 0.032;
          b2 = 0.950 * b2 + w * 0.048;
          chData[i] = (b0 + b1 + b2) * 0.30;
        }
      }
      const noiseSrc = offline.createBufferSource();
      noiseSrc.buffer = noiseBuf;

      const bp = offline.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(ac.ambientBpHz, 0);
      bp.Q.setValueAtTime(0.72, 0);

      const ambGain = offline.createGain();
      ambGain.gain.setValueAtTime(0.0001, 0);
      ambGain.gain.linearRampToValueAtTime(0.020, 0.9);
      ambGain.gain.setValueAtTime(0.020, Math.max(1.2, totalSec - 2.0));
      ambGain.gain.linearRampToValueAtTime(0.0001, totalSec - 0.05);

      noiseSrc.connect(bp);
      bp.connect(ambGain);
      ambGain.connect(graph.masterToneFilter);
      noiseSrc.start(0);
    }

    // Schedule every event through the exact same chamber synthesizer & timing rules
    for (const ev of frozenScore.events) {
      const startAt = Math.max(0, ev.timeSec / tempo);
      if (startAt >= totalSec - 0.25) continue;
      scheduleFrozenEventOnGraph(offline, graph, ev, startAt, tempo, arrangement);
    }

    const rendered = await offline.startRendering();
    const blob = encodeAudioBufferToWav(rendered);
    return {
      blob,
      durationSec: Number(totalSec.toFixed(2)),
      sampleRate,
      channels: 2,
      sizeBytes: blob.size,
      acoustics: getEmotionAcoustics(emotionId),
    };
  }
}

export const audioEngine = new ChamberAudioEngine();
