import { expect, test } from 'vitest';
import { removeSolidBackground } from '../solidBackground';

const tile = (rows: string[]) => {
  const palette: Record<string, number[]> = {
    W: [252, 251, 250, 255], G: [14, 167, 35, 255], X: [21, 33, 54, 255],
    g: [21, 162, 34, 255], A: [252, 251, 250, 96], E: [225, 228, 230, 255], T: [0, 0, 0, 0]
  };
  return new Uint8ClampedArray([...rows.join('')].flatMap(key => palette[key]));
};

test('uses all borders even when the subject touches two edges and separates the backdrop', () => {
  const data = tile(['GGXgg', 'ggXGG', 'GGXGg', 'ggXgg']);
  removeSolidBackground(data, 5, 4);
  expect([...data.filter((_, i) => i % 4 === 3)]).toEqual(Array(4).fill([0, 0, 255, 0, 0]).flat());
});

test('preserves enclosed highlights and existing alpha, softens mixed boundary pixels', () => {
  const data = tile(['WWWWWWW', 'WEXXXXW', 'WXXWAXW', 'WXXXXXW', 'WWWWWWW']);
  const before = data.slice();
  removeSolidBackground(data, 7, 5);
  expect(data[3]).toBe(0);
  expect(data[8 * 4 + 3]).toBeGreaterThan(0);
  expect(data[8 * 4 + 3]).toBeLessThan(255);
  expect(data.slice(15 * 4, 20 * 4)).toEqual(before.slice(15 * 4, 20 * 4));
});

test('rejects a transparent border, mixed backgrounds and images without a subject', () => {
  expect(() => removeSolidBackground(tile(['TTT', 'TXT', 'TTT']), 3, 3)).toThrow(/прозрачность/);
  expect(() => removeSolidBackground(tile(['GWG', 'WXW', 'GWG']), 3, 3)).toThrow(/однотонный/);
  expect(() => removeSolidBackground(tile(['WWW', 'WWW', 'WWW']), 3, 3)).toThrow(/не удалось разделить/);
});

test('keeps low-contrast solid objects opaque against a white background', () => {
  const data = tile(['WWWWW', 'WEEEW', 'WEEEW', 'WWWWW']);
  removeSolidBackground(data, 5, 4);
  expect([...data.filter((_, i) => i % 4 === 3)].slice(5, 10)).toEqual([0, 255, 255, 255, 0]);
});
