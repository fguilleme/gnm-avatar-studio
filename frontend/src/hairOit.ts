import * as T from "three";

// Both attachments use ONE + ONE. Summing optical depths avoids requiring
// EXT_draw_buffers_indexed and a second strand pass for revealage.
export function accumulate(source: string) {
  return (
    "layout(location=1) out highp vec4 opticalDepth;\n" +
    source.slice(0, source.indexOf("#include <opaque_fragment>")) +
    `
    float a=clamp(diffuseColor.a,0.,.999);
    float w=(.2+1.8*a)/(.02+pow(max(.01,vViewPosition.z),3.));
    gl_FragColor=vec4(clamp(outgoingLight,0.,4.)*a,a)*w;
    opticalDepth=vec4(-log(1.-a));
  }`
  );
}
const layer = 29;
export function hairOit(
  renderer: T.WebGLRenderer,
  scene: T.Scene,
  camera: T.Camera,
  hair: T.Mesh,
  curves: T.Mesh<T.InstancedBufferGeometry, T.MeshPhysicalMaterial>,
) {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  if (
    gl.getParameter(gl.MAX_DRAW_BUFFERS) < 2 ||
    !(
      gl.getExtension("EXT_color_buffer_float") ||
      gl.getExtension("EXT_color_buffer_half_float")
    )
  ) {
    console.warn("[GNM E] OIT -> alpha: no renderable FP16 MRT");
    return;
  }
  const target = new T.WebGLRenderTarget(1, 1, {
    count: 2,
    type: T.HalfFloatType,
    minFilter: T.NearestFilter,
    magFilter: T.NearestFilter,
    depthBuffer: true,
  });
  const prev = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  const complete =
    gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  renderer.setRenderTarget(prev);
  if (!complete) {
    target.dispose();
    console.warn("[GNM E] OIT -> alpha: incomplete framebuffer");
    return;
  }
  const depth = new T.MeshDepthMaterial({
    colorWrite: false,
    side: T.DoubleSide,
  });
  depth.onBeforeCompile = (s) => {
    s.fragmentShader =
      "layout(location=1) out highp vec4 unusedDepth;\n" +
      s.fragmentShader.replace(
        "void main() {",
        "void main() { unusedDepth=vec4(0.);",
      );
  };
  const resolve = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      accum: { value: target.textures[0] },
      tau: { value: target.textures[1] },
    },
    vertexShader:
      "varying vec2 coord;void main(){coord=uv;gl_Position=vec4(position.xy,0.,1.);}",
    fragmentShader: `uniform sampler2D accum,tau; varying vec2 coord;
      void main(){
        vec4 a=texture2D(accum,coord);
        if(a.a<.00001)discard;
        gl_FragColor=vec4(a.rgb/a.a,1.-exp(-texture2D(tau,coord).r));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const overlay = new T.Scene(),
    quad = new T.Mesh(new T.PlaneGeometry(2, 2), resolve);
  quad.frustumCulled = false;
  overlay.add(quad);
  const m = curves.material;
  m.blending = T.CustomBlending;
  m.blendSrc = T.OneFactor;
  m.blendDst = T.OneFactor;
  m.blendEquation = T.AddEquation;
  const shader = m.onBeforeCompile,
    key = m.customProgramCacheKey();
  m.customProgramCacheKey = () => key + ":oit";
  m.onBeforeCompile = (s, r) => {
    shader.call(m, s, r);
    s.fragmentShader = accumulate(s.fragmentShader);
  };
  const sizes = new T.Vector2(),
    lights = scene.children.filter(
      (o) => o instanceof T.Light && !o.layers.isEnabled(layer),
    );
  for (const light of lights) light.layers.enable(layer);
  curves.layers.set(layer);
  const exclude: T.Object3D[] = [];
  scene.traverse((o) => {
    if (
      o instanceof T.Mesh &&
      o !== curves &&
      o.material.transparent &&
      o.layers.isEnabled(0)
    )
      exclude.push(o);
  });
  hair.geometry.addEventListener("dispose", () => {
    for (const light of lights) light.layers.disable(layer);
    target.dispose();
    resolve.dispose();
    quad.geometry.dispose();
    depth.dispose();
  });
  console.info("[GNM E] OIT: RGBA16F additive MRT + depth test + resolve");
  return () => {
    const pass = (window as Window & { hairPass?: (s: string) => void })
      .hairPass;
    const mask = camera.layers.mask,
      reset = renderer.info.autoReset,
      auto = renderer.autoClear,
      original = scene.overrideMaterial;
    renderer.getDrawingBufferSize(sizes);
    target.setSize(sizes.x, sizes.y);
    try {
      if (reset) renderer.info.reset();
      renderer.info.autoReset = false;
      pass?.("base");
      renderer.render(scene, camera);
      // Redraw the same skinned opaque depth. The multisampled default
      // framebuffer cannot be used as an ordinary texture. Keep D's cards
      // transparent and the cornea outside the depth prepass.
      pass?.("accum");
      renderer.setRenderTarget(target);
      renderer.autoClear = false;
      renderer.clear();
      scene.overrideMaterial = depth;
      for (const o of exclude) o.layers.disable(0);
      renderer.render(scene, camera);
      scene.overrideMaterial = original;
      camera.layers.set(layer);
      renderer.render(scene, camera);
      pass?.("resolve");
      camera.layers.mask = mask;
      renderer.setRenderTarget(null);
      renderer.render(overlay, camera);
    } finally {
      for (const o of exclude) o.layers.enable(0);
      camera.layers.mask = mask;
      renderer.autoClear = auto;
      renderer.info.autoReset = reset;
      scene.overrideMaterial = original;
      renderer.setRenderTarget(null);
      pass?.("end");
    }
  };
}
