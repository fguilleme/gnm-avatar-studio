import * as T from "three";
import {
  aim,
  bindAxis,
  errorDegrees,
  limits,
  projection,
  pupilPoint,
  ray,
  type Target,
} from "./gaze";
import { Director, type Options, type Point } from "./attention";
import { clamp, type Weights } from "./motion";
import type { Reactions } from "./reactions";
import { eyeOptics } from "./eyeOptics";
const V = T.Vector3,
  rad = Math.PI / 180;
export function eyeRig(
  id: string,
  el: HTMLCanvasElement,
  head: T.Object3D,
  bones: T.Object3D[],
  meshes: T.SkinnedMesh[],
  camera: T.Camera,
  lights: { key: T.DirectionalLight; sky: T.HemisphereLight },
) {
  const director = new Director(id);
  const eyes = bones.map((bone, i) => {
    const s = i ? "r" : "l";
    const iris = meshes.find(
      (m) =>
        !Array.isArray(m.material) &&
        m.material.name === "Iris " + s.toUpperCase(),
    );
    return {
      bone,
      s,
      iris,
      rest: bone.quaternion.clone(),
      axis: iris && bindAxis(iris, bone),
      shift: new T.Vector2(),
      saturated: false,
    };
  });
  const optics = eyeOptics(eyes, meshes, camera, lights.key, lights.sky);
  let last = 0,
    pan = 0,
    tilt = 0;
  function object(e: Event) {
    const a = (e as CustomEvent<{ point: Point; ms: number }>).detail;
    if (a) director.object(a.point, performance.now(), a.ms);
    else director.cancel();
  }
  el.addEventListener("gnm-look", object);
  const history: unknown[] = [];
  const node = el as HTMLCanvasElement & {
    eyeFrame?: unknown;
    eyeHistory?: unknown[];
  };
  node.eyeHistory = history;
  let overlay: HTMLCanvasElement | undefined;
  return {
    rebind() {
      for (const e of eyes) e.axis = e.iris && bindAxis(e.iris, e.bone);
    },
    dispose() {
      optics.dispose();
      el.removeEventListener("gnm-look", object);
      overlay?.remove();
      delete node.eyeHistory;
      delete node.eyeFrame;
      delete el.dataset.gaze;
    },
    pose(
      t: number,
      o: Weights,
      opt: Options,
      phase: string,
      rx: Reactions | undefined,
      allowHead: boolean,
    ) {
      const cue = rx?.gazeCue;
      const intent = director.sample(t, opt, {
        phase,
        epoch: rx?.gazeEpoch ?? 0,
        cue,
        ready: rx?.gazeReady,
      });
      const dt = Math.max(0, Math.min(100, t - last));
      last = t;
      const follow = opt.mode !== "legacy" && eyes.every((e) => e.axis);
      const requested=rx?.performanceLayer?.gaze;
      const assist = follow && allowHead && opt.assist && !requested;
      if (!assist) pan = tilt = 0;
      if (assist) {
        // Excess is measured in the animated parent frame, including roll.
        head.rotateY(pan);
        head.rotateX(-tilt);
      }
      const lens = projection(camera);
      let target: Target = lens;
      if (intent.mix === 1) target = { point: new V(...intent.point) };
      else if (intent.dx || intent.dy || intent.mix) {
        const mid = eyes[0].bone
          .getWorldPosition(new V())
          .lerp(eyes[1].bone.getWorldPosition(new V()), 0.5);
        const delta = new V(
          Math.tan(intent.dx * rad),
          Math.tan(intent.dy * rad),
          0,
        ).applyQuaternion(camera.getWorldQuaternion(new T.Quaternion()));
        if ("point" in lens)
          target = {
            point: lens.point
              .clone()
              .addScaledVector(delta, mid.distanceTo(lens.point))
              .lerp(new V(...intent.point), intent.mix),
          };
        else
          target = {
            parallel: lens.parallel
              .clone()
              .add(delta)
              .lerp(new V(...intent.point).sub(mid).normalize(), intent.mix)
              .normalize(),
          };
      }
      if(follow && rx?.performanceLayer?.contact){
        const origin=eyes[0].bone.getWorldPosition(new V()).lerp(eyes[1].bone.getWorldPosition(new V()),.5);
        const distance='point' in lens ? origin.distanceTo(lens.point) : 1;
        const from='point' in target ? target.point.clone() : origin.clone().addScaledVector(ray(target,origin),distance);
        target='point' in lens ? {point:from.lerp(lens.point,rx.performanceLayer.contact)} : lens;
      }
      if(requested && rx && follow){
        const origin=eyes[0].bone.getWorldPosition(new V()).lerp(eyes[1].bone.getWorldPosition(new V()),.5);
        target={parallel:ray(target,origin).clone().lerp(new V(...requested).sub(origin).normalize(),rx.performanceLayer.value).normalize()};
      }
      let demand = 0,
        ex = 0,
        ey = 0;
      for (const [i, e] of eyes.entries()) {
        const { s, bone, axis, rest } = e;
        const left = "eyes_look_left_" + s,
          right = "eyes_look_right_" + s,
          up = "eyes_look_up_" + s,
          down = "eyes_look_down_" + s;
        const open = 1 - clamp(o["eyes_closed_" + s] || 0);
        let x = (o[s + "x"] || 0) + (o[left] || 0) - (o[right] || 0),
          y = (o[s + "y"] || 0) + (o[up] || 0) - (o[down] || 0);
        if (opt.mode === "legacy") {
          x += opt.legacy[2 * i];
          y += opt.legacy[2 * i + 1];
        }
        if (follow && axis) {
          const a = aim(
            bone,
            rest,
            axis,
            target,
            opt.offset[0] + opt.offset[2 + i * 2],
            opt.offset[1] + opt.offset[3 + i * 2],
          );
          x = a.x;
          y = a.y;
          e.saturated = a.saturated;
          demand = Math.max(demand, Math.hypot(x, y));
          // Allow a small return margin before releasing the neck. A constant
          // leak here would leave the outer eye saturated indefinitely.
          if (a.saturated) {
            ex += (a.excess[0] + 0.06 * x * limits[0]) / 2;
            ey += (a.excess[1] + 0.06 * y * limits[1]) / 2;
          }
          // Lid raiser/tightener and cheek expressions remain composed. At full
          // closure suppress antagonists even for manual OpenXR overrides.
          if (!open) o["upper_lid_raiser_" + s] = 0;
        } else {
          const norm = Math.max(1, Math.hypot(x, y));
          x /= norm;
          y /= norm;
          e.saturated = norm > 1;
          bone.rotation.set(-y * limits[1], x * limits[0], 0);
        }
        o[left] = clamp(x);
        o[right] = clamp(-x);
        o[up] = clamp(y) * open;
        o[down] = clamp(-y) * open;
      }
      if (assist) {
        const k = 1 - Math.exp(-dt / 240);
        const release = 1 - T.MathUtils.smoothstep(demand, 0.75, 0.92);
        pan = T.MathUtils.clamp(pan + k * (ex - release * pan), -0.3, 0.3);
        tilt = T.MathUtils.clamp(tilt + k * (ey - release * tilt), -0.17, 0.17);
      }
      const status = `${phase} · ${!follow && opt.mode !== "legacy" ? "unsupported" : intent.state}${eyes.some((e) => e.saturated) ? " · limit" : ""}`;
      const pupil = optics.update(opt, o, lens, dt);
      if (el.dataset.gaze !== status) el.dataset.gaze = status;
      if (!opt.debug && overlay) {
        overlay.remove();
        overlay = undefined;
      }
      if (!opt.trace && !opt.debug && !el.hasAttribute("data-probe")) return;
      return () => {
        const reference = projection(camera);
        const rows = eyes.map(({ bone, s, iris, axis, shift, saturated }) => {
          if (!iris || !axis) return null;
          const p = bone.getWorldPosition(new V());
          const dir = pupilPoint(iris, shift).sub(p).normalize();
          const geometric = pupilPoint(iris, new T.Vector2())
            .sub(p)
            .normalize();
          return {
            pivot: p.toArray(),
            axis: dir.toArray(),
            geometricAxis: geometric.toArray(),
            geometricError: errorDegrees(geometric, ray(reference, p)),
            shift: shift.toArray(),
            saturated,
            closure: clamp(o["eyes_closed_" + s] || 0),
            cameraError: errorDegrees(dir, ray(reference, p)),
            targetError: errorDegrees(dir, ray(target, p)),
          };
        });
        const frame = {
          t,
          mode: opt.mode,
          material: opt.material,
          pupil,
          phase,
          state: intent.state,
          epoch: intent.epoch,
          audio: cue?.at,
          transition: intent.transition,
          limits: limits.map((x) => x / rad),
          target:
            "point" in target
              ? target.point.toArray()
              : target.parallel.toArray(),
          parallel: "parallel" in target,
          camera: camera.matrixWorld.toArray(),
          projection: camera.projectionMatrix.toArray(),
          eyes: rows,
        };
        node.eyeFrame = frame;
        if (opt.trace) {
          if (history.length >= 7200) history.splice(0, 600);
          history.push(frame);
        }
        if (!opt.debug) return;
        if (!overlay) {
          overlay = document.createElement("canvas");
          overlay.style.pointerEvents = "none";
          overlay.className = "eye-overlay";
          el.after(overlay);
        }
        if (overlay.width !== el.width || overlay.height !== el.height) {
          overlay.width = el.width;
          overlay.height = el.height;
        }
        const ctx = overlay.getContext("2d")!,
          w = el.width,
          h = el.height;
        const px = (v: T.Vector3): [number, number] => {
          v.project(camera);
          return [((1 + v.x) * w) / 2, ((1 - v.y) * h) / 2];
        };
        ctx.clearRect(0, 0, w, h);
        ctx.lineWidth = 2;
        ctx.font = "14px monospace";
        ctx.fillStyle = "#111c";
        ctx.fillRect(6, 6, Math.min(w - 12, 520), 72);
        ctx.fillStyle = "white";
        ctx.fillText(status, 12, 24);
        ctx.fillText(
          `target ${frame.target.map((n) => n.toFixed(2)).join(" ")} · ±${frame.limits.map((n) => n.toFixed(1)).join("/")}°`,
          12,
          45,
        );
        rows.forEach((v, i) => {
          if (!v) return;
          const p = new V(...v.pivot),
            a = new V(...v.axis);
          ctx.fillStyle = ctx.strokeStyle = v.saturated ? "#ff7850" : "#36fcff";
          ctx.fillText(
            `${i ? "R" : "L"} ${v.cameraError.toFixed(2)}°`,
            12 + 130 * i,
            66,
          );
          const [x, y] = px(p.clone());
          ctx.beginPath();
          ctx.arc(x, y, 4, 0, Math.PI * 2);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(...px(p.clone().addScaledVector(a, 0.19)));
          ctx.stroke();
          ctx.strokeStyle = "#ffcf54";
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(...px(p.clone().addScaledVector(ray(target, p), 0.19)));
          ctx.stroke();
        });
      };
    },
  };
}
