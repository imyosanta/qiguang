export function unpack(buffer) {
  const head = new DataView(buffer);
  const meta = head.getUint32(0),
    source = head.getUint32(4),
    background = head.getUint32(8);
  const data = 12 + meta + source + background;
  if (data + 2 * 433 * 577 * 4 !== buffer.byteLength) throw new Error('Invalid depth payload');
  return {
    metrics: JSON.parse(new TextDecoder().decode(buffer.slice(12, 12 + meta))),
    source: new Blob([buffer.slice(12 + meta, 12 + meta + source)], { type: 'image/jpeg' }),
    background: new Blob([buffer.slice(12 + meta + source, data)], { type: 'image/jpeg' }),
    packed: buffer.slice(data),
  };
}
