import * as T from "three";

// Cross sections in mm, from the inside of the folded rib to the chest.
// Half width, front depth, back depth, shoulder height, front drop, shade.
export const sections = [
  [46, 34, 23, 33, 29, 0.22],
  [68, 64, 46, 43, 29, 0.48],
  [71, 67, 49, 44, 29, 1.06],
  [73, 69, 51, 43, 30, 0.9],
  [81, 75, 58, 36, 34, 0.76],
  [82, 75, 59, 34, 34, 0.42],
  [85, 77, 62, 34, 35, 0.93],
  [104, 85, 78, 25, 42, 1],
  [130, 92, 87, 16, 48, 1],
  [156, 99, 94, 10, 56, 1],
  [173, 104, 98, 4, 62, 0.98],
  [184, 108, 101, -3, 68, 0.95],
  [193, 113, 105, -13, 74, 0.93],
  [200, 117, 108, -27, 77, 0.9],
  [206, 120, 110, -48, 70, 0.88],
  [211, 122, 112, -77, 53, 0.85],
  [218, 125, 116, -163, 0, 0.65],
];

// Attached to the neck joint, not the head: only breathing and lean move it.
export function crewNeck() {
  const positions: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  const count = 80;
  for (const [width, front, back, height, drop, shade] of sections) {
    const start = positions.length / 3;
    for (let i = 0; i < count; i++) {
      const a = (2 * Math.PI * i) / count;
      const z = Math.cos(a);
      positions.push(
        width * Math.sin(a),
        height - drop * Math.max(0, z) ** 2,
        z * (z > 0 ? front : back),
      );
      colors.push(shade, shade, shade);
      if (start) {
        const l = start + i,
          r = start + ((i + 1) % count);
        indices.push(l - count, l, r, l - count, r, r - count);
      }
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return new T.Mesh(
    geometry,
    new T.MeshStandardMaterial({
      color: 0x304462,
      roughness: 0.96,
      vertexColors: true,
      side: T.DoubleSide,
    }),
  );
}

// Measure the bind pose once per fit, including live identity edits. The
// neck pivot sits further back on some fits, so depth scales separately.
export function fitCrewNeck(
  top: T.Mesh,
  skin: T.BufferGeometry,
  neck: T.Vector3,
) {
  const v = skin.getAttribute("position");
  let width = 0,
    depth = 0;
  for (let i = 0; i < v.count; i++) {
    const y = v.getY(i) - neck.y;
    if (y >= 0.034 && y < 0.042)
      width = Math.max(width, Math.abs(v.getX(i) - neck.x));
    if (y >= 0.011 && y < 0.019) depth = Math.max(depth, v.getZ(i) - neck.z);
  }
  top.scale.set(
    T.MathUtils.clamp(width / 65, 0.00092, 0.00115),
    0.001,
    T.MathUtils.clamp(depth / 57, 0.0009, 0.00128),
  );
}
