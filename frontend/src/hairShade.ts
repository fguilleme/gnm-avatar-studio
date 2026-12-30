import * as T from "three";

// A coarse, filtered proximity volume in groom space. Skin samples it after
// skinning; no screen-space decals, extra render pass or baked face tint.
export function hairShade(skin: T.MeshStandardMaterial) {
  const size = 32,
    data = new Uint8Array(size ** 3),
    field = new T.Data3DTexture(data, size, size, size);
  field.format = T.RedFormat;
  field.minFilter = field.magFilter = T.LinearFilter;
  field.needsUpdate = true;
  const toGrid = new T.Matrix4(),
    center = new T.Matrix4()
      .makeTranslation(0.5, 0.65, 0.5)
      .scale(new T.Vector3(2.5, 2.5, 2.5));
  const strength = { value: 0 },
    original = skin.onBeforeCompile;
  skin.customProgramCacheKey = () => "hair-distance-v1";
  skin.onBeforeCompile = (s, r) => {
    original.call(skin, s, r);
    Object.assign(s.uniforms, {
      hairDensity: { value: field },
      hairGrid: { value: toGrid },
      hairShade: strength,
    });

    s.vertexShader =
      "uniform mat4 hairGrid; varying vec3 hairCell;\n" +
      s.vertexShader.replace(
        "#include <project_vertex>",
        `#include <project_vertex>
    hairCell=(hairGrid*modelMatrix*vec4(transformed,1.)).xyz;`,
      );
    s.fragmentShader =
      "uniform highp sampler3D hairDensity; uniform float hairShade; varying vec3 hairCell;\n" +
      s.fragmentShader.replace(
        "#include <opaque_fragment>",
        `
    float occupancy=texture(hairDensity,hairCell).r;
    outgoingLight*=1.-hairShade*smoothstep(.02,.85,occupancy)*smoothstep(.06,.48,diffuseColor.r);
    #include <opaque_fragment>`,
      );
  };
  skin.addEventListener("dispose", () => field.dispose());
  const point = new T.Vector3();
  return (
    mesh?: T.Mesh<T.BufferGeometry, T.MeshPhysicalMaterial>,
    tex?: T.DataTexture,
  ) => {
    strength.value = mesh?.visible ? mesh.material.opacity * 0.145 : 0;
    if (!mesh || !strength.value) return;
    mesh.updateWorldMatrix(true, false);
    toGrid.copy(mesh.matrixWorld).invert().premultiply(center);
    const { position, guide, flex, color, lockInfo } = mesh.geometry.attributes;
    data.fill(0);
    for (let i = 0; i < position.count; i += 8) {
      if (color.getW(i) < 0.24 || lockInfo.getX(i) < 0) continue;
      point.fromBufferAttribute(position, i);
      if (tex?.image.data && guide.getX(i) >= 0) {
        const { width, data: offset } = tex.image,
          t = guide.getY(i),
          j = Math.min(width - 2, Math.floor(t)),
          base = (guide.getX(i) * width + j) * 4;
        const weight = T.MathUtils.smoothstep(flex.getX(i), 0, 0.045);
        for (let k = 0; k < 3; k++)
          point.setComponent(
            k,
            point.getComponent(k) +
              weight *
                T.MathUtils.lerp(offset[base + k], offset[base + k + 4], t - j),
          );
      }
      const x = point.x * 80 + 15.5,
        y = point.y * 80 + 20.3,
        z = point.z * 80 + 15.5;
      if (x < 1 || y < 1 || z < 1 || x > 29 || y > 29 || z > 29) continue;
      for (let c = Math.floor(z); c <= z + 1; c++)
        for (let b = Math.floor(y); b <= y + 1; b++)
          for (let a = Math.floor(x); a <= x + 1; a++) {
            const idx = a + 32 * (b + 32 * c);
            data[idx] = Math.min(
              255,
              data[idx] +
                105 *
                  (1 - Math.abs(x - a)) *
                  (1 - Math.abs(y - b)) *
                  (1 - Math.abs(z - c)),
            );
          }
    }
    field.needsUpdate = true;
  };
}
