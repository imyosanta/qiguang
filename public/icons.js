// 5 Emotions pure-flat distinct SVG geometric totems + crisp thin-line UI icons
// Pixel-identical inheritance from 4184 visual baseline + full PRD v2.0 audiovisual mapping

export const EMOTIONS = [
  {
    id: 'fangkong',
    label: '放空',
    color: '#6AB8F7',
    bpm: 68,
    modeName: 'Lydian',
    scale: [293.66, 329.63, 369.99, 415.30, 440.0, 493.88, 554.37, 587.33, 659.25], // D Lydian open airy
    chordDegrees: [[0, 2, 4, 6], [3, 5, 7, 1], [4, 6, 8, 2], [0, 2, 4, 7]],
    damping: 0.11,
    beamRgb: [1.0, 0.90, 0.72],
    tintRgb: [0.98, 0.99, 1.0],
    haloTint: [0.96, 0.84, 0.64],
  },
  {
    id: 'pingjing',
    label: '平静',
    color: '#5AD69D',
    bpm: 74,
    modeName: 'Major7',
    scale: [261.63, 293.66, 329.63, 349.23, 392.0, 440.0, 493.88, 523.25, 587.33], // C Maj7 serene warm
    chordDegrees: [[0, 2, 4, 6], [3, 5, 7, 0], [5, 0, 2, 4], [0, 2, 4, 6]],
    damping: 0.14,
    beamRgb: [0.97, 0.96, 0.84],
    tintRgb: [0.97, 1.0, 0.98],
    haloTint: [0.93, 0.88, 0.68],
  },
  {
    id: 'diluo',
    label: '低落',
    color: '#7B8CDE',
    bpm: 60,
    modeName: 'Dorian9',
    scale: [220.0, 246.94, 261.63, 293.66, 329.63, 369.99, 392.0, 440.0, 493.88], // A Dorian / m9
    chordDegrees: [[0, 2, 4, 6], [3, 5, 7, 1], [2, 4, 6, 8], [0, 2, 4, 8]],
    damping: 0.085,
    beamRgb: [0.96, 0.85, 0.68],
    tintRgb: [0.94, 0.96, 1.0],
    haloTint: [0.94, 0.83, 0.66],
  },
  {
    id: 'jinbeng',
    label: '紧绷',
    color: '#F2836B',
    bpm: 82,
    modeName: 'SusResolving',
    scale: [246.94, 277.18, 329.63, 369.99, 415.30, 440.0, 493.88, 554.37, 659.25], // B/E Sus2-Sus4 resolving
    chordDegrees: [[0, 1, 3, 6], [2, 3, 5, 7], [4, 5, 7, 1], [0, 2, 4, 6]],
    damping: 0.19,
    beamRgb: [0.98, 0.83, 0.70],
    tintRgb: [0.99, 0.98, 0.97],
    haloTint: [0.95, 0.78, 0.62],
  },
  {
    id: 'pibei',
    label: '疲惫',
    color: '#EFC96E',
    bpm: 56,
    modeName: 'WarmPentatonic',
    scale: [196.0, 220.0, 246.94, 293.66, 329.63, 392.0, 440.0, 493.88, 587.33], // G low warm pentatonic
    chordDegrees: [[0, 2, 3, 5], [1, 3, 4, 6], [3, 5, 6, 0], [0, 2, 3, 5]],
    damping: 0.075,
    beamRgb: [0.98, 0.88, 0.68],
    tintRgb: [1.0, 0.98, 0.94],
    haloTint: [0.96, 0.84, 0.60],
  },
];

EMOTIONS.push({...EMOTIONS[0], id:'unknown', label:'说不清', color:'#B8B8C2', bpm:65});

export function getEmotion(id) {
  return EMOTIONS.find((e) => e.id === id) || null;
}

export const NEUTRAL_MOOD = 'neutral';
const neutralMusic = {...getEmotion('pingjing'), id:NEUTRAL_MOOD};
export const getMusicProfile = id => getEmotion(id) || neutralMusic;

/**
 * Pure flat single-color geometric emotion totems (0 shadows, 0 gradients, 5 distinct silhouettes)
 */
export function renderEmotionTotem(id, size = 24) {
  const emo = getEmotion(id);
  if (!emo) return '';
  const c = emo.color;

  switch (id) {
    case 'fangkong':
      return `
        <svg width="${size}" height="${size}" viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <rect x="23.25" y="3" width="17.5" height="58" rx="8.75" fill="${c}" />
          <rect x="23.25" y="3" width="17.5" height="58" rx="8.75" transform="rotate(60 32 32)" fill="${c}" />
          <rect x="23.25" y="3" width="17.5" height="58" rx="8.75" transform="rotate(120 32 32)" fill="${c}" />
        </svg>`;

    case 'pingjing':
      return `
        <svg width="${size}" height="${size}" viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <path fill-rule="evenodd" clip-rule="evenodd"
            d="M32 4C39.2 12.6 42.6 21.8 40.6 32C42.6 42.2 39.2 51.4 32 60C24.8 51.4 21.4 42.2 23.4 32C21.4 21.8 24.8 12.6 32 4ZM4 32C12.6 24.8 21.8 21.4 32 23.4C42.2 21.4 51.4 24.8 60 32C51.4 39.2 42.2 42.6 32 40.6C21.8 42.6 12.6 39.2 4 32ZM32 24.5C27.86 24.5 24.5 27.86 24.5 32C24.5 36.14 27.86 39.5 32 39.5C36.14 39.5 39.5 36.14 39.5 32C39.5 27.86 36.14 24.5 32 24.5Z"
            fill="${c}" />
        </svg>`;

    case 'diluo':
      return `
        <svg width="${size}" height="${size}" viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <path d="M32 6C32 6 12 27.5 12 41.2C12 52.1 20.95 59.5 32 59.5C43.05 59.5 52 52.1 52 41.2C52 27.5 32 6 32 6Z" fill="${c}" />
          <path d="M22.5 41.5C22.5 46.8 26.8 50.8 32 50.8C37.2 50.8 41.5 46.8 41.5 41.5" stroke="#0E1018" stroke-opacity="0.32" stroke-width="3.6" stroke-linecap="round" />
        </svg>`;

    case 'jinbeng':
      return `
        <svg width="${size}" height="${size}" viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <polygon points="32,3 38.5,18.2 53.2,10.8 45.8,25.5 61,32 45.8,38.5 53.2,53.2 38.5,45.8 32,61 25.5,45.8 10.8,53.2 18.2,38.5 3,32 18.2,25.5 10.8,10.8 25.5,18.2" fill="${c}" />
        </svg>`;

    case 'pibei':
      return `
        <svg width="${size}" height="${size}" viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <path d="M7 43C7 29.19 18.19 18 32 18C45.81 18 57 29.19 57 43H7Z" fill="${c}" />
          <rect x="7" y="48.5" width="50" height="7" rx="3.5" fill="${c}" />
        </svg>`;

    default:
      return '';
  }
}

