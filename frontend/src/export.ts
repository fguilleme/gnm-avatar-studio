import * as T from "three";
import { paint, worn, type Makeup } from "./makeup";
import { createHair, type Groom } from "./hair";
// Append an independent rigid accessory. Original GNM accessors, skin, seams and
// all morphs remain byte-identical; the player never needs a GLTFExporter.
export async function downloadGroom(
  url: string,
  name: string,
  h: Groom,
  makeup: Makeup,
) {
  const r = await fetch(url);
  if (!r.ok) throw Error("GLB unavailable");
  const input = await r.arrayBuffer(),
    dv = new DataView(input),
    n = dv.getUint32(12, true);
  const doc = JSON.parse(
    new TextDecoder().decode(new Uint8Array(input, 20, n)),
  );
  const bone = doc.nodes.find((a: { name: string }) => a.name === "head");
  const root = new T.Object3D(),
    head = new T.Object3D();
  root.add(head);
  root.position.fromArray(doc.nodes[doc.skins[0].skeleton].translation);
  head.position.fromArray(bone.translation);
  head.userData = bone.extras || {};
  const mesh = createHair(head, h, false);
  const chunks: BlobPart[] = [input.slice(28 + n)];
  let offset = input.byteLength - 28 - n;
  function block(data: ArrayBuffer, target?: number) {
    const k =
      doc.bufferViews.push({
        buffer: 0,
        byteOffset: offset,
        byteLength: data.byteLength,
        target,
      }) - 1;
    const pad = (4 - (data.byteLength % 4)) % 4;
    chunks.push(data, new Uint8Array(pad));
    offset += data.byteLength + pad;
    return k;
  }
  if (worn(makeup)) {
    // Replace only the Skin image view. Preserve all original binary offsets,
    // and never use a screenshot or the already tinted live canvas as input.
    const material = doc.materials.find(
      (a: { name: string }) => a.name === "Skin",
    );
    const tex = material.pbrMetallicRoughness.baseColorTexture.index;
    const image = doc.images[doc.textures[tex].source];
    const view = doc.bufferViews[image.bufferView],
      start = 28 + n + (view.byteOffset ?? 0);
    const src = new Image();
    src.src = URL.createObjectURL(
      new Blob([input.slice(start, start + view.byteLength)], {
        type: image.mimeType,
      }),
    );
    try {
      await src.decode();
      const canvas = paint(src, makeup);
      const png = await new Promise<Blob>((ok, no) =>
        canvas.toBlob((b) =>
          b ? ok(b) : no(Error("Skin PNG encoding failed")),
        ),
      );
      block(await png.arrayBuffer());
      doc.bufferViews[image.bufferView] = doc.bufferViews.pop();
      image.mimeType = "image/png";
    } finally {
      URL.revokeObjectURL(src.src);
    }
  }
  if (mesh) {
    const g = mesh.geometry;
    g.computeBoundingBox();
    const box = g.boundingBox!;
    function attr(
      a: T.BufferAttribute | T.InterleavedBufferAttribute,
      index = false,
      bounds = false,
    ) {
      return (
        doc.accessors.push({
          bufferView: block(
            a.array.buffer as ArrayBuffer,
            index ? 34963 : 34962,
          ),
          componentType: index
            ? a.array instanceof Uint32Array
              ? 5125
              : 5123
            : 5126,
          count: a.count,
          type: index ? "SCALAR" : "VEC" + a.itemSize,
          ...(bounds ? { min: box.min.toArray(), max: box.max.toArray() } : {}),
        }) - 1
      );
    }
    const canvas = mesh.material.map!.image as HTMLCanvasElement;
    const image = await new Promise<Blob>((ok, no) =>
      canvas.toBlob((b) => (b ? ok(b) : no(Error("PNG encoding failed")))),
    );
    const source =
      doc.images.push({
        mimeType: "image/png",
        bufferView: block(await image.arrayBuffer()),
      }) - 1;
    const tex = doc.textures.push({ source }) - 1;
    const material =
      doc.materials.push({
        name: "Hair cards",
        doubleSided: true,
        alphaMode: "BLEND",
        pbrMetallicRoughness: {
          baseColorFactor: [
            ...mesh.material.color.toArray(),
            mesh.material.opacity,
          ],
          baseColorTexture: { index: tex },
          roughnessFactor: mesh.material.roughness,
          metallicFactor: 0,
        },
      }) - 1;
    // CanvasTexture uploads flipped, glTF expects top-left origin.
    const a = g.attributes;
    for (let i = 0; i < a.uv.count; i++) a.uv.setY(i, 1 - a.uv.getY(i));
    const prim = {
      material,
      indices: attr(g.index!, true),
      attributes: {
        POSITION: attr(a.position, false, true),
        NORMAL: attr(a.normal),
        TEXCOORD_0: attr(a.uv),
        COLOR_0: attr(a.color),
      },
    };
    const k = doc.meshes.push({ name: "Groom", primitives: [prim] }) - 1;
    bone.children.push(
      doc.nodes.push({
        name: "Groom",
        mesh: k,
        translation: mesh.position.toArray(),
        rotation: mesh.quaternion.toArray(),
        scale: mesh.scale.toArray(),
      }) - 1,
    );
    g.dispose();
    mesh.material.map!.dispose();
    mesh.material.dispose();
  }
  if (bone.extras) delete bone.extras.scalp;
  doc.buffers[0].byteLength = offset;
  const json = new TextEncoder().encode(JSON.stringify(doc)),
    padding = new Uint8Array((4 - (json.length % 4)) % 4).fill(32),
    length = json.length + padding.length;
  const blob = new Blob(
    [
      new Uint32Array([
        0x46546c67,
        2,
        28 + length + offset,
        length,
        0x4e4f534a,
      ]),
      json,
      padding,
      new Uint32Array([offset, 0x004e4942]),
      ...chunks,
    ],
    { type: "model/gltf-binary" },
  );
  const link = document.createElement("a");
  link.download = name + ".glb";
  link.href = URL.createObjectURL(blob);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
