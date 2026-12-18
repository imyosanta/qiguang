const banned = /愿你被世界温柔以待|情绪价值|赋能|疗愈身心|系统检测到|本次体验/;
export function valid(result, c) {
  const a = result?.lines;
  if (!Array.isArray(a) || Object.keys(result).length !== 1 || a.length !== 3 || new Set(a).size !== 3) return false;
  return a.every(s => {
    if (typeof s !== 'string') return false;
    const rows = s.split('\n'), flat = rows.join('');
    if (rows.length !== 2 || [...flat].length < 16 || banned.test(flat.replace(/[，。、！]/g,''))) return false;
    if (!rows.every(r => !/[^\p{Unified_Ideograph}，。、！]/u.test(r) && [...r].length <= 24 &&
        [...r.replace(/[，。、！]/g,'')].length >= 6 && !/^(?:第?[一二三四五六七八九十]+)[，。、！]/.test(r))) return false;
    if (c.mode === 'art') return (c.presentation === 'drag' || !/拖|滑动|划动/.test(flat)) &&
      (c.presentation !== 'still' || !/换个角度|切换|视差|错开/.test(flat));
    if (!c.voices.includes('主旋律') && /主旋律|琴音|钢琴/.test(flat)) return false;
    for (const [,num] of flat.matchAll(/([零一二两三四五六七八九十百]+)笔/g)) {
      const digits = num.replace('两','二').replace(/[零一二三四五六七八九]/g,x=>'零一二三四五六七八九'.indexOf(x));
      const [t,u] = digits.split('十');
      if ((u === undefined ? +t : (Number(t)||1)*10+Number(u)) !== c.strokes) return false;
    }
    return true;
  });
}
