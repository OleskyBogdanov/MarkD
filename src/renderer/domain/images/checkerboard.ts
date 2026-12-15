import { clearConnected } from './clearConnected';

// Detect a baked-in transparency preview. Both axes must repeat with the same
// period and a consistent phase, even when the image was cropped mid-square.
function detectGrid(data: Uint8ClampedArray, width: number, height: number) {
  function tone(index: number) {
    const p = index * 4;
    const value = data[p];
    if (data[p + 3] !== 255 || value < 150 ||
        Math.abs(data[p + 1] - value) > 3 || Math.abs(data[p + 2] - value) > 3) return -1;
    return value;
  }

  for (const corner of [0, width - 1, (height - 1) * width, width * height - 1]) {
    const base = tone(corner);
    if (base < 0) continue;
    const right = corner % width !== 0;
    const bottom = corner >= width;
    function axis(step: number, length: number) {
      let first = 1;
      while (first < length && Math.abs(tone(corner + first * step) - base) <= 3) first++;
      if (first === length) return;
      const alternate = tone(corner + first * step);
      if (alternate < 0 || Math.abs(alternate - base) < 10 || Math.abs(alternate - base) > 75) return;
      let next = first + 1;
      while (next < length && Math.abs(tone(corner + next * step) - alternate) <= 3) next++;
      const size = next - first;
      if (size < 4 || first > size || size * 4 > length) return;
      return { size, alternate, offset: size - first };
    }
    const x = axis(right ? -1 : 1, width);
    const y = axis(bottom ? -width : width, height);
    if (!x || !y || x.size !== y.size || Math.abs(x.alternate - y.alternate) > 3) continue;

    const columns = Uint8Array.from({ length: width }, (_, i) =>
      Math.floor(((right ? width - 1 - i : i) + x.offset) / x.size) % 2);
    const rows = Uint8Array.from({ length: height }, (_, i) =>
      Math.floor(((bottom ? height - 1 - i : i) + y.offset) / y.size) % 2);
    const expected = (i: number) => columns[i % width] === rows[Math.floor(i / width)] ? base : x.alternate;
    const matches = (i: number) => Math.abs(tone(i) - expected(i)) <= 3;
    let hits = 0;
    for (let i = 0; i < width; i++) hits += Number(matches(i)) + Number(matches(i + width * (height - 1)));
    for (let j = 0; j < height; j++) hits += Number(matches(j * width)) + Number(matches((j + 1) * width - 1));
    if (hits >= 0.9 * (width + height) * 2) return { columns, rows, matches };
  }
}

export function removeCheckerboard(data: Uint8ClampedArray, width: number, height: number): boolean {
  if (width < 16 || height < 16) return false;
  const grid = detectGrid(data, width, height);
  if (!grid) return false;
  const { columns, rows, matches } = grid;
  let subject = false;
  for (let i = 0; i < width * height; i++) {
    if (data[4 * i + 3] !== 255) return false;
    if (!subject && !matches(i)) subject = true;
  }
  if (!subject) return false;

  // Seed at real color transitions, including those inside handles and frames.
  // A solid white inscription cannot match both squares at the same transition.
  function* transitions() {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        if ((x > 0 && columns[x] !== columns[x - 1] && matches(i - 1)) ||
            (y > 0 && rows[y] !== rows[y - 1] && matches(i - width))) {
          if (matches(i)) yield i;
        }
      }
    }
  }

  return clearConnected(data, width, height, transitions(), matches) > 0;
}
