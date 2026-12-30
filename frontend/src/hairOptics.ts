import type * as T from "three";

export type OpticsDOptions = {
  pigment: boolean;
  lighting: boolean;
  gradient: number;
  quality: number;
};

const defaultOptions: OpticsDOptions = {
  pigment: false,
  lighting: false,
  gradient: 0.55,
  quality: 0,
};

function finite(value: number | undefined, fallback: number) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function after(source: string, anchor: string, code: string) {
  const at = source.indexOf(anchor);
  return at < 0
    ? source
    : source.slice(0, at + anchor.length) +
        code +
        source.slice(at + anchor.length);
}

function before(source: string, anchor: string, code: string) {
  const at = source.indexOf(anchor);
  return at < 0 ? source : source.slice(0, at) + code + source.slice(at);
}

const vertexPreamble = `
// GNM_OPTICS_D_VERTEX: lockInfo is supplied per ribbon by the coordinator.
attribute vec2 lockInfo;
varying vec2 vOpticsLockInfo;
`;

const fragmentPreamble = `
// GNM_OPTICS_D_FRAGMENT: keep all optics in Three's linear working space.
varying vec2 vOpticsLockInfo;
uniform float gnmOpticsGradient;
uniform float gnmOpticsQuality;
`;

const state = `
// GNM_OPTICS_D_STATE: correlated lock/group/fibre variation, shared by D branches.
vec2 gnmOpticsUv = vec2(0.5);
#ifdef USE_MAP
gnmOpticsUv = vMapUv;
#elif defined(USE_UV)
gnmOpticsUv = vUv;
#endif
float gnmOpticsTip = 0.0;
#ifdef USE_MAP
gnmOpticsTip = 1.0 - clamp(vMapUv.y, 0.0, 1.0);
#elif defined(USE_UV)
gnmOpticsTip = 1.0 - clamp(vUv.y, 0.0, 1.0);
#endif
float gnmOpticsLock = fract(abs(vOpticsLockInfo.x));
float gnmOpticsGroup = clamp(vOpticsLockInfo.y, 0.0, 1.0);
float gnmOpticsFibre = 0.5 + 0.5 * sin(6.2831853 *
  (gnmOpticsUv.x * 11.0 + gnmOpticsUv.y * 3.5 + gnmOpticsLock * 1.7));
float gnmOpticsCorrelated = mix(gnmOpticsGroup, gnmOpticsLock, 0.35);
float gnmOpticsVariation = mix(
  gnmOpticsCorrelated,
  gnmOpticsFibre,
  mix(0.26, 0.48, clamp(gnmOpticsQuality, 0.0, 1.0))
);
float gnmOpticsLuma = max(dot(max(diffuseColor.rgb, vec3(0.0)),
  vec3(0.2126, 0.7152, 0.0722)), 0.0);
`;

const pigment = `
// GNM_OPTICS_D_PIGMENT: one linear-space pigment pass, after map and vertex color.
// diffuseColor already contains Three's map x vertex-colour result. Do not decode
// or tint the source a second time; output colour-space conversion stays in Three.
float gnmOpticsValueMask = smoothstep(0.008, 0.28, gnmOpticsLuma);
float gnmOpticsOrange = clamp((diffuseColor.r - diffuseColor.b) * 1.6, 0.0, 1.0);
float gnmOpticsDeorange = gnmOpticsGradient *
  (0.018 + 0.78 * gnmOpticsOrange) * gnmOpticsValueMask;
float gnmOpticsRootTip = gnmOpticsGradient *
  mix(-0.08, 0.16, gnmOpticsTip) * gnmOpticsValueMask;
float gnmOpticsFibreGain = gnmOpticsGradient *
  (gnmOpticsVariation - 0.5) * 0.25;
vec3 gnmOpticsNeutral = vec3(gnmOpticsLuma);
vec3 gnmOpticsPigment = mix(diffuseColor.rgb, gnmOpticsNeutral, gnmOpticsDeorange);
gnmOpticsPigment.g += .21*gnmOpticsLuma*gnmOpticsDeorange;
gnmOpticsPigment *= max(0.0, 1.0 + gnmOpticsRootTip + gnmOpticsFibreGain);
diffuseColor.rgb = max(gnmOpticsPigment, vec3(0.0));
`;

