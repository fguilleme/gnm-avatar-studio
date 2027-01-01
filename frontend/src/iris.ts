// Linear RGB ratios against the source texture luminance, not flat paint.
export const pigments = {
  original: [0,0,0],
  espresso: [.72,.31,.16],
  chestnut: [1.52,.62,.27],
  amber: [2.28,1.30,.32],
  fern: [.54,1.23,.56],
  slate: [.82,1.04,1.19],
  fjord: [.47,.90,1.61],
} as const;
export type Iris = keyof typeof pigments;
export function validIris(value: unknown): Iris {
  return typeof value === 'string' && Object.hasOwn(pigments,value) ? value as Iris : 'original';
}
