export const moves = [
  { name: 'Turn L / R', axis: 'yaw', ms: 2400, keys: [0, 30, 0, -30, 0] },
  { name: 'Nod yes', axis: 'pitch', ms: 1600, keys: [0, -16, 9, -10, 0] },
  { name: 'Tilt', axis: 'roll', ms: 2200, keys: [0, 17, 0, -17, 0] },
  { name: 'Quick turn', axis: 'yaw', ms: 1050, keys: [0, -24, 26, 0, 0] },
] as const;
export type Move = { name:string;axis:"yaw"|"pitch"|"roll";ms:number;keys:readonly number[] };
// Add only to this frame's borrowed pose, never to the editor or its timeline.
export function headPath(move: Move) {
  let start: number | undefined, release: number | undefined;
  let last = 0, from = 0, stopping = false, done = false;
  const ease = (x: number) => x * x * (3 - 2 * x);
  return {
    move,
    get done() { return done; },
    stop() { if (!stopping) { stopping = true; from = last; } },
    sample(t: number) {
      start ??= t;
      if (done) return 0;
      if (stopping) {
        release ??= t;
        const u = Math.min(1, (t - release) / 220);
        done = u >= 1;
        return done ? 0 : from * (1 - ease(u));
      }
      const x = (t - start) / move.ms * (move.keys.length - 1);
      if (x >= move.keys.length - 1) { done = true; return 0; }
      const i = Math.floor(x);
      return last = move.keys[i] + (move.keys[i + 1] - move.keys[i]) * ease(x - i);
    },
  };
}
export type HeadTest = ReturnType<typeof headPath>;
