import { clearConnected } from './clearConnected';

type Rgb = [number, number, number];

const distance = (data: Uint8ClampedArray, offset: number, [r, g, b]: Rgb): number =>
  Math.max(Math.abs(data[offset] - r), Math.abs(data[offset + 1] - g), Math.abs(data[offset + 2] - b));

function borderColor(data: Uint8ClampedArray, width: number, height: number) {
  const edge: number[] = [];
  for (let x = 0; x < width; x++) edge.push(x, (height - 1) * width + x);
  for (let y = 1; y < height - 1; y++) edge.push(y * width, (y + 1) * width - 1);

  // A corner can belong to the product. Estimate the backdrop from all four sides.
  const opaque = edge.filter(index => data[4 * index + 3] >= 240);
  if (opaque.length < edge.length / 2) throw new Error('По краям уже есть прозрачность. Оригинал сохранён.');
  const median = (channel: number) =>
    opaque.map(index => data[index * 4 + channel]).sort((a, b) => a - b)[Math.floor(opaque.length / 2)];
  const color: Rgb = [median(0), median(1), median(2)];
  const errors = opaque.map(index => distance(data, 4 * index, color)).sort((a, b) => a - b);
  const spread = errors[Math.floor(errors.length * 0.6)];
  if (spread > 20) throw new Error('Не удалось определить однотонный фон по краям фото.');
  return { color, edge, tolerance: Math.max(12, spread + 8) };
}

// Mutates only the worker's copy. Scanline fill keeps enclosed details of the same color intact.
export function removeSolidBackground(data: Uint8ClampedArray, width: number, height: number): void {
  if (width < 2 || height < 2 || data.length !== width * height * 4) throw new Error('Недостаточный размер фото.');
  const { color, edge, tolerance } = borderColor(data, width, height);
  const inside = (i: number) => data[4 * i + 3] !== 0 && distance(data, 4 * i, color) <= tolerance;
  const removed = clearConnected(data, width, height, edge, inside);

  // Soften only the first mixed pixel on the contour and remove its color spill.
  let hasSubject = false;
  for (let i = 0; i < width * height; i++) {
    const p = i * 4;
    if (!data[p + 3]) continue;
    const delta = distance(data, p, color);
    if (delta > tolerance) hasSubject = true;
    if (delta <= tolerance || delta >= tolerance + 36 || data[p + 3] !== 255) continue;
    // A flat, light-colored product must stay opaque. Feather only toward a stronger interior color.
    const interior = (neighbor: number) => data[neighbor * 4 + 3] && distance(data, neighbor * 4, color) > delta + 12;
    const mixed = (i % width > 0 && i % width < width - 1 &&
      ((!data[p - 1] && interior(i + 1)) || (!data[p + 7] && interior(i - 1)))) ||
      (i >= width && i + width < width * height &&
      ((!data[p - width * 4 + 3] && interior(i + width)) || (!data[p + width * 4 + 3] && interior(i - width))));
    if (!mixed) continue;
    const alpha = (delta - tolerance) / 36;
    for (let c = 0; c < 3; c++) data[p + c] = color[c] + (data[p + c] - color[c]) / alpha;
    data[p + 3] = Math.round(alpha * 255);
  }
  if (!removed || !hasSubject) throw new Error('Фон и объект не удалось разделить. Фото не изменено.');
}
