import * as T from "three";
import { sections } from "./crewNeck.ts";
import { projector } from "./hairFollowers.ts";
import { bustProfile } from "./bustA.ts";
import type { Detail } from "./hairDetail.ts";

// Fit two lateral depth maps to the unposed skin (including the helix).
// y = [-145,55], z = [-70,130] mm relative to the scalp grid origin.
export function lateralDepth(skin: T.BufferGeometry) {
  const size = 100,
    data = new Uint8Array(size * size * 2),
    pos = skin.getAttribute("position");
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) * 1000,
      y = (pos.getY(i) * 1000 - 157) / 2,
      z = (pos.getZ(i) * 1000 + 56) / 2;
    if (Math.abs(x) < 28 || y < 0 || y >= size || z < 0 || z >= size) continue;
    for (
      let j = Math.max(0, Math.floor(y) - 5);
      j <= Math.min(size - 1, y + 5);
      j++
    ) {
      for (
        let k = Math.max(0, Math.floor(z) - 5);
        k <= Math.min(size - 1, z + 5);
        k++
      ) {
        const index = (j * size + k) * 2 + Number(x > 0),
          w = (y - j) ** 2 + (z - k) ** 2;
        data[index] = Math.max(
          data[index],
          Math.min(255, 2 * Math.abs(x) - 0.85 * w),
        );
      }
    }
  }
  const tex = new T.DataTexture(data, size, size, T.RGFormat);
  tex.minFilter = tex.magFilter = T.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

// Final, per-edge envelope. Reuse the shirt's actual elliptical rings in
// neck space. Slide outwards along a continuous ray: switching closest
// segments at the shoulder ridge would snap tips between opposite normals.
export const project = `
uniform mat4 toNeck, toGroom, toScalp, fromScalp;
uniform vec3 shirtSize;
uniform float clearance;
uniform sampler2D skinDepth;
uniform vec4 rings[${sections.length}];
uniform float drops[${sections.length}];
vec3 contact(vec3 p,float u){
 if(u<.001) return p;
 vec3 q=(toScalp*vec4(p,1.)).xyz;
 float lateral=abs(q.x);
 if(lateral>.028 && q.y<.055 && q.y>-.136 && q.z>-.06 && q.z<.12){
   vec2 depth=texture2D(skinDepth,(q.zy+vec2(.071,.146))*5.).rg;
   float limit=(q.x>0.?depth.g:depth.r)*.1275;
   float edge=smoothstep(.03,.055,lateral)*(1.-smoothstep(.085,.116,q.z));
   q.x+=sign(q.x)*u*edge*smoothstep(-.136,-.105,q.y)*(1.-smoothstep(.030,.055,q.y))*max(0.,limit+clearance+.002-lateral);
   p=(fromScalp*vec4(q,1.)).xyz;
 }
 vec3 v=(toNeck*vec4(p,1.)).xyz/shirtSize;
 if(v.y>55. || v.y< -170.) return p;
 float r=max(length(v.xz),.01);vec2 dir=r>.01?v.xz/r:vec2(0.,-1.);
 vec2 a=vec2(0.,44.),ray=normalize(vec2(.54+smoothstep(0.,105.,-v.y),1.));
 float slide=0.;
 for(int i=2;i<${sections.length};i++){
   vec4 ring=rings[i];vec2 axis=vec2(ring.x,v.z>0.?ring.y:ring.z);
   float radius=1./length(dir/axis);
   vec2 b=vec2(radius,ring.w-drops[i]*pow(max(0.,dir.y*radius/axis.y),2.));
   vec2 ab=b-a;vec2 n=vec2(-ab.y,ab.x);
   float t=dot(a-vec2(r,v.y),n)/max(.001,dot(ray,n));
   float hit=r+ray.x*t;
   if(hit>=a.x && hit<=b.x)slide=max(slide,t+clearance*1000.+3.);
   a=b;
 }
 v.xz+=dir*ray.x*slide*u;v.y+=ray.y*slide*u;
 return (toGroom*vec4(v*shirtSize,1.)).xyz;
}`;

