import { Quaternion, Vector3 } from "three";

// Two damped responses shared by every ribbon. The input is head motion
// in local radians, never the camera or elapsed time alone.
export class HairMotion {
  readonly quick = new Vector3();
  readonly slow = new Vector3();
  private quickRate = new Vector3();
  private slowRate = new Vector3();
  private last = new Quaternion();
  private delta = new Quaternion();
  private spin = new Vector3();
  private time = -Infinity;

  step(ms: number, rotation: Quaternion, gain: number) {
    const dt = (ms - this.time) * 0.001;
    this.time = ms;
    const q = this.delta.copy(this.last).invert().multiply(rotation);
    this.last.copy(rotation);
    if (!(dt > 0 && dt <= 0.16 && gain > 0)) {
      this.quick.setScalar(0);
      this.slow.setScalar(0);
      this.quickRate.setScalar(0);
      this.slowRate.setScalar(0);
      return;
    }
    // Smallest local rotation, limited for abrupt pose changes.
    this.spin
      .set(q.x, q.y, q.z)
      .multiplyScalar((q.w < 0 ? -2 : 2) / dt)
      .clampLength(0, 2.4);
    const steps = Math.ceil(dt * 240);
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      this.follow(this.quick, this.quickRate, 30, 0.036 * gain, h);
      this.follow(this.slow, this.slowRate, 19, 0.071 * gain, h);
    }
  }
  private follow(
    lag: Vector3,
    rate: Vector3,
    frequency: number,
    response: number,
    dt: number,
  ) {
    const stiffness = dt * frequency * frequency;
    rate
      .multiplyScalar(1 - 1.42 * frequency * dt)
      .addScaledVector(lag, -stiffness)
      .addScaledVector(this.spin, -response * stiffness)
      .clampLength(0, 1.35);
    lag.addScaledVector(rate, dt).clampLength(0, 0.085);
  }
}
