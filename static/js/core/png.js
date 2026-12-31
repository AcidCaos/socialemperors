// PNG hecho a mano a partir de los puntos de la imagen, para navegadores que no exportan canvas.
const TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
  let crc = value;
  for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  return crc;
});

function chunk(name, data) {
  const bytes = new Uint8Array(12 + data.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, data.length);
  for (let index = 0; index < 4; index += 1) bytes[4 + index] = name.charCodeAt(index);
  bytes.set(data, 8);
  let crc = 0xffffffff;
  for (let index = 4; index < bytes.length - 4; index += 1) crc = TABLE[(crc ^ bytes[index]) & 255] ^ (crc >>> 8);
  view.setUint32(bytes.length - 4, (crc ^ 0xffffffff) >>> 0);
  return bytes;
}

// `data` son los puntos RGBA de ImageData; la transparencia se descarta.
export async function png({ width, height, data }) {
  const rows = new Uint8Array(height * (width * 3 + 1));
  let to = 0;
  for (let y = 0; y < height; y += 1) {
    rows[to++] = 1; // Cada punto se guarda como diferencia con el de su izquierda: comprime mucho mejor.
    for (let x = 0; x < width; x += 1) {
      const from = (y * width + x) * 4;
      for (let color = 0; color < 3; color += 1) rows[to++] = data[from + color] - (x ? data[from + color - 4] : 0);
    }
  }
  const packed = await new Response(new Blob([rows]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer();
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, 2], 8);
  return new Blob([Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), chunk('IHDR', header), chunk('IDAT', new Uint8Array(packed)), chunk('IEND', new Uint8Array(0))], { type: 'image/png' });
}
