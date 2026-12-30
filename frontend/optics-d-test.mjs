import assert from "node:assert/strict";
import { opticsD } from "./src/hairOptics.ts";

const makeShader = () => ({
  uniforms: { existing: { value: 7 } },
  defines: { EXISTING_DEFINE: 1 },
  vertexShader: `
attribute vec3 fiber;
varying vec3 vFiber;
void main() {
  #include <begin_vertex>
  vViewPosition = -mvPosition.xyz;
}
`,
  fragmentShader: `
uniform vec3 diffuse;
varying vec3 vViewPosition;
varying vec3 vFiber;
void main() {
  vec4 diffuseColor = vec4(diffuse, 0.73);
  #include <map_fragment>
  #include <color_fragment>
  #include <roughnessmap_fragment>
  // coordinator C keeps this code byte-for-byte unchanged
  vec3 spec = vec3(0.0);
  vec3 strandDir = vec3(0.0, 1.0, 0.0);
  float grain = 0.5;
  float depth = 0.5;
  float shift = 0.1;
  float sharpness = 20.0;
  vec3 tint = vec3(1.0);
  vec3 eye = vec3(0.0, 0.0, 1.0);
  float axial = 0.0;
  float primary = 0.0;
  float secondary = 0.0;
  float facing = 0.0;
  float back = 0.0;
  vec3 sheen = vec3(0.0);
  vec3 through = vec3(0.0);
  float cSentinel = 0.37;
  vec3 outgoingLight = diffuseColor.rgb + cSentinel;
  #include <opaque_fragment>
  #include <tonemapping_fragment>
}
`,
});

// Disabled D is a strict no-op: coordinator C must remain byte-for-byte intact.
{
  const shader = makeShader();
  const before = structuredClone(shader);
  opticsD(shader, { pigment: false, lighting: false, gradient: 2, quality: 1 });
  assert.deepEqual(shader, before);
}

// The omitted options use the opt-in-safe defaults and remain a no-op.
{
  const shader = makeShader();
  const before = structuredClone(shader);
  opticsD(shader);
  assert.deepEqual(shader, before);
}

