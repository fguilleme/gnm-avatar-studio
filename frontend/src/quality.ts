// Reduce fill cost only after sustained missed frames. Never change GNM topology.
export function budget(fps: number, current: number, width: number) {
  if (fps >= 28) return current;
  return Math.min(
    current,
    Math.max(width < 520 ? 0.72 : 0.6, current * Math.sqrt(fps / 34)),
  );
}
