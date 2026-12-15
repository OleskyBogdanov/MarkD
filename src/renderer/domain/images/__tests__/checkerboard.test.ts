import { expect, test } from 'vitest';
import { removeCheckerboard } from '../checkerboard';

const width = 122;
const height = 98;
const index = (x: number, y: number) => 4 * (y * width + x);

function pixels(color: (x: number, y: number) => number) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const value = color(x, y);
      data.set([value, value, value, 255], index(x, y));
    }
  }
  return data;
}

const grid = (x: number, y: number) => (Math.floor((x + 7) / 15) + Math.floor((y + 3) / 15)) % 2 ? 230 : 255;

test('clears cropped transparency squares through a frame while retaining white markings', () => {
  const data = pixels((x, y) => {
    if (x < 15 || x > 110 || y < 15 || y > 80 || (x > 25 && x < 60 && y > 25 && y < 70)) return grid(x, y);
    return x > 70 && x < 100 && y > 30 && y < 50 ? 255 : 25;
  });
  expect(removeCheckerboard(data, width, height)).toBe(true);
  for (const [x, y] of [[0, 0], [10, 4], [40, 35], [30, 60]]) expect(data[index(x, y) + 3]).toBe(0);
  for (const [x, y] of [[20, 45], [75, 35], [87, 42]]) expect(data[index(x, y) + 3]).toBe(255);
});

test('leaves real transparency, plain fills, stripes and empty grids intact', () => {
  const transparent = pixels(grid);
  transparent[index(40, 40) + 3] = 0;
  for (const data of [transparent, pixels(() => 255), pixels(x => grid(x, 0)), pixels(grid)]) {
    const before = data.slice();
    expect(removeCheckerboard(data, width, height)).toBe(false);
    expect(data).toEqual(before);
  }
});
