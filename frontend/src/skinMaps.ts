import * as T from "three";

// Schema for the *loaded* avatar. Reserved external entries use GNM local UVs,
// not the source camera or a different head atlas. No URL fetch at render time.
export type SkinMap = {
  path: string | null;
  space: "sRGB" | "linear";
  size: number[];
  frame: "1001" | "tangent +Y" | "tangent -Y" | "rest metres";
  source: string;
  fallback: string;
};
export function skinMaps(id: string, image: { width: number; height: number }) {
  const scalar = (fallback: string): SkinMap => ({
    path: null,
    space: "linear",
    size: [],
    frame: "1001",
    source: "regional mask",
    fallback,
  });
  const maps: Record<string, SkinMap> = {
    color: {
      path: "avatar.glb#Skin/baseColorTexture",
      space: "sRGB",
      size: [image.width, image.height],
      frame: "1001",
      source: "avatar before makeup",
      fallback: "A",
    },
    normal: { ...scalar("geometric"), frame: "tangent +Y", source: "optional" },
    slopes: {
      path: "generated:skin-v1",
      space: "linear",
      size: [256, 256],
      frame: "rest metres",
      source: "synthetic RG medium / BA micro",
      fallback: "flat",
    },
    roughness: scalar("0.60"),
    thickness: scalar("opaque"),
    mask: scalar("protected"),
  };
  return { version: 1, id, maps };
}
// Signed height gradients on a periodic 32 mm square. No photo-derived height.
export function slopes() {
  const n = 256,
    data = new Uint8Array(n * n * 4);
  let seed = 345;
  const rand = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (const channel of [0, 2]) {
    const h = new Float32Array(n * n),
      idx = (x: number, y: number) => (y & 255) * n + (x & 255);
    for (let i = 0; i < (channel ? 3200 : 430); i++) {
      const x = n * rand(),
        y = n * rand(),
        r = channel ? 0.62 + 0.56 * rand() : 2 + 2.6 * rand(),
        d = Math.ceil(r * 3);
      for (let j = -d; j <= d; j++)
        for (let k = -d; k <= d; k++) {
          const a = Math.floor(x) + k,
            b = Math.floor(y) + j;
          h[idx(a, b)] -= Math.exp(
            -((a - x) ** 2 + (b - y) ** 2) / (2 * r * r),
          );
        }
    }
    const encode = (v: number) =>
      Math.round(127.5 + 127.5 * Math.tanh(v * (channel ? 1.3 : 2.6)));
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const i = idx(x, y) * 4 + channel;
        data[i] = encode(h[idx(x - 1, y)] - h[idx(x + 1, y)]);
        data[i + 1] = encode(h[idx(x, y - 1)] - h[idx(x, y + 1)]);
      }
  }
  const tex = new T.DataTexture(data, n, n);
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = T.LinearMipmapLinearFilter;
  tex.magFilter = T.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}