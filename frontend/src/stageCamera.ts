import * as T from "three";
import type { OrbitControls } from "three/addons/controls/OrbitControls.js";

export const CAMERA_ZONES = [
  "overview",
  "face",
  "eyes",
  "mouth",
  "hair",
] as const;
export type CameraZone = (typeof CAMERA_ZONES)[number];
export const CAMERA_ZONE_LABELS: Record<CameraZone, string> = {
  overview: "Overview",
  face: "Face",
  eyes: "Eyes",
  mouth: "Mouth",
  hair: "Hair",
};

export type CameraZoneSource = {
  root: T.Object3D;
  head?: T.Object3D;
  eyes?: T.Object3D[];
  mouth?: T.Object3D[];
  meshes?: T.Object3D[];
  hair?: T.Object3D;
};

type CameraOrbit = {
  target: T.Vector3;
  minDistance?: number;
  maxDistance?: number;
};

export type CameraGoal = {
  position: T.Vector3;
  target: T.Vector3;
  distance: number;
};

type MaterialObject = T.Object3D & {
  material?: T.Material | T.Material[];
};

function materialNames(object: T.Object3D) {
  const material = (object as MaterialObject).material;
  return (Array.isArray(material) ? material : material ? [material] : [])
    .map((m) => m.name)
    .filter(Boolean);
}

function matchingObjects(
  source: CameraZoneSource,
  pattern: RegExp,
): T.Object3D[] {
  const found: T.Object3D[] = [];
  const seen = new Set<T.Object3D>();
  const add = (object: T.Object3D) => {
    if (
      !seen.has(object) &&
      (pattern.test(object.name) ||
        materialNames(object).some((name) => pattern.test(name)))
    ) {
      seen.add(object);
      found.push(object);
    }
  };
  for (const object of source.meshes ?? []) add(object);
  source.root.traverse(add);
  return found;
}

function expandObjects(
  objects: T.Object3D[],
  points: T.Object3D[] = [],
): T.Box3 | undefined {
  const box = new T.Box3();
  const fallback: T.Object3D[] = [];
  const seen = new Set<T.Object3D>();
  let geometryFound = false;
  for (const object of objects) {
    if (seen.has(object)) continue;
    seen.add(object);
    const candidate = new T.Box3().setFromObject(object, true);
    if (!candidate.isEmpty()) {
      box.union(candidate);
      geometryFound = true;
    } else fallback.push(object);
  }
  // Use bone positions only when the requested region has no geometry. Once
  // geometry exists, the region center must come from that geometry, not from
  // a broad fallback bone that could pull a close-up away from its feature.
  if (!geometryFound)
    for (const object of [...fallback, ...points])
      box.expandByPoint(object.getWorldPosition(new T.Vector3()));
  return !box.isEmpty() ? box : undefined;
}

export function zoneBounds(
  zone: CameraZone,
  source: CameraZoneSource,
): T.Box3 | undefined {
  source.root.updateWorldMatrix(true, true);
  const head = source.head ? [source.head] : [];
  const eyes = expandObjects(
    [
      ...(source.eyes ?? []),
      ...matchingObjects(source, /^(?:iris|sclera|cornea|eye\b)/i),
    ],
    head,
  );
  if (zone === "eyes") return eyes;
  const mouth = expandObjects(
    [
      ...(source.mouth ?? []),
      ...matchingObjects(
        source,
        /^(?:tongue|dentition|enamel|gums|lips|mouth\b)/i,
      ),
    ],
    head,
  );
  if (zone === "mouth") return mouth;
  if (!eyes || !mouth) return undefined;
  const brow = eyes.getCenter(new T.Vector3()),
    lips = mouth.getCenter(new T.Vector3());
  // Use the fitted inter-feature scale, never the head subtree (which also
  // contains hair, eye accessories and non-spatial shader attributes).
  const span = Math.max(
    brow.distanceTo(lips),
    eyes.getSize(new T.Vector3()).x * 0.58,
    0.01,
  );
  const center = brow.clone().lerp(lips, 0.4);
  const face = new T.Box3().setFromCenterAndSize(
    center,
    new T.Vector3(2.4, 3.05, 1.05).multiplyScalar(span),
  );
  if (zone === "face") return face;
  // Only the groom ribbon mesh stores world-scale vertices. Its instanced
  // fibre children encode segment numbers in position.x for the GPU.
  const groom = source.hair as T.Mesh | undefined;
  const hair = new T.Box3();
  if (groom?.isMesh) {
    const attr = groom.geometry.getAttribute("position");
    const point = new T.Vector3();
    for (let i = 0; i < attr.count; i++)
      hair.expandByPoint(
        point.fromBufferAttribute(attr, i).applyMatrix4(groom.matrixWorld),
      );
  }
  if (hair.isEmpty()) hair.copy(face);
  if (zone === "hair") {
    // Include the crown and hairline even on very long cuts.
    if (source.head instanceof T.Bone)
      hair.min.y = Math.min(hair.max.y - span, brow.y - 0.65 * span);
    return hair;
  }
  return face.union(hair).expandByScalar(0.24 * span);
}

