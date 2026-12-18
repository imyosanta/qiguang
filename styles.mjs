import {selectStyle,palette} from './public/style-choice.js';
import {NEUTRAL_MOOD} from './public/icons.js';

export const moods = ['fangkong', 'pingjing', 'diluo', 'jinbeng', 'pibei', 'unknown', NEUTRAL_MOOD];

const recipes = [
  'GRIS-inspired translucent watercolor memory space. Make foreground, middle distance and far distance distinct as overlapping paper-like planes, with suspended pigment, granulated edges and luminous paper reserves. Alternate crystalline geometry and distilled washes.',
  'Opaque urban oil impasto with Hopper-like stillness and Hockney-like legible adjacent hues. Form broad clean light/shadow shapes first, then show palpable palette knife ridges over natural linen.',
  'Risograph spot ink on matte bone paper, two dominant ink hues and a selective third accent, obvious halftone and subtle registration offset. Shape silhouettes and expose paper rather than adding line detail.',
  'Fine dry pastel on warm toothy paper, powdery side strokes, lightly blended cool beyond warm near light, atmospheric separations with selective intact foreground contours.',
  'Contemporary geometric flat editorial art, disciplined curved and straight forms, large opaque colors and precise silhouettes, varied scale, no vector outlines around every object.',
  'Poetic cinematic soft focus, softly diffused existing light with silver or warm halation, tactile fine film grain, a sharp moment within spacious atmospheric depth and gentle bokeh.',
  'Mineral pigment painting on textured paper, matte opaque stone-color layers and selective fine mineral luminosity, shallow pigment relief and muted deep grounds.',
  'Modern minimal relief woodcut, two folded printing values with reserved paper, restrained parallel incision following forms and broad dark flat silhouettes. Keep detail to a few carved light tracks.',
];
export const styles = palette.map((s,i)=>({...s,recipe:recipes[i]}));
export const styleById = new Map(styles.map(style=>[style.id,style]));

export const chooseStyle = (...args) => selectStyle(styles,...args);

export function promptFor(style,mood) {
  const feeling=['airy and quiet','unhurried and calm','subdued and gentle','taut but composed','soft and low-energy','open and reflective','gentle and neutral'][moods.indexOf(mood)];
  return `Transform the supplied photograph into finished artwork. ${style.recipe}
Mood: ${feeling}. Keep the source aspect ratio, composition, camera perspective and depth ordering. Identify the most important visible subject and preserve its pose, outline, complete salient parts, position and relative size. Keep the arrangement of secondary anchors and the source's light direction. Protect distinctive contours and clear near / middle / far planes. Suppress incidental lettering, signage, retail shelving, external air-conditioning units, security grilles and wires if present. Replace those details with coherent surface tones without moving the subject or adding objects. No legible text, signatures, marks resembling writing, or borders. Produce only the full-bleed artwork.`;
}
