import * as T from "three";
import { defaultWarmthG, type optionsG } from "./hairG.ts";
import type { OptionsF } from "./hairDetail.ts";

// Artist calibration in F's reciprocal fibre diameters. Keep the two
// absorbers but compress the steep blue extinction in the strawberry blond.
function blondG(
  w: number,
  warmth: number,
  absorption: (w: number) => number[],
) {
  const warm = Math.min(1, 2 * w),
    red = Math.max(0, 2 * w - 1);
  const [r, g, b] = absorption(0.08 + 0.27 * warm + 0.14 * red);
  // Pivot around the original palette. Shift blue absorption against red
  // on lighter blonds, blending into the existing copper response at w=1.
  const shift = (warmth - defaultWarmthG / 100) * (1 - red);
  return new T.Vector3(
    r * (1.06 - 0.14 * warm - 0.06 * red) - 0.08 * shift,
    g * 1.035 + red * warmth * 0.155 + 0.032 * shift,
    b * (1.01 + 0.018 * warm) + red * 0.17 + 0.36 * shift,
  );
}
export function shadeG(
  s: T.WebGLProgramParametersWithUniforms,
  o: ReturnType<typeof optionsG>,
  f: OptionsF,
  curve: boolean,
  natural: boolean,
  absorption: (w: number) => number[],
) {
  if (!o.paint && !o.view) return;
  s.vertexShader =
    "attribute vec4 clusterG; varying vec4 lockG;\n" +
    s.vertexShader.replace("void main() {", "void main() { lockG=clusterG;");
  let code = "varying vec4 lockG; uniform vec2 controlG;\n" + s.fragmentShader;
  const edit = (key: string, value: string) => {
    if (!code.includes(key)) throw new Error("Missing G shader anchor: " + key);
    code = code.replace(key, value);
  };
  s.uniforms.controlG = {
    value: new T.Vector2(o.variation * 0.01, o.width * 0.01),
  };
  if (o.paint) {
    if (natural)
      s.uniforms.sigmaF.value = blondG(
        f.warmth / 100,
        o.copper / 100,
        absorption,
      );
    s.uniforms.rootF.value.set(o.mm, f.roots ? o.root / 100 : 0);
    edit(
      "float variationF=metricF.z-.5;",
      `vec4 noiseG=lockG-.5;
 float tuftG=.68*noiseG.y+.32*noiseG.z;
 float variationF=.25*noiseG.x+.75*tuftG;
 float valueG=controlG.x*(.47*noiseG.x+.69*noiseG.y+.42*noiseG.z+.09*noiseG.w);
 `,
    );
    edit("1.+.32*variationF", "1.+.76*variationF");
    if (natural) {
      edit(
        "vec3 absorbF=sigmaF*pathLengthF;",
        `vec3 absorbF=sigmaF*pathLengthF*max(vec3(.35),1.+valueG*vec3(.60,.82,1.));`,
      );
    }
    // Replace the periodic cross-card band of F, retaining the existing alpha.
    edit(
      "diffuseColor.rgb*=valleysF;",
      `float axisG=smoothstep(.04,.32,metricF.x/max(.001,metricF.y));
 diffuseColor.rgb*=exp(-valueG*(${natural ? ".59" : "1.04"}+.81*axisG)*mix(.44,1.,metricF.w));
 `,
    );
  }
  if (o.relief) {
    s.uniforms.strengthF.value.y = o.shadow / 100;
    s.uniforms.strengthF.value.z = o.bounce / 100;
    edit(
      "float keyF=",
      `tauF*=mix(.91,1.08,lockG.y)*mix(1.,.80,smoothstep(1.,4.,tauF));
 float keyF=`,
    );
    if (f.scatter)
      edit(
        "outgoingLight+=multipleF;",
        `outgoingLight+=multipleF*(1.-.24*smoothstep(.8,2.2,tauF));`,
      );
    const scale = "(.58+controlG.y+.48*tuftG)";
    if (curve && code.includes("float sharpE=")) {
      edit("float viewT=", `sharpE/=${scale};shiftE+=.076*tuftG; float viewT=`);
      edit(".068*R*", "(.066+.051*tuftG)*R*");
    } else {
      edit(
        "float gnmOpticsAnisoGain =",
        `gnmOpticsSharpness/=${scale};gnmOpticsShift+=.094*tuftG; float gnmOpticsAnisoGain =`,
      );
      edit(
        "gnmOpticsLobe * gnmOpticsLightTerm",
        `gnmOpticsLobe * (.98+.68*tuftG) * gnmOpticsLightTerm`,
      );
      // Punctuate dark waves with a small source-coloured surface component
      // inside the existing angular lobe, never a floor in the diffuse light.
      if (!natural)
        edit(
          "(.42+.85*tint)",
          "(.42+.85*tint+(.78+1.12*tuftG)*(1.-smoothstep(.012,.13,diffuseColor.r))*(1.+2.*(1.-smoothstep(.1,.38,gnmOpticsSpecular))))",
        );
    }
  }
  if (o.view) {
    const channel =
      o.view === "major" ? "x" : o.view === "secondary" ? "y" : "z";
    const expr =
      o.view === "albedo"
        ? "diffuseColor.rgb"
        : o.view === "tangent"
          ? ".5+.5*strandDir"
          : o.view === "shadow"
            ? "vec3(keyF)"
            : `fract(lockG.${channel}*vec3(3.,7.,13.))`;
    edit(
      "#include <opaque_fragment>",
      `outgoingLight=${expr};\n#include <opaque_fragment>`,
    );
    code = code.replace("#include <tonemapping_fragment>", "");
  }
  s.fragmentShader = code;
}
