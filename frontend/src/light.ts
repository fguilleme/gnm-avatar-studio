import * as T from "three";
export const rigs = {
  studio: [0xfffaff, 1.42, 0xfff7f3, 1.82, 0xd7e6ff, 0.82, 1.46],
  daylight: [0xe2efff, 1.61, 0xfff9ee, 2.1, 0xc0e4ff, 0.64, 1.14],
  warm: [0xffe6ca, 1.45, 0xffcd9c, 2.12, 0xffebdc, 0.78, 0.85],
  cinematic: [0xd8dfff, 0.58, 0xffd5b6, 2.28, 0xa0beff, 0.21, 2.12],
  diagnostic: [0xffffff, 2.1, 0xffffff, 0.82, 0xffffff, 0.8, 0.25],
};
export const lighting = {
  rig: "studio" as keyof typeof rigs,
  exposure: 100,
  reflection: 22,
  tone: "linear",
};
export function readLighting(raw: string | null): typeof lighting {
  if (!raw) return lighting;
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== "object") return lighting;
    const bounded = (n: number, min: number, max: number, fallback: number) =>
      Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
    return {
      rig:
        typeof value.rig === "string" && Object.hasOwn(rigs, value.rig)
          ? value.rig
          : lighting.rig,
      tone: ["linear", "neutral", "film"].includes(value.tone)
        ? value.tone
        : lighting.tone,
      exposure: bounded(value.exposure, 45, 190, lighting.exposure),
      reflection: bounded(value.reflection, 0, 100, lighting.reflection),
    };
  } catch {
    return lighting;
  }
}

export function illuminate(scene: T.Scene, renderer: T.WebGLRenderer) {
  const sky = new T.HemisphereLight(0xffffff, 0xe0dce1),
    key = new T.DirectionalLight(),
    fill = new T.DirectionalLight(),
    rim = new T.DirectionalLight(0xc8dfff);
  scene.add(sky, key, fill, rim);
  fill.position.set(3, 1, 2);
  rim.position.set(1, 2, -3);
  // Local procedural light tent. Three filters it into the roughness mip chain.
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#665950";
  ctx.fillRect(0, 0, 256, 128);
  ctx.fillStyle = "#a2aab5";
  ctx.fillRect(0, 0, 256, 64);
  ctx.fillStyle = "#fff9ed";
  ctx.fillRect(34, 30, 30, 44);
  ctx.fillRect(155, 35, 12, 32);
  const map = new T.CanvasTexture(c);
  map.mapping = T.EquirectangularReflectionMapping;
  map.colorSpace = T.SRGBColorSpace;
  scene.environment = map;
  let prev: typeof lighting | undefined;
  return {
    sky,
    key,
    fill,
    update(l: typeof lighting, bustPortrait = false) {
      if (prev === l) return;
      prev = l;
      const [a, b, d, e, f, g, h] = rigs[l.rig];
      sky.color.setHex(a);
      sky.intensity = b;
      key.color.setHex(d);
      key.intensity = e;
      fill.color.setHex(f);
      fill.intensity = g;
      rim.intensity = h;
      key.position.set(l.rig === "cinematic" ? -5 : -2, 2.7, 4);
      // Fixed opt-in for the private bust viewer. Preserve the saved colors,
      // rim, environment, tone mapping and exposure.
      if (bustPortrait) {
        sky.intensity = 0.94;
        key.intensity = 2.15;
        key.position.set(-2.3, 5, 2.85);
        fill.intensity = 0.60;
        fill.position.set(3, 3.8, 3);
      }
      renderer.toneMapping =
        l.tone === "film"
          ? T.ACESFilmicToneMapping
          : l.tone === "linear"
            ? T.LinearToneMapping
            : T.NeutralToneMapping;
      renderer.toneMappingExposure = l.exposure / 100;
      scene.environmentIntensity = l.reflection / 100;
    },
    dispose() {
      map.dispose();
    },
  };
}
// Skin UDIM 1001 contains the lashes, not a separate set of hairs. During
// closure the few texels above the upper rim stretch across the entire lid.
// Compress that strip towards the moving rim in the shared GNM chart.
// Nothing is baked into the texture; an open eye samples its original UVs.
const lidUV = `
uniform vec2 gnmClosure;
uniform sampler2D lashMap;
uniform vec4 lashInk;
uniform float lashWing;
vec3 gnmLidUV(vec2 uv) {
  vec2 p = uv * 1024.0;
  float blink = p.x > 512.0 ? gnmClosure.x : gnmClosure.y;
  float x = abs(p.x - 512.0) - 75.0;
  if (blink <= 0.0 || abs(x) >= 27.0 || p.y < 336.0 || p.y > 380.0) return vec3(uv, 0.0);
  float rim = 360.0 + x*x * (x < 0.0 ? 0.027 : 0.013 + 0.00034*x);
  float depth = max(0.0, rim - p.y);
  float span = 1.0 - smoothstep(9.0, 26.0, abs(x));
  float slide = min(3.2 * depth, 8.0) * (1.0 - smoothstep(3.0, 22.0, depth));
  // Keep the soft shadow of the original fold above the moving ink.
  float fold = smoothstep(1.0, 4.0, depth) * (1.0-smoothstep(9.0,16.0,depth));
  return vec3(uv - vec2(0.0, slide * span * blink / 1024.0),
             0.92 * fold * (1.0 - smoothstep(16.0,26.0,abs(x))) * smoothstep(0.12,0.83,blink));
}`;