const roughness = `
// GNM_OPTICS_D_ROUGHNESS: keep the material roughness knob, add only a small field.
float gnmOpticsRoughnessJitter =
  (gnmOpticsVariation - 0.5) * (0.035 + 0.020 * clamp(gnmOpticsQuality, 0.0, 1.0));
gnmOpticsRoughnessJitter += (gnmOpticsTip - 0.5) * 0.020 * gnmOpticsGradient;
roughnessFactor = clamp(roughnessFactor + gnmOpticsRoughnessJitter, 0.0, 1.0);
`;

const lighting = (high: 0 | 1) => `
// GNM_OPTICS_D_LIGHTING: compact, light-driven fibre lobes and thin-hair fill.
#define GNM_OPTICS_D_HIGH ${high}
vec3 gnmOpticsViewDir = vViewPosition / max(length(vViewPosition), 0.0001);
vec3 gnmOpticsFiberDir = vFiber / max(length(vFiber), 0.0001);
float gnmOpticsViewFacing = clamp(dot(normal, gnmOpticsViewDir), 0.0, 1.0);
float gnmOpticsOcclusionField = mix(0.84, 0.98, gnmOpticsGroup) *
  mix(0.91, 1.0, gnmOpticsFibre);
float gnmOpticsOcclusion = mix(
  1.0,
  gnmOpticsOcclusionField,
  0.30 + 0.18 * clamp(gnmOpticsQuality, 0.0, 1.0)
);
// Approximate occlusion between overlapping ribbons without changing coverage.
outgoingLight *= gnmOpticsOcclusion;

float gnmOpticsAnisotropy = 0.0;
#ifdef USE_ANISOTROPY
gnmOpticsAnisotropy = clamp(material.anisotropy, 0.0, 1.0);
#endif
float gnmOpticsSpecular = 1.0;
#ifdef USE_SPECULAR
gnmOpticsSpecular = clamp(specularIntensity, 0.0, 1.0);
#endif
float gnmOpticsRoughnessValue = clamp(roughnessFactor, 0.045, 1.0);
float gnmOpticsSharpness = mix(82.0, 19.0, gnmOpticsRoughnessValue);
float gnmOpticsShift = mix(0.14, 0.07, gnmOpticsAnisotropy) +
  (gnmOpticsVariation - 0.5) * 0.025;
float gnmOpticsAnisoGain = 0.55 + 0.45 * gnmOpticsAnisotropy;
vec3 gnmOpticsHighlightTotal = vec3(0.0);

#if NUM_DIR_LIGHTS > 0
for (int gnmOpticsLightIndex = 0; gnmOpticsLightIndex < NUM_DIR_LIGHTS; gnmOpticsLightIndex++) {
  vec3 gnmOpticsLightDir = directionalLights[gnmOpticsLightIndex].direction;
  gnmOpticsLightDir /= max(length(gnmOpticsLightDir), 0.0001);
  vec3 gnmOpticsHalfDir = gnmOpticsLightDir + gnmOpticsViewDir;
  gnmOpticsHalfDir /= max(length(gnmOpticsHalfDir), 0.0001);
  float gnmOpticsAxial = dot(gnmOpticsFiberDir, gnmOpticsHalfDir);
  float lobeA = gnmOpticsAxial - gnmOpticsShift;
  float gnmOpticsPrimary = exp(-gnmOpticsSharpness*lobeA*lobeA);
#if GNM_OPTICS_D_HIGH
  float lobeB = gnmOpticsAxial + 0.18 + gnmOpticsShift;
  float gnmOpticsSecondary = exp(-0.45 * gnmOpticsSharpness*lobeB*lobeB);
#else
  float gnmOpticsSecondary = 0.32 * gnmOpticsPrimary;
#endif
  float gnmOpticsLightFacing = 0.25 + 0.75 *
    max(dot(normal, gnmOpticsLightDir), 0.0);
  float gnmOpticsViewLight = max(dot(gnmOpticsViewDir, gnmOpticsLightDir), 0.0);
  float gnmOpticsLightTerm = gnmOpticsLightFacing * (0.72 + 0.28 * gnmOpticsViewLight);
  // Bound both lobes before applying the existing specular and anisotropy knobs.
  float gnmOpticsLobe = min(0.22, 0.115 * gnmOpticsPrimary +
    0.050 * gnmOpticsSecondary);
  vec3 gnmOpticsHighlight = directionalLights[gnmOpticsLightIndex].color *
    gnmOpticsLobe * gnmOpticsLightTerm * gnmOpticsSpecular * gnmOpticsAnisoGain;
  gnmOpticsHighlightTotal += gnmOpticsHighlight * grain * (.18+.82*depth)
    * min(1.6, fiberGlow / max(.001, .36*gnmOpticsSpecular)) * (.42+.85*tint);

  // Thin, warm backlight is attenuated by the strand face and the existing tone.
  float gnmOpticsBacklight = pow(max(0.0, -dot(normal, gnmOpticsLightDir)), 1.35) *
    max(0.0, dot(-gnmOpticsLightDir, gnmOpticsViewDir));
  vec3 gnmOpticsThrough = diffuseColor.rgb *
    directionalLights[gnmOpticsLightIndex].color * gnmOpticsBacklight *
    (0.014 + 0.026 * gnmOpticsTip) * gnmOpticsSpecular *
    (0.72 + 0.28 * gnmOpticsGroup);
  outgoingLight += min(gnmOpticsThrough, max(diffuseColor.rgb, vec3(0.001)) * 0.075);
}
#endif

outgoingLight += min(gnmOpticsHighlightTotal, vec3(0.30));

// Gentle diffusion uses already-lit diffuse energy, so pigment is not applied twice.
vec3 gnmOpticsDiffusion = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
float gnmOpticsWrap = pow(1.0 - abs(dot(normal, gnmOpticsViewDir)), 2.0);
outgoingLight += gnmOpticsDiffusion * (0.018 + 0.032 * gnmOpticsWrap) *
  (0.82 + 0.18 * gnmOpticsViewFacing);
`;

