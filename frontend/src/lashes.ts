import * as T from "three";
import { rims, linerMask, inks, tone, type Makeup } from "./makeup.ts";

// Only the two short strips of the chart need sub-texel coverage. Build once
// on first use, with mipmaps for distant and oblique views. R: rim, G: flick.
export function lidInk() {
  const map = { value: null as T.DataTexture | null },
    ink = new T.Vector4(0, 0, 0, 0),
    wing = { value: 0 };
  function set(m: Makeup) {
    ink.w = (m.liner ?? 0) / 100;
    wing.value = m.wing ? 1 : 0;
    if (!ink.w) return;
    const color = new T.Color(inks[tone(m, "liner")]);
    ink.set(color.r, color.g, color.b, ink.w);
    if (map.value) return;
    const w = 1024,
      h = 128,
      bytes = new Uint8Array(w * h * 2);
    for (let j = 0, k = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const x = 384 + (i + 0.5) / 4,
          y = 348 + (j + 0.5) / 4;
        bytes[k++] = Math.round(255 * linerMask(x, y));
        bytes[k++] = Math.round(255 * linerMask(x, y, true));
      }
    const tex = (map.value = new T.DataTexture(bytes, w, h, T.RGFormat));
    tex.generateMipmaps = true;
    tex.minFilter = T.LinearMipmapLinearFilter;
    tex.magFilter = T.LinearFilter;
    tex.needsUpdate = true;
  }
  return {
    set,
    ink,
    uniforms: { lashMap: map, lashInk: { value: ink }, lashWing: wing },
    dispose: () => map.value?.dispose(),
  };
}

// Sample actual morphed and skinned edge vertices. Never draw a chord between
// the corners, or parent lashes to the rotating eyeball.
export function lashFan(skin: T.SkinnedMesh, head: T.Object3D) {
  const g = skin.geometry,
    ids = g.getAttribute("_gnm_id"),
    uv = g.getAttribute("uv");
  if (!ids || !uv) return;
  const index = new Map<number, number>();
  for (let i = 0; i < ids.count; i++) index.set(ids.getX(i), i);
  const tracks = rims.map((path) =>
    path.map(([id, x, y]) => {
      const i = index.get(id);
      if (
        i === undefined ||
        Math.hypot(uv.getX(i) * 1024 - x, uv.getY(i) * 1024 - y) > 0.1
      )
        return;
      return { i, p: new T.Vector3() };
    }),
  );
  if (tracks.some((path) => path.some((p) => !p))) return;
  const steps = 5,
    count = 44,
    stride = 2 * (steps + 1);
  const geom = new T.BufferGeometry(),
    positions = new T.BufferAttribute(
      new Float32Array(count * 2 * stride * 3),
      3,
    );
  const triangles: number[] = [];
  for (let k = 0; k < count * 2; k++)
    for (let j = 0; j < steps; j++) {
      const a = k * stride + j * 2;
      triangles.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
    }
  geom.setIndex(triangles);
  geom.setAttribute("position", positions.setUsage(T.DynamicDrawUsage));
  const material = new T.MeshBasicMaterial({
    side: T.DoubleSide,
    transparent: true,
    depthWrite: false,
    forceSinglePass: true,
  });
  // A soft transverse profile plus tip fade keeps subpixel tips from
  // breaking into disconnected black dots, especially on compact displays.
  const coords = new Float32Array(count * 2 * stride * 2);
  for (let i = 0; i < coords.length / 2; i++) {
    coords[2 * i] = (i % 2) * 2 - 1;
    coords[2 * i + 1] = Math.floor((i % stride) / 2) / steps;
  }
  geom.setAttribute("lashUV", new T.BufferAttribute(coords, 2));
  material.onBeforeCompile = (s) => {
    s.vertexShader =
      "attribute vec2 lashUV; varying vec2 strand;\n" +
      s.vertexShader.replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nstrand=lashUV;",
      );
    s.fragmentShader =
      "varying vec2 strand;\n" +
      s.fragmentShader.replace(
        "#include <opaque_fragment>",
        `
      diffuseColor.a *= (1.-smoothstep(.15,1.,abs(strand.x)))*(1.-smoothstep(.52,1.,strand.y));
      #include <opaque_fragment>`,
      );
  };
  const mesh = new T.Mesh(geom, material);
  mesh.name = "Upper lash fibres";
  mesh.frustumCulled = false;
  mesh.visible = false;
  head.add(mesh);
  const inv = new T.Matrix4(),
    root = new T.Vector3();
  const noise = (i: number) => {
    const a = Math.sin(i * 17.423 + 3.1) * 32749;
    return a - Math.floor(a);
  };
  const fibres = Array.from({ length: count * 2 }, (_, i) => {
    const t = ((i % count) + 0.5 + 0.72 * (noise(i) - 0.5)) / count;
    const s = 1.6 + t * 12.7;
    return {
      k: Math.floor(s),
      f: s % 1,
      spread: (t - 0.31) * 1.12 + 0.36 * (noise(i + 90) - 0.5),
      length:
        (0.0019 + 0.00325 * Math.sin(t * 2.52)) *
        (0.64 + 0.53 * noise(i + 180)),
      width: 0.67 + 0.55 * noise(i + 270),
      curl: 0.65 + 0.55 * noise(i + 360),
    };
  });
  const black = new T.Color(0x160e11);
  function update(amount: number, closure: T.Vector2) {
    mesh.visible = amount > 0;
    if (!mesh.visible) return;
    const power = amount / 100;
    material.opacity = Math.pow(power, 0.65) * 0.76;
    material.color.setHex(0x513932).lerp(black, power);
    head.updateWorldMatrix(true, false);
    skin.parent?.updateWorldMatrix(true, false);
    skin.updateMatrixWorld(true);
    inv.copy(head.matrixWorld).invert();
    let v = 0;
    for (let side = 0; side < 2; side++) {
      const sign = side === 0 ? 1 : -1,
        shut = closure.getComponent(side),
        track = tracks[side];
      for (const a of track)
        if (a)
          skin
            .getVertexPosition(a.i, a.p)
            .applyMatrix4(skin.matrixWorld)
            .applyMatrix4(inv);
      for (let i = 0; i < count; i++) {
        const { k, f, length, width, spread, curl } = fibres[side * count + i];
        root.lerpVectors(track[k]!.p, track[k + 1]!.p, f);
        const size = length * (0.77 + 0.23 * power);
        for (let j = 0; j <= steps; j++) {
          const u = j / steps,
            l = size * u,
            r = (0.000128 + 0.000102 * power) * width * (1 - 0.34 * u * u);
          const x = root.x + sign * l * spread * (0.63 + 0.37 * u),
            y = root.y + l * (0.18 + 0.59 * curl * u - 1.09 * shut),
            z = root.z + 0.00008 + l * (1 - 0.34 * u);
          positions.setXYZ(v++, x - r, y, z);
          positions.setXYZ(v++, x + r, y, z);
        }
      }
    }
    positions.needsUpdate = true;
  }
  return {
    mesh,
    update,
    dispose() {
      mesh.removeFromParent();
      geom.dispose();
      material.dispose();
    },
  };
}