export function tissue(
  mat: T.MeshStandardMaterial,
  closure: T.Vector2,
  liner: ReturnType<typeof import("./lashes").lidInk>,
) {
  const skin = mat.name === "Skin";
  if (!skin && mat.name !== "Tongue") return;
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const ctx = c.getContext("2d")!,
    im = ctx.createImageData(128, 128);
  for (let k = 0; k < im.data.length; k += 4) {
    const x = Math.sin(k * 17.7) * 4357,
      y = Math.sin(k * 2.35) * 7921;
    im.data.set(
      [
        Math.floor((x - Math.floor(x)) * 255),
        Math.floor((y - Math.floor(y)) * 255),
        255,
        255,
      ],
      k,
    );
  }
  ctx.putImageData(im, 0, 0);
  const normal = new T.CanvasTexture(c);
  normal.wrapS = normal.wrapT = T.RepeatWrapping;
  normal.repeat.setScalar(skin ? 6 : 2);
  mat.normalMap = normal;
  mat.normalScale.setScalar(skin ? 0.064 : 0.09);
  if (!skin) return;
  mat.roughness = 0.74;
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, liner.uniforms);
    s.uniforms.gnmClosure = { value: closure };
    s.fragmentShader = (lidUV + "\n" + s.fragmentShader)
      .replace(
        "#include <map_fragment>",
        `#ifdef USE_MAP
          vec3 lid = gnmLidUV(vMapUv);
          vec4 pigment = texture2D(map, lid.xy);
          if (lid.z > 0.0) pigment.rgb = mix(pigment.rgb,
              textureLod(map, vMapUv, log2(float(textureSize(map,0).x)/256.0)).rgb, lid.z);
          // Ink follows the anatomical chart, not the photo de-stretch above.
          if (lashInk.a > 0.) {
            vec2 q=(vMapUv*1024.-vec2(384.,348.))/vec2(256.,32.);
            vec2 stroke=texture2D(lashMap,q).rg;
            float coverage= mix(stroke.r,stroke.g,lashWing);
            if(coverage>0.) {
              vec3 shade=mix(sqrt(max(pigment.rgb,vec3(0.))),sqrt(lashInk.rgb),lashInk.a*coverage);
              pigment.rgb=shade*shade;
            }
          }
          diffuseColor *= pigment;
         #endif`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
 roughnessFactor=clamp(roughnessFactor+.1*(diffuseColor.g-.23)+.09*(texture2D(normalMap,vNormalMapUv).g-.5),.55,.86);`,
      )
      .replace(
        "#include <opaque_fragment>",
        `
 // Low cost warm diffuse wrap on the terminator, not a path-traced BSSRDF.
 float side=1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.);
 outgoingLight=reflectedLight.directDiffuse+reflectedLight.indirectDiffuse+.46*(reflectedLight.directSpecular+reflectedLight.indirectSpecular)
 + diffuseColor.rgb*vec3(.13,.049,.03)*(.23+side);
 #include <opaque_fragment>`,
      );
  };
}