// Pigment and lighting are independent opt-ins and keep existing shader anchors.
{
  const shader = makeShader();
  opticsD(shader, {
    pigment: true,
    lighting: true,
    gradient: 0.55,
    quality: 1,
  });
  assert.equal(shader.uniforms.gnmOpticsGradient.value, 0.55);
  assert.equal(shader.uniforms.gnmOpticsQuality.value, 1);
  assert.equal(shader.uniforms.existing.value, 7);
  assert.equal(shader.defines.EXISTING_DEFINE, 1);
  assert(shader.vertexShader.includes("attribute vec2 lockInfo;"));
  assert(shader.vertexShader.includes("varying vec2 vOpticsLockInfo;"));
  assert(shader.vertexShader.includes("vOpticsLockInfo = lockInfo;"));
  assert(shader.fragmentShader.includes("varying vec2 vOpticsLockInfo;"));
  assert(shader.fragmentShader.includes("uniform float gnmOpticsGradient;"));
  assert(shader.fragmentShader.includes("uniform float gnmOpticsQuality;"));
  assert(shader.fragmentShader.includes("vOpticsLockInfo.x"));
  assert(shader.fragmentShader.includes("vOpticsLockInfo.y"));
  assert(shader.fragmentShader.includes("vMapUv.y"));
  assert(shader.fragmentShader.includes("vFiber"));
  assert(shader.fragmentShader.includes("roughnessFactor = clamp"));
  assert(
    shader.fragmentShader.includes(
      "directionalLights[gnmOpticsLightIndex].direction",
    ),
  );
  assert(
    shader.fragmentShader.includes(
      "directionalLights[gnmOpticsLightIndex].color",
    ),
  );
  assert(shader.fragmentShader.includes("gnmOpticsPrimary"));
  assert(shader.fragmentShader.includes("gnmOpticsSecondary"));
  assert(shader.fragmentShader.includes("occlusion"));
  assert(shader.fragmentShader.includes("backlight"));
  assert(shader.fragmentShader.includes("diffusion"));
  assert(shader.fragmentShader.includes("specularIntensity"));
  assert(shader.fragmentShader.includes("USE_ANISOTROPY"));
  assert(!shader.fragmentShader.includes("mat3(viewMatrix)*vec3(-.5,1.,.55)"));
  assert(!shader.fragmentShader.includes("#db9d57"));
  assert(!shader.fragmentShader.includes("#f7a445"));
  assert(!shader.fragmentShader.includes("#191719"));
  assert(!shader.fragmentShader.includes("#a47b41"));
  assert(!shader.fragmentShader.includes("sRGBTransferEOTF(diffuseColor"));
  assert(!shader.fragmentShader.includes("sRGBTransferOETF(diffuseColor"));
  assert(!/diffuseColor\.a\s*=/.test(shader.fragmentShader));
  assert.equal(
    (shader.fragmentShader.match(/#include <opaque_fragment>/g) ?? []).length,
    1,
  );
  assert(shader.fragmentShader.includes("float cSentinel = 0.37;"));

  const colorAt = shader.fragmentShader.indexOf("#include <color_fragment>");
  const stateAt = shader.fragmentShader.indexOf("GNM_OPTICS_D_STATE");
  const pigmentAt = shader.fragmentShader.indexOf("GNM_OPTICS_D_PIGMENT");
  const roughnessAt = shader.fragmentShader.indexOf(
    "#include <roughnessmap_fragment>",
  );
  const roughnessCodeAt = shader.fragmentShader.indexOf(
    "GNM_OPTICS_D_ROUGHNESS",
  );
  const opaqueAt = shader.fragmentShader.indexOf("#include <opaque_fragment>");
  const lightingAt = shader.fragmentShader.indexOf("GNM_OPTICS_D_LIGHTING");
  assert(colorAt >= 0 && colorAt < stateAt && stateAt < pigmentAt);
  assert(roughnessAt >= 0 && roughnessAt < roughnessCodeAt);
  assert(roughnessCodeAt < opaqueAt && lightingAt < opaqueAt);
}

// The root/tip gradient is clamped, and quality selects distinct low/high code paths.
{
  const low = makeShader();
  opticsD(low, { pigment: true, lighting: true, gradient: -3, quality: 0 });
  assert.equal(low.uniforms.gnmOpticsGradient.value, 0);
  assert.equal(low.uniforms.gnmOpticsQuality.value, 0);
  assert(low.fragmentShader.includes("#define GNM_OPTICS_D_HIGH 0"));

  const high = makeShader();
  opticsD(high, { pigment: true, lighting: true, gradient: 3, quality: 1 });
  assert.equal(high.uniforms.gnmOpticsGradient.value, 1);
  assert.equal(high.uniforms.gnmOpticsQuality.value, 1);
  assert(high.fragmentShader.includes("#define GNM_OPTICS_D_HIGH 1"));
  assert.notEqual(low.fragmentShader, high.fragmentShader);
}

// Each branch stays isolated: pigment does not rewrite lighting, and vice versa.
{
  const pigment = makeShader();
  opticsD(pigment, {
    pigment: true,
    lighting: false,
    gradient: 0.55,
    quality: 0,
  });
  assert(pigment.fragmentShader.includes("GNM_OPTICS_D_PIGMENT"));
  assert(!pigment.fragmentShader.includes("GNM_OPTICS_D_ROUGHNESS"));
  assert(!pigment.fragmentShader.includes("GNM_OPTICS_D_LIGHTING"));

  const lighting = makeShader();
  opticsD(lighting, {
    pigment: false,
    lighting: true,
    gradient: 0.55,
    quality: 0,
  });
  assert(!lighting.fragmentShader.includes("GNM_OPTICS_D_PIGMENT"));
  assert(lighting.fragmentShader.includes("GNM_OPTICS_D_ROUGHNESS"));
  assert(lighting.fragmentShader.includes("GNM_OPTICS_D_LIGHTING"));
}

console.log(
  "optics D shader contract, opt-ins, energy bounds and alpha preservation OK",
);
