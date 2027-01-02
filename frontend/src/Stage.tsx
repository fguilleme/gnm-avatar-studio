import { useEffect, useRef, useState } from "react";
import * as T from "three";
import { lashFan, lidInk } from "./lashes";
import { bare, paint, tone, type Makeup } from "./makeup";
import { loadRig } from "./loadRig";
import { eyeRig } from "./eyeRig";
import { mouthMaterials } from "./mouth";
import { skinMaterial } from "./skin";
import type { Skin } from "./skinSettings";
import type { Mouth } from "./mouthSettings";
import { settings, type Options } from "./attention";
import { incisorLift } from "./incisors";
import { guardLips, rigMaterial } from "./lipGuard";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { cameraReturn } from "./cameraReturn";
import { Motion, Pose, clamp } from "./motion";
import { createHair, groom, type Groom } from "./hair";
import { crewNeck, fitCrewNeck } from "./crewNeck";
import { hairShade } from "./hairShade";
import { hairDetail, hairMode, type Detail } from "./hairDetail";
import { hairOit } from "./hairOit";
import { installF } from "./hairF";
import { HairMotion } from "./hairMotion";
import { shoulders } from './shoulders';
import { bustA } from './bustA';
import { teeMotion } from './teeMotion';
import { resolveBust, frameZoom, portraitLight, bodyDrive } from './playerBust';
import { illuminate, lighting, tissue } from "./light";
import { speech } from "./speech";
import { budget } from "./quality";
import { rebind, type Preview } from "./preview";
import {
  CAMERA_ZONES,
  CAMERA_ZONE_LABELS,
  createZoneCamera,
  type CameraZoneSource,
  type ZoneCameraController,
} from "./stageCamera";
import "./stageCamera.css";
import { rendered } from './trial';
export type View = {
  inspectMakeup?: "before" | "after";
  bust?: import('./playerBust').BustMode;
  trial?: { rig:string; query:string };
  eyes?: Options;
  mouth?: Mouth;
  skin?: Skin;
  preview?: Preview;
  rigRevision?: number;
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
  headTest?: import('./headTest').HeadTest;
  finishTest?: (test: import('./headTest').HeadTest) => void;
  fringeView?: React.RefObject<import("./fringeTools").FringeView | null>;
  capturePose?: () => import("./motion").Weights;
  rx?: import("./reactions").Reactions;
  children?: React.ReactNode;
  id: string;
  pose: Pose;
  view: View;
  onNames: (n: string[]) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null),
    talkFrame = useRef<HTMLDivElement>(null),
    zoneCamera = useRef<ZoneCameraController | null>(null),
    latest = useRef(props);
  latest.current = props;
  const [error, setError] = useState(""),
    [retry, setRetry] = useState(0),
    [fps, setFps] = useState(0),
    [ready, setReady] = useState(false);
  const showZoneCamera =
    !props.player && !props.fringeView && !props.capturePose;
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
        stencil: true,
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
    controls.enableDamping = !props.player && !props.fringeView;
    controls.dampingFactor = 0.12;
    controls.minDistance = 0.19;
    controls.maxDistance = 1.6;
    let zoneHair: T.Object3D | undefined,
      cameraSource: CameraZoneSource | undefined;
    const zoneController = showZoneCamera
      ? createZoneCamera(
          camera,
          controls,
          () =>
            cameraSource
              ? { ...cameraSource, hair: zoneHair }
              : undefined,
        )
      : undefined;
    zoneCamera.current = zoneController ?? null;
    let density = Math.min(window.devicePixelRatio, 1.65),
      slow = 0,
      compact = innerWidth < 520;
    let query = new URLSearchParams(props.view.trial?.query ?? location.search);
    const conversation = props.player && !!props.rx && !query.has('demo');
    const { fit, animateTee } = resolveBust(
      props.id, conversation, query, undefined, props.view.bust, !!props.view.trial,
    );
    const safeArea = talkFrame.current;
    const resize = () => {
      let w = el.clientWidth,
        h = el.clientHeight;
      if (!w || !h) return;
      camera.aspect = w / h;
      camera.zoom = Math.min(
        1,
        camera.aspect / (props.fringeView ? 0.94 : 0.72),
      );
      if (safeArea && safeArea.clientHeight) {
        // Fit the neutral head (hair above the orbit target, jaw below it)
        // once per viewport, not per line of dialogue. Keep the canvas full
        // size so shoulders and scenery still extend behind the controls.
        const bottom = safeArea.offsetTop + safeArea.clientHeight;
        camera.zoom = frameZoom(camera.zoom, safeArea.clientHeight / (0.76 * h), conversation, fit, animateTee);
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
    let ocular: ReturnType<typeof eyeRig> | undefined;
    const baseEyes = settings(query, null, false);
    // The procedural environment itself needs a half-float PMREM. A DOM
    // fallback alone would leave Three rendering to an incomplete target.
    if (
      !renderer.extensions.has("EXT_color_buffer_float") &&
      !renderer.extensions.has("EXT_color_buffer_half_float") &&
      ["e", "f", "g"].includes(query.get("hair") ?? "")
    ) {
      scene.environment = null;
      console.warn("[GNM E/F] no FP16 PMREM; analytic rig only");
    }
    let deep: ReturnType<typeof installF>;
    const preview = () => {
      query = new URLSearchParams(location.search);
      previous = undefined;
    };
    window.addEventListener("gnm-preview-f", preview);
    let detail: Detail | undefined;
    let measuredFps = 60;
    let lastHairBuild = -Infinity;
    let skin: T.MeshStandardMaterial | undefined;
    const closure = new T.Vector2(), liner = lidInk();
    let lashes: ReturnType<typeof lashFan> | null;
    // Shared by the oral materials, driven by the final pose (including speech).
    const mouthOpening = { value: 0 };
    let original: T.Texture | undefined, pigment: T.CanvasTexture | undefined;
    let lastMakeup: Makeup | undefined,
      paintedAt = -Infinity;
    function applyMakeup(m: Makeup, t: number) {
      if (!skin || !original || m === lastMakeup) return;
      const previous = lastMakeup;
      if (previous && (["lips", "cheeks", "eyes"] as const).every(
        zone => previous[zone] === m[zone] && tone(previous, zone) === tone(m, zone),
      )) {
        // Uniforms and fibres only: no 1K canvas upload during a lash gesture.
        liner.set(m);
        lastMakeup = m;
        return;
      }
      if ((m.lips || m.cheeks || m.eyes) && t - paintedAt < 65) return;
      lastMakeup = m;
      paintedAt = t;
      liner.set(m);
      if (!m.lips && !m.cheeks && !m.eyes) {
        skin.map = original;
        pigment?.dispose();
        pigment = undefined;
        return;
      }
      const image = paint(
        original.image as ImageBitmap | HTMLImageElement,
        { ...m, liner: 0 },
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
    let extension: ReturnType<typeof shoulders>;
    const lightMode = query.get('light');
    let shirt: ReturnType<typeof crewNeck> | undefined;
    let composite: ReturnType<typeof hairOit>;
    function clearHair() {
      deep = undefined;
      composite = undefined;
      zoneHair = undefined;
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
          const mat = rigMaterial(m);
          mat.normalMap?.dispose();
          mat.map?.dispose();
          mat.dispose();
          m.skeleton.dispose();
        }
      });
    const loading = new AbortController();
    loadRig(props.id, url(props.id), loading.signal, props.view.trial?.rig, props.view.rigRevision)
      .then((g) => {
        if (dead) {
          clean(g.scene);
          return;
        }
        const source = !props.player && !props.fringeView && !props.capturePose ? new Blob([g.bytes]) : undefined;
        scene.add(g.scene);
        g.scene.traverse((m) => {
          if (m instanceof T.SkinnedMesh) {
            m.frustumCulled = false;
            meshes.push(m);
            const mat = rigMaterial(m);
            tissue(mat, closure, liner);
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
              const lift =
                oral === "Enamel" ? incisorLift(m.geometry) : undefined;
              if (lift) m.geometry.setAttribute("incisorLift", lift);
              mat.customProgramCacheKey = () => `oral-shadow:${oral}:${!!lift}`;
              mat.onBeforeCompile = (s) => {
                if (lift) {
                  s.vertexShader =
                    "attribute float incisorLift;\n" +
                    s.vertexShader.replace(
                      "#include <begin_vertex>",
                      "#include <begin_vertex>\ntransformed.y += incisorLift;",
                    );
                }
                s.uniforms.gnmJaw = mouthOpening;
                // Vertex colors already shade the back of the mouth. Let soft
                // fill reach the tongue even when the lips block the key light.
                // Keep it tied to scene lighting, not an emissive floor.
                s.fragmentShader =
                  "uniform float gnmJaw;\n" +
                  s.fragmentShader.replace(
                    "#include <opaque_fragment>",
                    `
                  float aperture = smoothstep(0.0, 0.72, gnmJaw);
                  vec3 cavity = reflectedLight.directDiffuse
                    + ${enamel ? "0.90" : "1.35"} * reflectedLight.indirectDiffuse
                    + ${enamel ? "0.16" : "0.045"} * (reflectedLight.directSpecular + reflectedLight.indirectSpecular);
                  outgoingLight = cavity * mix(${enamel ? "0.68, 0.84" : "0.52, 0.95"}, aperture);
                  #include <opaque_fragment>`,
                  );
              };
            }
            // The cornea is an independent GNM shell. A narrow, view-dependent glint
            // follows the light instead of painting a static catchlight on the iris.
            if (m.material.name.startsWith("Cornea")) {
              const old = m.material;
              m.material = new T.MeshPhysicalMaterial({
                name: old.name,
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
        if (renderer.getContext().getContextAttributes()?.stencil)
          guardLips(meshes);
        const bone = (n: string) => g.scene.getObjectByName(n)!,
          neck = g.scene.getObjectByName("neck"),
          head = bone("head"),
          left = bone("left_eye"),
          right = bone("right_eye");
        const neckRest = neck?.rotation.x ?? 0;
        const body = meshes.find((m) => rigMaterial(m).name === "Skin");
        cameraSource = {
          root: g.scene,
          head,
          eyes: [left, right],
          meshes,
        };
        let shade: ReturnType<typeof hairShade> | undefined;
        if (neck && body) {
          shirt = crewNeck();
          fitCrewNeck(shirt, body.geometry, neck.position);
          neck.add(shirt);
          if (fit !== undefined) {
            extension = shoulders(body, neck, shirt, props.view.light.exposure, fit);
            if (extension) bustA(shirt, 0, 0, 0, 0, true);
          }
        }
        const driveTee = shirt && animateTee && props.player &&
          !query.has('demo') ? teeMotion(shirt, !extension) : undefined;
        const names = Object.keys(meshes[0].morphTargetDictionary!);
        props.onNames(names);
        const eyes = eyeRig(props.id, el, head, [left, right], meshes, camera, lights);
        ocular = eyes;
        const updateSkin = skinMaterial(props.id, body, el, renderer, scene, camera);
        const updateMouth = mouthMaterials(meshes, head, camera, el);
        let applied: Preview | undefined;
        const rad = Math.PI / 180;
        let frozen: View["inspectMakeup"];
        function tick(t: number) {
          if (!props.player && el.dataset.trialPaused) {
            frame = requestAnimationFrame(tick);
            return;
          }
          const { pose, view } = latest.current;
          // Repaint just the already posed scene. No sampling or guide steps
          // between comparison frames, and never store Before as a draft.
          if (view.inspectMakeup && skin && original && lastMakeup === view.makeup && previous === view.hair && last) {
            if (frozen !== view.inspectMakeup) {
              frozen = view.inspectMakeup;
              const map = skin.map, alpha = liner.ink.w, visible = lashes?.mesh.visible;
              if (frozen === "before") {
                liner.ink.w = 0;
                if (lashes) lashes.mesh.visible = false;
              }
              skin.map = frozen === "before" ? original : map;
              updateSkin(view.skin);
              if (composite) composite();
              else renderer.render(scene, camera);
              skin.map = map;
              liner.ink.w = alpha;
              if (lashes) lashes.mesh.visible = !!visible;
              el.dataset.pigment = frozen;
            }
            frame = requestAnimationFrame(tick);
            return;
          }
          if (frozen) {
            frozen = undefined;
            delete el.dataset.pigment;
          }
          if (
            view.preview &&
            view.preview.id === props.id &&
            applied !== view.preview
          ) {
            rebind(meshes, head, view.preview);
            eyes.rebind();
            if (shirt && neck && body)
              fitCrewNeck(shirt, body.geometry, neck.position);
            applied = view.preview;
            previous = undefined;
            el.dataset.edited = "true";
          }
          const modeled = !!extension && portraitLight(fit, view.light, lightMode, !!view.trial);
          lights.update(view.light, modeled);
          if (extension && !view.trial) {
            if (lightMode === 'front') lights.key.position.set(0, .65, 4);
            if (lightMode === 'rake') lights.key.position.set(-5, .75, .45);
          }
          applyMakeup(view.makeup, t);
          // Sway is a live uniform. Never rebuild geometry or the strand
          // atlas while adjusting only its strength.
          const built = previous;
          if (
            built &&
            built !== view.hair &&
            built.renderer === view.hair.renderer &&
            built.strands === view.hair.strands &&
            built.locksG === view.hair.locksG &&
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
            // Reconfigure the groom in place: keep the rig, camera and timeline.
            const mode = hairMode(query, view.hair);
            const studio = ["studio", "d", "e", "f", "g"].includes(mode);
            detail = hairDetail(query, view.hair, props.id);
            const caps = renderer.capabilities;
            if (detail?.g && caps.maxAttributes < 15) {
              console.warn("[GNM G] attribute limit; trying F");
              const fallback = new URLSearchParams(query);
              fallback.set("hair", "f");
              detail = hairDetail(fallback, view.hair);
            }
            if (mode === "f" && !detail?.f)
              console.info("[GNM F] all five disabled; effective E");
            if (
              detail?.f &&
              (caps.maxVertexTextures < 5 || caps.maxAttributes < 14)
            ) {
              console.warn(
                "[GNM F] insufficient attributes or textures; effective E",
                detail.f,
              );
              const fallback = new URLSearchParams(query);
              fallback.set("hair", "e");
              detail = hairDetail(fallback, view.hair);
            }
            if (
              detail?.strands &&
              (caps.maxVertexTextures < (detail.physicsE ? 4 : 3) ||
                caps.maxAttributes < 12)
            ) {
              console.warn(
                "[GNM E] D fallback: insufficient vertex textures or attributes",
              );
              detail = hairDetail(new URLSearchParams("hair=d"));
            }
            if (detail?.lighting && skin && !shade) {
              shade = hairShade(skin);
              skin.needsUpdate = true;
            } else if (!detail?.lighting) {
              // Neutralize the installed shader without stacking compile hooks.
              shade?.();
            }
            hairstyle = createHair(
              head,
              view.hair,
              compact,
              strands,
              studio || mode === "guides" ? shirt?.scale : undefined,
              studio,
              detail,
              body?.geometry,
            );
            if (hairstyle) head.add(hairstyle);
            el.dataset.sculpt = hairstyle?.geometry.userData.sculptPaused ? 'paused' : 'ready';
            zoneHair = hairstyle;
            if (hairstyle && detail?.f)
              deep = installF(
                renderer,
                scene,
                hairstyle,
                hairstyle.curves?.mesh,
                detail.f,
                view.hair,
                detail.g,
              );
            if (hairstyle?.curves && detail?.oit)
              composite = hairOit(
                renderer,
                scene,
                camera,
                hairstyle,
                hairstyle.curves.mesh,
              );
            if (detail?.physicsE !== undefined)
              console.info(
                "[GNM E] effective",
                hairstyle?.curves ? (composite ? "OIT" : "alpha") : "ribbons",
                detail.physicsE ? "physics E" : "physics D",
              );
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
            if (extension && !driveTee) {
              const focus = Math.abs(view.angle) > 60 ? .044 : center;
              controls.target.set(0, .249, focus);
              camera.position.set(.687 * Math.sin(a), .249, .687 * Math.cos(a) + focus);
            }
            if (props.fringeView) {
              controls.target.set(0, 0.235, 0.014);
              camera.position.set(.84*Math.sin(a), .235, .014+.84*Math.cos(a));
            }
            zoneController?.cancel();
            camera.lookAt(controls.target);
            controls.update();
            spring?.captureHome();
          }
          spring?.step(t);
          const rx = latest.current.rx;
          const x =
              Math.atan2(camera.position.x, camera.position.z - 0.045) * 2.1,
            y = (camera.position.y - 0.28) * 4;
          const capture = latest.current.capturePose;
          const o =
            capture?.() ??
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
          if (!capture && !rx?.demo) {
            rx?.apply(o, pose, t, speech.settings.head);
            rx?.performanceLayer?.apply(o,t,speech.bound);
            speech.apply(o, rx?.enabled);
          }
          const test = latest.current.headTest;
          if (test && !props.player && !capture && !rx) {
            if (speech.head) test.stop();
            const axis = test.move.axis;
            const max = { yaw: 55, pitch: 30, roll: 25 }[axis];
            o[axis] = T.MathUtils.clamp((o[axis] || 0) + test.sample(t), -max, max);
            if (test.done) latest.current.finishTest?.(test);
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
          g.scene.position.y = extension ? 0 : o.breath * 0.00048;
          driveTee?.(t, true, o.breath, o.roll || 0, o.yaw || 0,
            speech.bound ? 'speaking' : rx?.phase ?? 'idle', o.jaw_drop || 0);
          if (extension && shirt) {
            if (!driveTee) bustA(shirt, o.breath, ...bodyDrive(o.roll || 0, o.yaw || 0), true);
            extension.profile();
          }
          if (neck) neck.rotation.x = neckRest + (o.neckLean || 0) * rad;
          head.rotation.set(
            -(o.pitch || 0) * rad,
            (o.yaw || 0) * rad,
            (o.roll || 0) * rad,
            "YXZ",
          );
          zoneController?.step(t);
          controls.update();
          const inspectEyes = eyes.pose(
            t, o, view.eyes ?? baseEyes,
            rx?.enabled ? rx.phase : pose.state, rx,
            !capture && speech.settings.head > 0,
          );
          if (hairstyle) {
            const startGuide = el.hasAttribute("data-probe")
              ? performance.now()
              : null;
            const sway = props.fringeView ? 0 : clamp(view.hair.sway / 100);
            hairstyle.guides?.step(t, sway);
            if (startGuide !== null)
              el.dataset.guideMs = String(performance.now() - startGuide);
            strands.step(
              t,
              head.quaternion,
              sway * 1.65,
            );
            hairstyle.updateSurface?.();
            hairstyle.material.wireframe = view.wire;
          }
          if (detail?.lighting) shade?.(hairstyle, hairstyle?.guides?.texture);
          if (shirt) shirt.visible = !extension && !view.wire;
          for (const m of meshes) {
            rigMaterial(m).wireframe = view.wire;
            const v = m.morphTargetInfluences!;
            for (let i = 0; i < names.length; i++)
              v[i] = clamp(o[names[i]] || 0);
          }
          mouthOpening.value = clamp(o.jaw_drop || 0);
          updateMouth(view.mouth);
          hairstyle?.curves?.adapt(
            measuredFps,
            controls.getDistance(),
            speech.head !== undefined,
          );
          closure.set(clamp(o.eyes_closed_l || 0), clamp(o.eyes_closed_r || 0));
          if (body && lastMakeup?.mascara && lashes === undefined)
            lashes = lashFan(body, head) ?? null;
          lashes?.update(lastMakeup?.mascara ?? 0, closure);
          if (extension) {
            g.scene.updateMatrixWorld(true);
            extension.update();
          }
          deep?.render();
          updateSkin(view.skin);
          if (composite) composite();
          else renderer.render(scene, camera);
          if (source && previous===view.hair && lastMakeup===view.makeup) rendered(el,{id:props.id,rig:source,view,query});
          inspectEyes?.();
          if (
            props.fringeView &&
            hairstyle &&
            previous &&
            (props.fringeView.current?.hair !== previous ||
              props.fringeView.current.mesh !== hairstyle)
          )
            props.fringeView.current = {
              mesh: hairstyle,
              body,
              shirt,
              camera,
              hair: previous,
            };
          rx?.debugFrame?.(o);
          if (el.hasAttribute("data-probe"))
            Object.assign(el, {
              bust: extension && {
                fit, modeled, breath: o.breath, gap: extension.gap(), normalGap: extension.normalGap(),
                point: extension.mesh.geometry.getAttribute('position').getZ(385),
                key: lights.key.position.toArray(), intensity: lights.key.intensity,
                sky: lights.sky.intensity, fill: lights.fill.intensity,
              },
              renderedLook: {hair:previous,makeup:lastMakeup,light:view.light,eyes:view.eyes,mouth:view.mouth,skin:view.skin,
                vertices:body && Array.from(body.geometry.attributes.position.array.slice(0,24)),
                exposure:renderer.toneMappingExposure, reflection:scene.environmentIntensity, detail, edited:!!applied},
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
              lashState: [liner.ink.w, liner.uniforms.lashWing.value,
                lashes?.mesh.visible ? lashes.mesh.material.opacity : 0],
              lids: [o.eyes_closed_l || 0, o.eyes_closed_r || 0],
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
            measuredFps = f;
            slow =
              f < 28 &&
              t - last < 1500 &&
              document.visibilityState === "visible"
                ? slow + 1
                : 0;
            if (slow >= 2 && !detail?.fixed) {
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
      if (props.fringeView) props.fringeView.current = null;
      loading.abort();
      lashes?.dispose();
      liner.dispose();
      ocular?.dispose();
      cancelAnimationFrame(frame);
      ro.disconnect();
      window.removeEventListener("gnm-preview-f", preview);
      spring?.dispose();
      zoneController?.dispose();
      if (zoneCamera.current === zoneController) zoneCamera.current = null;
      controls.dispose();
      clearHair();
      extension?.dispose();
      shirt?.geometry.dispose();
      shirt?.material.dispose();
      if (pigment) original?.dispose();
      clean(scene);
      lights.dispose();
      renderer.dispose();
    };
  }, [props.id, props.player, props.player ? props.view.rigRevision : undefined, props.player ? props.view.bust : undefined, retry]);
  return (
    <div
      className="surface"
      style={{
        background: `radial-gradient(ellipse at 48% 42%,${props.view.bg},#111318 97%)`,
      }}
    >
      {props.children}
      <canvas data-help="Faites glisser pour tourner la vue. Utilisez la molette ou pincez pour zoomer." ref={ref} />
      {showZoneCamera && (
        <nav
          className="stage-camera-zones"
          aria-label="Camera zones"
          data-camera-zones="true"
        >
          {CAMERA_ZONES.map((zone) => (
            <button
              key={zone}
              type="button"
              data-help={`Recadre la caméra sur la vue ${CAMERA_ZONE_LABELS[zone]} sans modifier le modèle.`}
              data-camera-zone={zone}
              onClick={() => zoneCamera.current?.focus(zone)}
            >
              {CAMERA_ZONE_LABELS[zone]}
            </button>
          ))}
        </nav>
      )}
      {props.rx && (
        <div ref={talkFrame} className="talk-frame" aria-hidden="true" />
      )}
      {!ready && (
        <div className="empty">
          {error ? (
            <div role="status">
              {error}
              <button type="button" data-help="Relance le chargement du modèle 3D." onClick={() => setRetry((n) => n + 1)}>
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