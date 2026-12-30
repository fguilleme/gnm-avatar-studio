import * as T from "three";
import type { OptionsF } from "./hairDetail.ts";

// Yuksel & Keyser (2008): fit the bins to the first covered depth per texel.
// Orthographic light projection, depths normalized by the groom diameter.
// Quadratic boundaries resolve the first few mm; no camera opacity here.
export function deepMap(
  renderer: T.WebGLRenderer,
  source: T.Mesh<T.BufferGeometry, T.MeshPhysicalMaterial>,
  key: T.DirectionalLight,
  f: OptionsF,
) {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const half =
    gl.getExtension("EXT_color_buffer_float") ||
    gl.getExtension("EXT_color_buffer_half_float");
  // WebGL2 supports additive blending on renderable RGBA16F (EXT_float_blend
  // only governs 32F). Avoid relying on blending on a 32-bit target.
  if (!half || gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) < 12) {
    console.warn("[GNM F] no FP16 target or sampler budget; E shadow");
    return;
  }
  const previous = renderer.getRenderTarget();
  function allocate(n: number, k: number) {
    if (
      gl.getParameter(gl.MAX_DRAW_BUFFERS) < k / 4 ||
      gl.getParameter(gl.MAX_COLOR_ATTACHMENTS) < k / 4 ||
      renderer.capabilities.maxTextureSize < n
    )
      return;
    const front = new T.WebGLRenderTarget(n, n, {
      depthTexture: new T.DepthTexture(n, n),
    });
    const bins = new T.WebGLRenderTarget(n, n, {
      count: k / 4,
      type: T.HalfFloatType,
      depthBuffer: false,
    });
    try {
      if (
        [front, bins].every((rt) => {
          renderer.setRenderTarget(rt);
          return (
            gl.checkFramebufferStatus(gl.FRAMEBUFFER) ===
            gl.FRAMEBUFFER_COMPLETE
          );
        })
      )
        return { front, bins, n, k };
    } finally {
      renderer.setRenderTarget(previous);
    }
    front.dispose();
    bins.dispose();
  }
  const target = allocate(f.size, f.layers) ?? allocate(256, 4);
  if (!target) {
    console.warn("[GNM F] incomplete target; E shadow");
    return;
  }
  const { front, bins, n, k } = target;
  const camera = new T.OrthographicCamera(),
    scene = new T.Scene(),
    matrix = new T.Matrix4();
  const old = source.material.onBeforeCompile;
  function make(writer: boolean) {
    const m = source.material.clone();
    m.defines = { ...source.material.defines };
    m.visible = true;
    m.toneMapped = false;
    m.transparent = writer;
    m.depthWrite = !writer;
    m.depthTest = !writer;
    m.colorWrite = writer;
    if (writer) {
      m.blending = T.CustomBlending;
      m.blendSrc = T.OneFactor;
      m.blendDst = T.OneFactor;
      m.blendEquation = T.AddEquation;
    }
    m.customProgramCacheKey = () =>
      `deep:${writer}:${k}:${source.material.customProgramCacheKey()}`;
    m.onBeforeCompile = (s, r) => {
      old.call(source.material, s, r);
      const anchor = "#include <alphatest_fragment>";
      const prefix =
        s.fragmentShader.slice(
          0,
          s.fragmentShader.indexOf(anchor) + anchor.length,
        ) + "\n";
      s.uniforms.frontF = { value: front.depthTexture };
      s.fragmentShader =
        (writer
          ? `uniform highp sampler2D frontF;\n${k === 8 ? "layout(location=1) out highp vec4 farF;" : ""}\n`
          : "") +
        prefix +
        (writer
          ? `
    float d=texelFetch(frontF,ivec2(gl_FragCoord.xy),0).r;
    float z=sqrt(max(0.,gl_FragCoord.z-d))*${k}.;
    float tau=-log(max(.001,1.-min(.995,diffuseColor.a)));
    // One representative mass: E ribbon atlas including its coverage split.
    vec4 ix=vec4(0.,1.,2.,3.);
    gl_FragColor=tau*max(vec4(0.),1.-abs(ix-floor(z)));
    ${k === 8 ? "farF=tau*max(vec4(0.),1.-abs(ix+4.-floor(z)));" : ""}
   }`
          : `if(diffuseColor.a<.08) discard;gl_FragColor=vec4(0.);}`);
    };
    return m;
  }
  const first = make(false),
    density = make(true),
    proxy = new T.Mesh(source.geometry, first);
  proxy.matrixAutoUpdate = false;
  proxy.frustumCulled = false;
  scene.add(proxy);
  source.geometry.computeBoundingSphere();
  const sphere = source.geometry.boundingSphere!;
  const center = new T.Vector3(),
    axis = new T.Vector3(),
    clear = new T.Color(),
    up = new T.Vector3(0, 1, 0);
  const bias = { value: 0 };
  source.geometry.addEventListener("dispose", () => {
    first.dispose();
    density.dispose();
    front.dispose();
    bins.dispose();
  });
  return {
    n,
    k,
    uniforms: {
      lightF: { value: matrix },
      frontF: { value: front.depthTexture },
      binsF: { value: bins.texture },
      moreF: { value: bins.textures[1] ?? bins.texture },
      biasF: bias,
    },
    render() {
      source.updateWorldMatrix(true, false);
      proxy.matrix.copy(source.matrixWorld);
      proxy.matrixWorldNeedsUpdate = true;
      const radius =
        sphere.radius * source.matrixWorld.getMaxScaleOnAxis() + 0.045;
      center.copy(sphere.center).applyMatrix4(source.matrixWorld);
      axis.subVectors(key.position, key.target.position).normalize();
      camera.up.copy(up);
      if (Math.abs(axis.y) > 0.995) camera.up.set(0, 0, 1);
      camera.left = camera.bottom = -radius;
      camera.top = camera.right = radius;
      camera.near = 0.01;
      camera.far = 0.01 + 2 * radius;
      camera.position.copy(center).addScaledVector(axis, radius + 0.01);
      camera.lookAt(center);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      matrix.multiplyMatrices(
        camera.projectionMatrix,
        camera.matrixWorldInverse,
      );
      bias.value = Math.max(0.0015 / (2 * radius), 0.65 / n);
      const prev = renderer.getRenderTarget(),
        alpha = renderer.getClearAlpha(),
        auto = renderer.autoClear;
      renderer.getClearColor(clear);
      renderer.autoClear = false;
      const pass = (window as Window & { hairPass?: (s: string) => void })
        .hairPass;
      try {
        pass?.("front");
        renderer.setRenderTarget(front);
        renderer.clearDepth();
        proxy.material = first;
        renderer.render(scene, camera);
        pass?.("bins");
        renderer.setRenderTarget(bins);
        renderer.setClearColor(0, 0);
        renderer.clear(true, false, false);
        proxy.material = density;
        renderer.render(scene, camera);
      } finally {
        renderer.setRenderTarget(prev);
        renderer.setClearColor(clear, alpha);
        renderer.autoClear = auto;
        pass?.("main");
      }
    },
  };
}
export type Deep = ReturnType<typeof deepMap>;
export const sampleDeep = (k: number) => `
uniform highp sampler2D frontF,binsF,moreF;
uniform float biasF;
varying vec3 shadowCoordF;
float thicknessF(){
 vec3 q=shadowCoordF;
 if(any(lessThan(q,vec3(0.)))||any(greaterThan(q,vec3(1.))))return 0.;
 float first=texture2D(frontF,q.xy).r;
 float z=sqrt(max(0.,q.z-first-biasF))*${k}.;
 vec4 w=z-vec4(0.,1.,2.,3.);
 float tau=dot(texture2D(binsF,q.xy),clamp(w,0.,1.));
 ${k === 8 ? "tau+=dot(texture2D(moreF,q.xy),clamp(w-4.,0.,1.));" : ""}
 return max(0.,tau);
}`;
