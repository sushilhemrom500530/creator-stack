/** Runs at most `max` tasks at once in this process; the rest wait their turn. For work that holds large files in memory. */
export function createLimiter(max: number) {
  let running = 0;
  const waiting: Array<() => void> = [];
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (running >= max) await new Promise<void>((resolve) => waiting.push(resolve));
    else running++;
    try {
      return await task();
    } finally {
      // A waiting task takes over this place, so the count stays the same.
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  };
}