/**
 * Opt-in D optics for the existing MeshPhysicalMaterial hair shader.
 *
 * The coordinator owns the geometry attribute `lockInfo` and the corrected
 * view-space `vFiber`. D only adds shader declarations and guarded lighting /
 * pigment code; with both switches off it returns without touching `s`.
 */
export function opticsD(
  s: T.WebGLProgramParametersWithUniforms,
  options: OpticsDOptions = defaultOptions,
): void {
  if (!options.pigment && !options.lighting) return;

  const gradient = clamp(
    finite(options.gradient, defaultOptions.gradient),
    0,
    1,
  );
  const quality: 0 | 1 = finite(options.quality, 0) >= 0.5 ? 1 : 0;
  const fragmentAnchor = "#include <color_fragment>";
  const opaqueAnchor = "#include <opaque_fragment>";
  if (
    !s.vertexShader ||
    !s.fragmentShader ||
    !s.fragmentShader.includes(fragmentAnchor) ||
    !s.fragmentShader.includes(opaqueAnchor)
  )
    return;

  s.uniforms.gnmOpticsGradient = { value: gradient };
  s.uniforms.gnmOpticsQuality = { value: quality };

  if (!s.vertexShader.includes("GNM_OPTICS_D_VERTEX")) {
    s.vertexShader =
      vertexPreamble +
      s.vertexShader.replace(
        "void main() {",
        "void main() {\n  vOpticsLockInfo = lockInfo;",
      );
  }

  if (!s.fragmentShader.includes("GNM_OPTICS_D_FRAGMENT")) {
    s.fragmentShader = fragmentPreamble + s.fragmentShader;
    s.fragmentShader = after(
      s.fragmentShader,
      fragmentAnchor,
      state + (options.pigment ? pigment : ""),
    );
    if (options.lighting) {
      s.fragmentShader = after(
        s.fragmentShader,
        "#include <roughnessmap_fragment>",
        roughness,
      );
      s.fragmentShader = before(
        s.fragmentShader,
        opaqueAnchor,
        lighting(quality),
      );
    }
  }
}