function clampDistance(distance: number, controls: CameraOrbit) {
  const min = Number.isFinite(controls.minDistance ?? 0)
    ? Math.max(0, controls.minDistance ?? 0)
    : 0;
  const max = Number.isFinite(controls.maxDistance ?? Infinity)
    ? Math.max(min, controls.maxDistance ?? Infinity)
    : Infinity;
  return Math.min(max, Math.max(min, distance));
}

export function cameraGoal(
  zone: CameraZone,
  source: CameraZoneSource,
  camera: T.PerspectiveCamera,
  controls: CameraOrbit,
): CameraGoal | undefined {
  const bounds = zoneBounds(zone, source);
  if (!bounds) return undefined;
  const target = bounds.getCenter(new T.Vector3());
  const size = bounds.getSize(new T.Vector3());
  const radius = Math.max(size.length() / 2, 0.012);
  const zoom = Math.max(0.01, camera.zoom || 1);
  const vertical = MathUtilsSafeFov(camera.fov, zoom);
  const horizontal = Math.atan(
    Math.tan(vertical) * Math.max(camera.aspect, 0.01),
  );
  const margin = zone === "overview" ? 1.16 : 1.28;
  const distance = clampDistance(
    zone === "eyes" || zone === "mouth"
      ? (radius / Math.min(Math.sin(vertical), Math.sin(horizontal))) * margin
      : Math.max(size.y / Math.tan(vertical), size.x / Math.tan(horizontal)) *
          (zone === "overview" ? 0.66 : 0.59) +
          size.z * 0.32,
    controls,
  );
  const direction = camera.position.clone().sub(controls.target);
  if (direction.lengthSq() < 1e-10) direction.set(0, 0, 1);
  else direction.normalize();
  return {
    target,
    distance,
    position: target.clone().addScaledVector(direction, distance),
  };
}

function MathUtilsSafeFov(fov: number, zoom: number) {
  return Math.atan(Math.tan(T.MathUtils.degToRad(fov) / 2) / zoom);
}

export function cameraTransitionProgress(elapsed: number, duration: number) {
  if (duration <= 0 || elapsed >= duration) return 1;
  if (elapsed <= 0) return 0;
  const t = elapsed / duration;
  return 1 - (1 - t) ** 3;
}

export interface ZoneCameraController {
  focus(zone: CameraZone, now?: number): boolean;
  step(now: number): void;
  cancel(): void;
  dispose(): void;
}

type ZoneCameraOptions = {
  duration?: number;
  reducedMotion?: () => boolean;
  onManual?: () => void;
};

export function createZoneCamera(
  camera: T.PerspectiveCamera,
  controls: OrbitControls,
  source: () => CameraZoneSource | undefined,
  options: ZoneCameraOptions = {},
): ZoneCameraController {
  const duration = options.duration ?? 240;
  const reducedMotion =
    options.reducedMotion ??
    (() =>
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  let transition:
    | {
        start: number;
        position: T.Vector3;
        target: T.Vector3;
        goal: CameraGoal;
      }
    | undefined;

  const interrupt = () => {
    transition = undefined;
    options.onManual?.();
  };
  controls.addEventListener("start", interrupt);

  const apply = (goal: CameraGoal) => {
    camera.position.copy(goal.position);
    controls.target.copy(goal.target);
    controls.update();
  };

  return {
    focus(zone, now = performance.now()) {
      const current = source();
      const goal = current && cameraGoal(zone, current, camera, controls);
      if (!goal) return false;
      if (reducedMotion()) {
        transition = undefined;
        apply(goal);
        return true;
      }
      transition = {
        start: now,
        position: camera.position.clone(),
        target: controls.target.clone(),
        goal,
      };
      return true;
    },
    step(now) {
      if (!transition) return;
      const t = cameraTransitionProgress(now - transition.start, duration);
      camera.position.lerpVectors(
        transition.position,
        transition.goal.position,
        t,
      );
      controls.target.lerpVectors(transition.target, transition.goal.target, t);
      if (t === 1) transition = undefined;
    },
    cancel() {
      transition = undefined;
    },
    dispose() {
      transition = undefined;
      controls.removeEventListener("start", interrupt);
    },
  };
}
