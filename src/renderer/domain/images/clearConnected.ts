// Fill connected horizontal spans without recursion or a full-size queue.
export function clearConnected(data: Uint8ClampedArray, width: number, height: number,
  seeds: Iterable<number>, inside: (index: number) => boolean): number {
  const stack: number[] = [];
  let removed = 0;
  for (const seed of seeds) {
    if (!inside(seed)) continue;
    stack.push(seed);
    while (stack.length) {
      let i = stack.pop()!;
      if (!inside(i)) continue;
      const start = i - i % width;
      while (i > start && inside(i - 1)) i--;
      let above = false;
      let below = false;
      for (; i < start + width && inside(i); i++) {
        data[i * 4 + 3] = 0;
        removed++;
        const up = i >= width && inside(i - width);
        const down = i + width < width * height && inside(i + width);
        if (up && !above) stack.push(i - width);
        if (down && !below) stack.push(i + width);
        above = up;
        below = down;
      }
    }
  }
  return removed;
}
