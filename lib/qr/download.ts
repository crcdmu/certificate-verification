/** Browser-only helpers. */
function save(url: string, filename: string) {
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
}

const svgBlobUrl = (svg: string) =>
  URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));

export function downloadSVG(svg: string, name = 'qr') {
  const url = svgBlobUrl(svg);
  save(url, `${name}.svg`);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadPNG(svg: string, name = 'qr', pixels = 1024) {
  const url = svgBlobUrl(
    svg.replace(/width="\d+" height="\d+"/, `width="${pixels}" height="${pixels}"`)
  );
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = pixels;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    ctx.drawImage(img, 0, 0, pixels, pixels);
    save(canvas.toDataURL('image/png'), `${name}.png`);
  } finally {
    URL.revokeObjectURL(url);
  }
}
