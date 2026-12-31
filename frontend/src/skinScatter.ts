import * as T from "three";

// Integrate clamped cosine over a curved cross section. Store the RGB correction
// around 128, in linear UNORM8. Horizontal: cosine, vertical: angular width.
export function preintegrate() {
  const size = 128,
    rows = 32,
    data = new Uint8Array(size * rows * 4);
  for (let x = 0; x < size; x++)
    for (let y = 0; y < rows; y++) {
      const u = (x * 2) / (size - 1) - 1,
        theta = Math.acos(u),
        k = 4 * (x + y * size);
      for (const [ch, width] of [1, 0.59, 0.36].entries()) {
        let sum = 0,
          total = 0;
        for (let j = -12; j <= 12; j++) {
          const t = j / 4,
            w = Math.exp(-0.5 * t * t);
          sum +=
            w *
            Math.max(0, Math.cos(theta + (t * width * 0.55 * y) / (rows - 1)));
          total += w;
        }
        data[k + ch] = Math.round(128 + 500 * (sum / total - Math.max(0, u)));
      }
      data[k + 3] = 255;
    }
  const tex = new T.DataTexture(data, size, rows);
  tex.minFilter = tex.magFilter = T.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export const scatterUniforms = `
 uniform vec4 sSSS;
 uniform sampler2D sBlur,sLut;
 #ifdef SKIN_PRE
 layout(location=1) out highp vec4 sGeometry;
 #endif
`;
export const scatterLight = `
 #ifdef SKIN_PRE
 // Geometry alpha is positive view depth. Radiance alpha protects boundaries.
 gl_FragColor=vec4(totalDiffuse/max(diffuseColor.rgb,vec3(.001)),sMask);
 sGeometry=vec4(nonPerturbedNormal,vViewPosition.z);
 return;
 #else
 vec3 scattered=sD;
 if(sSSS.x>0.){
  if(sSSS.w>0.){
   vec4 blurred=texelFetch(sBlur,ivec2(gl_FragCoord.xy),0);
   scattered=mix(sD,diffuseColor.rgb*blurred.rgb,blurred.a);
  }
  #if NUM_DIR_LIGHTS > 0
   vec3 L=directionalLights[0].direction,E=directionalLights[0].color;
   float nl=dot(nonPerturbedNormal,L);
   if(sSSS.w==0.){
    float curve=clamp(.19+.55*nose+.24*chin+.42*thin,.0,1.);
    vec2 uv=vec2(.5+.5*nl,clamp(curve*sSSS.y*.25,0.,1.));
    vec3 corr=(texture2D(sLut,(uv*vec2(127.,31.)+.5)/vec2(128.,32.)).rgb*255.-128.)/500.;
    scattered=max(vec3(0.),sD+diffuseColor.rgb*E*corr*.318309886);
   }
   float back=smoothstep(.25,.9,-nl)*smoothstep(.15,.88,-dot(L,normalize(vViewPosition)));
   scattered+=thin*sSSS.z*back*E*diffuseColor.rgb*vec3(.33,.077,.034);
  #endif
  sD=mix(sD,scattered,sSSS.x);
 }
 #endif
`;

// Point fetch avoids interpolation of a foreground normal or depth with background.
export const kernel = `
 uniform sampler2D inputLight,geometryData;
 uniform vec2 axis;
 uniform float focalRadius;
 void main(){
  ivec2 c=ivec2(gl_FragCoord.xy),size=textureSize(inputLight,0);
  vec4 origin=texelFetch(inputLight,c,0),g=texelFetch(geometryData,c,0);
  if(origin.a<.02||g.w<=0.){gl_FragColor=vec4(0.);return;}
  float radius=min(28.,focalRadius/g.w);
  vec3 total=vec3(1.),rgb=origin.rgb;
  for(int i=-5;i<=5;i++){
   if(i==0)continue;
   float t=float(i)*.2;
   ivec2 p=c+ivec2(round(axis*t*radius));
   if(any(lessThan(p,ivec2(0)))||any(greaterThanEqual(p,size)))continue;
   vec4 h=texelFetch(geometryData,p,0),v=texelFetch(inputLight,p,0);
   float weight=v.a*smoothstep(.73,.97,dot(g.xyz,h.xyz))*(1.-smoothstep(.0012,.004,abs(g.w-h.w)));
   vec3 w=weight*exp(-vec3(2.2,5.8,12.)*t*t);
   rgb+=v.rgb*w;total+=w;
  }
  gl_FragColor=vec4(rgb/total,origin.a);
 }
`;
export function diffusion(
  renderer: T.WebGLRenderer,
  scene: T.Scene,
  camera: T.PerspectiveCamera,
  body: T.SkinnedMesh,
  mat: T.MeshStandardMaterial,
) {
  const gl = renderer.getContext();
  if (
    !gl.getExtension("EXT_color_buffer_float") &&
    !gl.getExtension("EXT_color_buffer_half_float")
  )
    return;
  const options = {
    type: T.HalfFloatType,
    minFilter: T.NearestFilter,
    magFilter: T.NearestFilter,
    depthBuffer: false,
  };
  const base = new T.WebGLRenderTarget(1, 1, {
      ...options,
      count: 2,
      depthBuffer: true,
    }),
    x = new T.WebGLRenderTarget(1, 1, options),
    y = new T.WebGLRenderTarget(1, 1, options);
  const reduced = mat.clone();
  reduced.stencilWrite = false;
  reduced.onBeforeCompile = (s, r) => mat.onBeforeCompile(s, r);
  const uniforms = {
    inputLight: { value: base.texture },
    geometryData: { value: base.textures[1] },
    axis: { value: new T.Vector2() },
    focalRadius: { value: 0 },
  };
  const filter = new T.ShaderMaterial({
    uniforms,
    depthWrite: false,
    depthTest: false,
    vertexShader: `void main(){gl_Position=vec4(position.xy,0.,1.);}`,
    fragmentShader: kernel,
  });
  const quad = new T.Mesh(new T.PlaneGeometry(2, 2), filter),
    screen = new T.Scene();
  quad.frustumCulled = false;
  screen.add(quad);
  const size = new T.Vector2();
  let previous = "",
    width = 0,
    height = 0;
  function dispose() {
    for (const rt of [base, x, y]) rt.dispose();
    filter.dispose();
    quad.geometry.dispose();
    reduced.dispose();
  }
  function render(mm: number) {
    const target = renderer.getRenderTarget(),
      mask = camera.layers.mask,
      old = scene.overrideMaterial;
    const selected: T.Object3D[] = scene.children.filter(
      (o) => o instanceof T.Light,
    );
    selected.push(body);
    const layers = selected.map((o) => o.layers.mask);
    try {
      renderer.getDrawingBufferSize(size);
      if (width !== size.x || height !== size.y) {
        for (const rt of [base, x, y]) {
          rt.setSize(size.x, size.y);
          renderer.setRenderTarget(rt);
          if (
            gl.checkFramebufferStatus(gl.FRAMEBUFFER) !==
            gl.FRAMEBUFFER_COMPLETE
          )
            return null;
        }
        width = size.x;
        height = size.y;
      }
      const signature = JSON.stringify(mat.defines);
      if (previous !== signature) {
        reduced.defines = { ...mat.defines, SKIN_PRE: 1 };
        reduced.needsUpdate = true;
        previous = signature;
      }
      reduced.map = mat.map;
      for (const o of selected) o.layers.enable(28);
      camera.layers.set(28);
      scene.overrideMaterial = reduced;
      renderer.setRenderTarget(base);
      renderer.render(scene, camera);
      scene.overrideMaterial = old;
      camera.layers.mask = mask;
      uniforms.focalRadius.value =
        mm * 0.001 * height * 0.5 * camera.projectionMatrix.elements[5];
      uniforms.inputLight.value = base.texture;
      uniforms.axis.value.set(1, 0);
      renderer.setRenderTarget(x);
      renderer.render(screen, camera);
      uniforms.inputLight.value = x.texture;
      uniforms.axis.value.set(0, 1);
      renderer.setRenderTarget(y);
      renderer.render(screen, camera);
      return y.texture;
    } finally {
      selected.forEach((o, i) => (o.layers.mask = layers[i]));
      camera.layers.mask = mask;
      scene.overrideMaterial = old;
      renderer.setRenderTarget(target);
    }
  }
  return { dispose, render };
}