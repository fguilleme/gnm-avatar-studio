import { useEffect, useRef, useState } from "react";
import * as T from "three";
import { bare, paint, worn, type Makeup } from "./makeup";
import { loadRig } from "./loadRig";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { cameraReturn } from "./cameraReturn";
import { Motion, Pose, clamp } from "./motion";
import { createHair, groom, type Groom } from "./hair";
import { HairMotion } from "./hairMotion";
import { illuminate, lighting, tissue } from "./light";
import { speech } from "./speech";
import { budget } from "./quality";
import { rebind, type Preview } from "./preview";
export type View = {
  preview?: Preview;
  light: typeof lighting;
  hair: Groom;
  makeup: Makeup;
  angle: number;
  reset: number;
  bg: string;
  wire: boolean;
  compare: boolean;
};
export const defaults: View = {
  light: lighting,
  hair: groom,
  makeup: bare,
  angle: 0,
  reset: 0,
  bg: "#343843",
  wire: false,
  compare: false,
};
export const url = (id: string) => "/api/v1/avatars/" + id + "/";
export function Stage(props: {
  player: boolean;
  rx?: import("./reactions").Reactions;
  children?: React.ReactNode;
  id: string;
  pose: Pose;
  view: View;
  onNames: (n: string[]) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null),
    talkFrame = useRef<HTMLDivElement>(null),
    latest = useRef(props);
  latest.current = props;
  const [error, setError] = useState(""),
    [retry, setRetry] = useState(0),
    [fps, setFps] = useState(0),
    [ready, setReady] = useState(false);
  useEffect(() => {
    const el = ref.current!;
    el.dataset.ready = "false";
    delete el.dataset.draws;
    delete el.dataset.fps;
    setFps(0);
    setReady(false);
    setError("");
    if (!props.id) return;
    let renderer: T.WebGLRenderer;
    try {
      renderer = new T.WebGLRenderer({
        canvas: el,
        antialias: true,
        alpha: true,
        powerPreference: "high-performance",
      });
    } catch {
      setError("WebGL 2 unavailable");
      return;
    }
    const scene = new T.Scene(),
      camera = new T.PerspectiveCamera(29, 1, 0.01, 4),
      controls = new OrbitControls(camera, el);
    // Let only one source of inertia move the camera after release.
    const spring = props.player ? cameraReturn(controls) : undefined;
    controls.enableDamping = !props.player;
    controls.dampingFactor = 0.12;
    controls.minDistance = 0.19;
    controls.maxDistance = 1.6;
    let density = Math.min(window.devicePixelRatio, 1.65),
      slow = 0,
      compact = innerWidth < 520;
    const safeArea = talkFrame.current;
    const resize = () => {
      let w = el.clientWidth,
        h = el.clientHeight;
      if (!w || !h) return;
      camera.aspect = w / h;
      camera.zoom = Math.min(1, camera.aspect / 0.72);
      if (safeArea && safeArea.clientHeight) {
        // Fit the neutral head (hair above the orbit target, jaw below it)
        // once per viewport, not per line of dialogue. Keep the canvas full
        // size so shoulders and scenery still extend behind the controls.
        const bottom = safeArea.offsetTop + safeArea.clientHeight;
        camera.zoom = Math.min(camera.zoom, safeArea.clientHeight / (0.76 * h));
        // With the HUD up a short screen can require a downward shift.
        // Bound both sides of the head rather than scaling it down again.
        const topLimit = h / 2 - 0.42 * h * camera.zoom - safeArea.offsetTop;
        const lift = Math.max(
          Math.min(0, topLimit),
          h / 2 + 0.34 * h * camera.zoom - bottom,
        );
        camera.setViewOffset(w, h, 0, lift, w, h);
      } else camera.clearViewOffset();
      el.dataset.framed = String(camera.aspect / camera.zoom >= 0.719);
      renderer.setPixelRatio(density);
      renderer.setSize(w, h, false);
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    if (safeArea) ro.observe(safeArea);
    resize();
    const lights = illuminate(scene, renderer);
    let dead = false,
      frame = 0,
      last = 0,
      count = 0,
      reset = -1;
    const motion = new Motion(),
      strands = new HairMotion(),
      meshes: T.SkinnedMesh[] = [];
    let lastHairBuild = -Infinity;
    let skin: T.MeshStandardMaterial | undefined;
    const closure = new T.Vector2();
    // Shared by the oral materials, driven by the final pose (including speech).
    const mouthOpening = { value: 0 };
    let original: T.Texture | undefined, pigment: T.CanvasTexture | undefined;
    let lastMakeup: Makeup | undefined,
      paintedAt = -Infinity;
    function applyMakeup(m: Makeup, t: number) {
      if (
        !skin ||
        !original ||
        m === lastMakeup ||
        (worn(m) && t - paintedAt < 65)
      )
        return;
      lastMakeup = m;
      paintedAt = t;
      if (!worn(m)) {
        skin.map = original;
        pigment?.dispose();
        pigment = undefined;
        return;
      }
      const image = paint(
        original.image as ImageBitmap | HTMLImageElement,
        m,
        pigment?.image,
      );
      if (!pigment) {
        pigment = new T.CanvasTexture(image);
        pigment.flipY = original.flipY;
        pigment.colorSpace = original.colorSpace;
        pigment.anisotropy = original.anisotropy;
      }
      pigment.needsUpdate = true;
      skin.map = pigment;
    }
    let hairstyle: ReturnType<typeof createHair>, previous: Groom | undefined;
    function clearHair() {
      if (hairstyle) {
        hairstyle.removeFromParent();
        hairstyle.geometry.dispose();
        hairstyle.material.map?.dispose();
        hairstyle.material.dispose();
        hairstyle = undefined;
      }
    }
    const clean = (obj: T.Object3D) =>
      obj.traverse((m) => {
        if (m instanceof T.SkinnedMesh) {
          m.geometry.dispose();
          m.material.normalMap?.dispose();
          m.material.map?.dispose();
          m.material.dispose();
          m.skeleton.dispose();
        }
      });
    const loading = new AbortController();
    loadRig(props.id, url(props.id), loading.signal)
      .then((g) => {
        if (dead) {
          clean(g.scene);
          return;
        }
        scene.add(g.scene);
        g.scene.traverse((m) => {
          if (m instanceof T.SkinnedMesh) {
            m.frustumCulled = false;
            meshes.push(m);
            const mat = m.material as T.MeshStandardMaterial;
            tissue(mat, closure);
            if (mat.name === "Skin" && mat.map) {
              skin = mat;
              original = mat.map;
            }
            const oral = mat.name;
            if (["Tongue", "Dentition", "Enamel", "Gums"].includes(oral)) {
              // Pre-v2 GLBs lack baked depth occlusion and use flat vertex colors.
              const legacy =
                oral === "Dentition" ||
                (oral === "Tongue" && mat.color.getHex() === 0xffffff);
              const enamel = oral === "Enamel" || oral === "Dentition";
              mat.roughness = enamel ? 0.48 : 0.74;
              if (legacy)
                mat.color.multiplyScalar(oral === "Tongue" ? 0.42 : 0.58);
              mat.customProgramCacheKey = () => `oral-shadow:${oral}`;
              mat.onBeforeCompile = (s) => {
                s.uniforms.gnmJaw = mouthOpening;
                // Baked vertex colors already shade the rear of the mouth.
                // Approximate the light blocked by lips and cheeks as well:
                // less sky fill than key light, and no self-lit teeth.
                s.fragmentShader = "uniform float gnmJaw;\n" + s.fragmentShader.replace(
                  "#include <opaque_fragment>",
                  `
                  float aperture = smoothstep(0.0, 0.85, gnmJaw);
                  vec3 cavity = reflectedLight.directDiffuse
                    + 0.46 * reflectedLight.indirectDiffuse
                    + ${enamel ? "0.16" : "0.045"} * (reflectedLight.directSpecular + reflectedLight.indirectSpecular);
                  outgoingLight = cavity * mix(${enamel ? "0.28, 0.57" : "0.12, 0.39"}, aperture);
                  #include <opaque_fragment>`,
                );
              };
            }
            // The cornea is an independent GNM shell. A narrow, view-dependent glint
            // follows the light instead of painting a static catchlight on the iris.
            if (m.material.name.startsWith("Cornea")) {
              const old = m.material;
              m.material = new T.MeshPhysicalMaterial({
                color: 0x101010,
                roughness: 0.16,
                metalness: 0,
                specularIntensity: 0.74,
                transparent: true,
                opacity: 0.086,
                depthWrite: false,
              });
              // Softbox reflection on the moving, skinned outer surface.
              m.material.onBeforeCompile = (
                shader: T.WebGLProgramParametersWithUniforms,
              ) => {
                shader.fragmentShader = shader.fragmentShader.replace(
                  "#include <opaque_fragment>",
                  `
                  vec3 ray = reflect(-normalize(vViewPosition), normal);
                  vec3 lamp = normalize(mat3(viewMatrix)*vec3(-.32,.22,1.));
                  float glint = smoothstep(.983,.999,dot(ray,lamp));
                  outgoingLight += vec3(1.37,1.32,1.21)*glint;
                  diffuseColor.a = mix(diffuseColor.a,.89,glint);
                  #include <opaque_fragment>
                `,
                );
              };
              old.dispose();
            }
          }
        });
        const bone = (n: string) => g.scene.getObjectByName(n)!,
          neck = g.scene.getObjectByName("neck"),
          head = bone("head"),
          left = bone("left_eye"),
          right = bone("right_eye");
        const neckRest = neck?.rotation.x ?? 0;
        const names = Object.keys(meshes[0].morphTargetDictionary!);
        props.onNames(names);
        const eyes = [left, right].map((bone, i) => {
          const s = i ? "r" : "l";
          return {
            bone,
            x: s + "x",
            y: s + "y",
            up: "eyes_look_up_" + s,
            down: "eyes_look_down_" + s,
            left: "eyes_look_left_" + s,
            right: "eyes_look_right_" + s,
            shut: "eyes_closed_" + s,
          };
        });
        let applied: Preview | undefined;
        const rad = Math.PI / 180;
        function tick(t: number) {
          const { pose, view } = latest.current;
          if (
            view.preview &&
            view.preview.id === props.id &&
            applied !== view.preview
          ) {
            rebind(meshes, head, view.preview);
            applied = view.preview;
            previous = undefined;
            el.dataset.edited = "true";
          }
          lights.update(view.light);
          applyMakeup(view.makeup, t);
          // Sway is a live uniform. Never rebuild geometry or the strand
          // atlas while adjusting only its strength.
          const built = previous;
          if (
            built &&
            built !== view.hair &&
            (Object.keys(groom) as (keyof Groom)[]).every(
              (k) => k === "sway" || built[k] === view.hair[k],
            )
          )
            previous = view.hair;
          if (
            previous !== view.hair &&
            (!previous || t - lastHairBuild >= 75)
          ) {
            lastHairBuild = t;
            previous = view.hair;
            clearHair();
            hairstyle = createHair(head, view.hair, compact, strands);
            if (hairstyle) head.add(hairstyle);
          }
          if (reset !== view.reset) {
            reset = view.reset;
            const a = view.angle * rad;
            const center = Math.abs(view.angle) > 60 ? -0.01 : 0.045;
            controls.target.set(0, 0.28, center);
            const d = Math.abs(view.angle) > 60 ? 0.77 : 0.619;
            camera.position.set(
              d * Math.sin(a),
              0.28,
              d * Math.cos(a) + center,
            );
            camera.lookAt(controls.target);
            controls.update();
            spring?.captureHome();
          }
          spring?.step(t);
          const rx = latest.current.rx;
          const x =
              Math.atan2(camera.position.x, camera.position.z - 0.045) * 2.1,
            y = (camera.position.y - 0.28) * 4;
          const o =
            rx?.demo?.(x, y, speech.settings.head) ??
            motion.sample(
              pose,
              t,
              x,
              y,
              speech.head,
              speech.settings.head,
              rx?.enabled,
              rx?.phase === "armed" && !rx.active,
            );
          if (!rx?.demo) {
            rx?.apply(o, pose, t, speech.settings.head);
            speech.apply(o, rx?.enabled);
          }
          // Fit-specific contact envelope. Scale both corners equally to preserve
          // asymmetry, not the jaw, the teeth, or the user's underlying mesh.
          const caps: number[] | undefined = head.userData.smileLimits;
          if (caps) {
            const z = clamp(o.jaw_drop || 0) * (caps.length - 1),
              k = Math.min(Math.floor(z), caps.length - 2);
            const max = T.MathUtils.lerp(caps[k], caps[k + 1], z - k);
            const l = o.lip_corner_puller_l || 0,
              r = o.lip_corner_puller_r || 0,
              peak = Math.max(l, r);
            if (peak > max) {
              o.lip_corner_puller_l = (l * max) / peak;
              o.lip_corner_puller_r = (r * max) / peak;
            }
          }
          g.scene.position.y = o.breath * 0.00048;
          if (neck) neck.rotation.x = neckRest + (o.neckLean || 0) * rad;
          head.rotation.set(
            -(o.pitch || 0) * rad,
            (o.yaw || 0) * rad,
            (o.roll || 0) * rad,
            "YXZ",
          );
          for (const eye of eyes) {
            // Opposing drive channels cancel; close the lids without adding a
            // second vertical lid displacement. Eyeballs still track the target.
            const x =
                (o[eye.x] || 0) + (o[eye.left] || 0) - (o[eye.right] || 0),
              y = (o[eye.y] || 0) + (o[eye.up] || 0) - (o[eye.down] || 0);
            const norm = Math.max(1, Math.hypot(x, y)),
              open = 1 - (o[eye.shut] || 0);
            o[eye.left] = clamp(x / norm);
            o[eye.right] = clamp(-x / norm);
            o[eye.up] = clamp(y / norm) * open;
            o[eye.down] = clamp(-y / norm) * open;
            eye.bone.rotation.set((-y / norm) * 0.33, (x / norm) * 0.45, 0);
          }
          if (hairstyle) {
            strands.step(
              t,
              head.quaternion,
              clamp(view.hair.sway / 100) * 1.65,
            );
            hairstyle.material.wireframe = view.wire;
          }
          for (const m of meshes) {
            (m.material as T.MeshStandardMaterial).wireframe = view.wire;
            const v = m.morphTargetInfluences!;
            for (let i = 0; i < names.length; i++)
              v[i] = clamp(o[names[i]] || 0);
          }
          controls.update();
          mouthOpening.value = clamp(o.jaw_drop || 0);
          closure.set(clamp(o.eyes_closed_l || 0), clamp(o.eyes_closed_r || 0));
          renderer.render(scene, camera);
          rx?.debugFrame?.(o);
          if (el.hasAttribute("data-probe"))
            Object.assign(el, {
              cameraView: [
                controls.getAzimuthalAngle(),
                controls.getPolarAngle(),
                controls.getDistance(),
                ...controls.target.toArray(),
              ],
              reaction: rx && {
                t: performance.now(),
                phase: rx.phase,
                active: rx.active,
                turn: rx.turn,
                revision: rx.revision,
                attitude: rx.attitude,
                nuance: rx.nuance,
                decision: rx.decision,
                gesture: rx.gesture,
                contact: rx.contact,
                brow: o.brow_lowerer_l || 0,
                nose: o.nose_wrinkler_l || 0,
                closure: o.eyes_closed_l || 0,
                gaze: o.lx || 0,
                gazeY: o.ly || 0,
                neck: neck ? (neck.rotation.x - neckRest) / rad : 0,
                breath: g.scene.position.y,
                smileR: o.lip_corner_puller_r || 0,
                press: o.lip_pressor_l || 0,
                inner: o.inner_brow_raiser_l || 0,
                browR: o.brow_lowerer_r || 0,
                cheek: o.cheek_raiser_l || 0,
                smile: o.lip_corner_puller_l || 0,
                eye: o.upper_lid_raiser_l || 0,
                engine: rx.engine,
                reason: rx.reason,
                drops: rx.dropped,
              },
              sample: [
                performance.now(),
                speech.time,
                speech.frame.family,
                o.jaw_drop || 0,
                o.lip_pressor_l || 0,
                head.rotation.y / rad,
                -head.rotation.x / rad,
                head.rotation.z / rad,
              ],
            });
          if (el.dataset.emotion !== pose.emotion)
            el.dataset.emotion = pose.emotion;
          if (el.dataset.state !== pose.state) el.dataset.state = pose.state;
          if (!last) {
            last = t;
            el.dataset.ready = "true";
            setReady(true);
          } else if (++count && t - last >= 1000) {
            const f = Math.round((count * 1000) / (t - last));
            slow =
              f < 28 &&
              t - last < 1500 &&
              document.visibilityState === "visible"
                ? slow + 1
                : 0;
            if (slow >= 2) {
              const next = budget(f, density, window.innerWidth);
              if (!compact) {
                compact = true;
                previous = undefined;
              }
              if (next < density - 0.03) {
                density = next;
                resize();
              }
              slow = 0;
            }
            el.dataset.draws = String(renderer.info.render.calls);
            el.dataset.fps = String(f);
            setFps(f);
            count = 0;
            last = t;
          }
          frame = requestAnimationFrame(tick);
        }
        frame = requestAnimationFrame(tick);
      })
      .catch((e) => {
        if (!dead)
          setError(
            "Could not load the rig: " +
              (e instanceof Error ? e.message : String(e)),
          );
      });
    return () => {
      dead = true;
      loading.abort();
      cancelAnimationFrame(frame);
      ro.disconnect();
      spring?.dispose();
      controls.dispose();
      clearHair();
      if (pigment) original?.dispose();
      clean(scene);
      lights.dispose();
      renderer.dispose();
    };
  }, [props.id, props.player, retry]);
  return (
    <div
      className="surface"
      style={{
        background: `radial-gradient(ellipse at 48% 42%,${props.view.bg},#111318 97%)`,
      }}
    >
      {props.children}
      <canvas ref={ref} />
      {props.rx && (
        <div ref={talkFrame} className="talk-frame" aria-hidden="true" />
      )}
      {!ready && (
        <div className="empty">
          {error ? (
            <div role="status">
              {error}
              <button type="button" onClick={() => setRetry((n) => n + 1)}>
                Retry
              </button>
            </div>
          ) : !props.id ? (
            "Import a portrait to begin"
          ) : (
            "Loading avatar…"
          )}
        </div>
      )}
      {ready && <small className="fps">{fps || "–"} FPS</small>}
      {props.view.compare && props.id && (
        <img className="compare" src={url(props.id) + "portrait.png"} />
      )}
    </div>
  );
}