export function surface(
  mesh: T.Mesh,
  head: T.Object3D,
  skin: T.BufferGeometry | undefined,
  scale: T.Vector3 | undefined,
  d: Detail,
) {
  const depth = d.collisions && skin && scale ? lateralDepth(skin) : undefined;
  const toNeck = new T.Matrix4(),
    toGroom = new T.Matrix4(),
    toScalp = new T.Matrix4(),
    fromScalp = new T.Matrix4();
  const shirt =
    head.parent?.children.find(
      (child) => child !== head && child instanceof T.Mesh && child.userData.bustA,
    ) ??
    head.parent?.children.find(
      (child) => child !== head && child instanceof T.Mesh,
    );
  const rings = sections.map((a) => new T.Vector4(...a.slice(0, 4)));
  const drops = sections.map((a) => a[4]);
  function syncProfile() {
    const dynamic = bustProfile(shirt);
    if (!dynamic || dynamic.rings.length < sections.length * 4) return;
    for (let i = 0; i < sections.length; i++) {
      rings[i].set(
        dynamic.rings[4 * i],
        dynamic.rings[4 * i + 1],
        dynamic.rings[4 * i + 2],
        dynamic.rings[4 * i + 3],
      );
      drops[i] = dynamic.drops[i];
    }
  }
  mesh.geometry.addEventListener("dispose", () => depth?.dispose());
  function update() {
    if (!depth) return;
    syncProfile();
    mesh.updateMatrix();
    head.updateMatrix();
    toNeck.multiplyMatrices(head.matrix, mesh.matrix);
    toGroom.copy(toNeck).invert();
    const neck = head.parent!.position;
    toScalp
      .makeTranslation(
        head.position.x + neck.x,
        head.position.y + neck.y - 0.302,
        head.position.z + neck.z - 0.014,
      )
      .multiply(mesh.matrix);
    fromScalp.copy(toScalp).invert();
  }
  const offsets =
    d.physicsE && depth && scale
      ? mesh.userData.hairFollowerOffsets
      : undefined;
  if (offsets && depth && scale) {
    mesh.userData.hairSurfaceUpdate = update;
    mesh.userData.hairSurfaceProject = projector(
      depth,
      scale,
      d.margin,
      toNeck,
      toGroom,
      toScalp,
      fromScalp,
      () => bustProfile(shirt),
    );
  }
  function compile(s: T.WebGLProgramParametersWithUniforms) {
    if (offsets) s.uniforms.followerOffsets = { value: offsets };
    if (depth) {
      Object.assign(s.uniforms, {
        toNeck: { value: toNeck },
        toGroom: { value: toGroom },
        toScalp: { value: toScalp },
        fromScalp: { value: fromScalp },
        shirtSize: { value: scale },
        clearance: { value: d.margin * 0.001 },
        skinDepth: { value: depth },
        rings: { value: rings },
        drops: { value: drops },
      });
    }
    const begin = s.vertexShader.indexOf("#include <begin_vertex>"),
      end = s.vertexShader.indexOf("#include <morphtarget_vertex>", begin);
    // One deformation function for the rendered vertex and its neighbour.
    const body = `
  ${depth ? project : ""}
  ${d.lighting ? "attribute vec4 neighbor; attribute float interval;" : ""}
  ${offsets ? "attribute vec2 followerOffsetUV;uniform sampler2D followerOffsets;" : ""}
  vec3 strandPoint(vec3 p,float freedom,float t){
   #ifdef GNM_GUIDES
    if(guide.x>=0.){
      float u=t*float(textureSize(displacements,0).x-1);
      int j=min(int(u),textureSize(displacements,0).x-2);
      vec3 a=texelFetch(displacements,ivec2(j,int(guide.x)),0).xyz;
      vec3 b=texelFetch(displacements,ivec2(j+1,int(guide.x)),0).xyz;
      p+=smoothstep(0.,.045,freedom)*mix(a,b,u-float(j));
    }else
   #endif
   {
    vec3 lag=freedom*mix(hairQuick,hairSlow,flex.y);
    p+=cross(lag,p*min(1.,.179/max(length(p),.001)));
   }
   ${
     offsets
       ? `ivec2 dims=textureSize(followerOffsets,0);
   ivec2 ij=ivec2(followerOffsetUV*vec2(dims));
   int k=ij.x+ij.y*dims.x+int(sign(t-(1.-uv.y)))*2;
   vec4 followerCorrection=texelFetch(followerOffsets,ivec2(k%dims.x,k/dims.x),0);
   p+=followerCorrection.xyz*min(1.,followerCorrection.w);`
       : ""
   }
   return ${depth ? "contact(p,smoothstep(.03,.27,t))" : "p"};
  }
  `;
    if (d.lighting || depth) {
      if (begin < 0 || end < 0) throw Error("Missing hair vertex stage");
      const tangent = d.lighting
        ? `vec3 tangentD=(strandPoint(neighbor.xyz,neighbor.w,clamp(tHair+interval,0.,1.))-transformed)*sign(interval);
   vFiber=normalMatrix*(dot(tangentD,tangentD)>1.e-12?normalize(tangentD):fiber);`
        : "vFiber=normalMatrix*fiber;";
      s.vertexShader = (
        s.vertexShader.slice(0, begin) +
        `float tHair=1.-uv.y; vec3 transformed=strandPoint(position,flex.x,tHair); ${tangent}
` +
        s.vertexShader.slice(end)
      ).replace("void main() {", body + "\nvoid main() {");
    }
    if (d.fibres) {
      s.vertexShader =
        "varying float fineLock;\n" +
        s.vertexShader.replace(
          "#include <project_vertex>",
          `#include <project_vertex>
     fineLock=lockInfo.x<0.?1.:0.;`,
        );
      s.fragmentShader =
        "varying float fineLock;\n" +
        s.fragmentShader.replace(
          "#include <alphatest_fragment>",
          `float span=fwidth(vMapUv.x);
     diffuseColor.a*=mix(1.,1.-smoothstep(.11,.42,span),fineLock);
     #include <alphatest_fragment>`,
        );
    }
    if (d.fibres && !s.vertexShader.includes("attribute vec2 lockInfo"))
      s.vertexShader = "attribute vec2 lockInfo;\n" + s.vertexShader;
  }
  return { update, compile };
}
