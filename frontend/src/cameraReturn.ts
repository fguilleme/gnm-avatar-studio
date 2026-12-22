import { MathUtils, Spherical, Vector3 } from "three";
import type { OrbitControls } from "three/addons/controls/OrbitControls.js";

// A lightly underdamped spring released from rest. Sample elapsed time, not
// frame count. Stop at the second crossing, after one ~2% overshoot.
function remaining(seconds: number) {
  if (seconds >= 1.4) return 0;
  return (
    Math.exp(-5 * seconds) *
    (Math.cos(4 * seconds) + 1.25 * Math.sin(4 * seconds))
  );
}

export function cameraReturn(controls: OrbitControls) {
  const home = new Spherical();
  const offset = new Spherical();
  const startTarget = new Vector3();
  const homeTarget = new Vector3();
  const position = controls.object.position;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  let release: number | undefined;
  let delta = 0;

  function interrupt() {
    release = undefined;
  }
  function captureHome() {
    interrupt();
    homeTarget.copy(controls.target);
    home.set(
      controls.getDistance(),
      controls.getPolarAngle(),
      controls.getAzimuthalAngle(),
    );
  }
  function springBack() {
    startTarget.copy(controls.target);
    offset.set(
      controls.getDistance(),
      controls.getPolarAngle(),
      controls.getAzimuthalAngle(),
    );
    // Take the short arc across the -π / π seam, even after several turns.
    const angle = offset.theta - home.theta;
    delta = Math.atan2(Math.sin(angle), Math.cos(angle));
    if (
      Math.abs(delta) < 1e-8 &&
      Math.abs(offset.phi - home.phi) < 1e-8 &&
      Math.abs(offset.radius - home.radius) < 1e-8 &&
      startTarget.distanceToSquared(homeTarget) < 1e-16
    )
      return;
    // Leave room for successive wheel ticks without tugging against the user.
    release = performance.now() + 100;
  }
  function step(now: number) {
    if (release === undefined || now < release) return;
    const seconds = (now - release) / 1000;
    const weight = reduced.matches
      ? 1 - MathUtils.smoothstep(seconds, 0, 0.2)
      : remaining(seconds);
    controls.target.lerpVectors(homeTarget, startTarget, weight);
    // Interpolate around the orbit center, never through the head. Leave the
    // responsive camera zoom and caption-safe view offset alone.
    position
      .setFromSphericalCoords(
        MathUtils.lerp(home.radius, offset.radius, weight),
        MathUtils.lerp(home.phi, offset.phi, weight),
        home.theta + delta * weight,
      )
      .add(controls.target);
    if (weight === 0) interrupt();
  }
  controls.addEventListener("start", interrupt);
  controls.addEventListener("end", springBack);
  return {
    captureHome,
    step,
    dispose() {
      controls.removeEventListener("start", interrupt);
      controls.removeEventListener("end", springBack);
    },
  };
}