export const UI_ICONS = {
  settings: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><polygon points="12,3 20,7.5 20,16.5 12,21 4,16.5 4,7.5" /><circle cx="12" cy="12" r="3.4" /></svg>`,
  plus: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><line x1="12" y1="4.5" x2="12" y2="19.5" /><line x1="4.5" y1="12" x2="19.5" y2="12" /></svg>`,
  back: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 5 8 12 15 19" /></svg>`,
  close: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><line x1="6" y1="6" x2="18" y2="18" /><line x1="18" y1="6" x2="6" y2="18" /></svg>`,
  pencil: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h16" /><path d="M5.5 16.5L16.2 5.8a1.6 1.6 0 0 1 2.26 2.26L7.8 18.7" /></svg>`,
  photo: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="14" rx="3" /><circle cx="9" cy="10" r="1.4" /><path d="M20.5 15.5l-4.5-4.3-6.5 6.3" /></svg>`,
  soundOn: `<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5.5 6.5 9.5 3.5 9.5 3.5 14.5 6.5 14.5 11 18.5 11 5.5" /><path d="M15.2 8.8a4.6 4.6 0 0 1 0 6.4" /><path d="M18.2 6.2a8.2 8.2 0 0 1 0 11.6" /></svg>`,
  soundOff: `<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5.5 6.5 9.5 3.5 9.5 3.5 14.5 6.5 14.5 11 18.5 11 5.5" /><line x1="15.5" y1="9.5" x2="20.5" y2="14.5" /><line x1="20.5" y1="9.5" x2="15.5" y2="14.5" /></svg>`,
  export: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11" /><polyline points="7.8 8.2 12 4 16.2 8.2" /><path d="M5 14.5v3.5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3.5" /></svg>`,
  redraw: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12a8 8 0 1 1-2.34-5.66" /><polyline points="20 4 20 8.5 15.5 8.5" /></svg>`,
  bookmark: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 4.5h11a1 1 0 0 1 1 1v14.5l-6.5-4.2-6.5 4.2V5.5a1 1 0 0 1 1-1z" /></svg>`,
  bookmarkFilled: `<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" fill-opacity="0.26" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 4.5h11a1 1 0 0 1 1 1v14.5l-6.5-4.2-6.5 4.2V5.5a1 1 0 0 1 1-1z" /></svg>`,
  handTouch: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 11.5V6.2a1.3 1.3 0 0 1 2.6 0v4.3" /><path d="M12.1 9.5a1.3 1.3 0 0 1 2.6 0v1.6" /><path d="M14.7 10.6a1.3 1.3 0 0 1 2.5.4v2.6c0 3.7-2.4 6.4-5.7 6.4-2.5 0-4.4-1.4-5.7-3.8l-1.5-2.7a1.3 1.3 0 0 1 2.2-1.3L9.5 15" /><path d="M7.2 4.8A5.2 5.2 0 0 1 14.3 4.8" /></svg>`,
  play: `<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M8.5 5.4c0-.9 1-1.4 1.7-.9l9.2 6.6c.6.4.6 1.4 0 1.8l-9.2 6.6c-.7.5-1.7 0-1.7-.9V5.4z" /></svg>`,
  pause: `<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><rect x="6.5" y="5" width="3.8" height="14" rx="1.2" /><rect x="13.7" y="5" width="3.8" height="14" rx="1.2" /></svg>`,
  more: `<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><circle cx="6" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="18" cy="12" r="1.6" /></svg>`,
  workArt: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M3 15l5-4 4 3 4-4 5 5" /></svg>`,
  workMusic: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V6l11-2v12" /><circle cx="6.5" cy="18" r="2.5" /><circle cx="17.5" cy="16" r="2.5" /></svg>`,
  workArtLarge: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="4.5" width="17" height="15" rx="3" /><path d="M3.5 15l4.8-3.8 3.7 2.8 3.6-3.6 4.9 4.6" /></svg>`,
  workMusicLarge: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M9 17.5V6l10.5-2v11.5" /><circle cx="6.8" cy="17.5" r="2.2" /><circle cx="17.3" cy="15.5" r="2.2" /></svg>`,
};
