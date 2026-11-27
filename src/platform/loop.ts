import { step } from '../sim/world';
import type { World } from '../sim/types';

/**
 * Fixed-step real-time loop. The simulation always advances with wall-clock time (no pause).
 * Time spent in the background is simulated on return, up to `maxCatchUpSeconds`, spread over frames.
 */
export class GameLoop {
  private lastTime = 0;
  private acc = 0;
  private backlog = 0;
  private running = false;
  alpha = 0;
  catchingUp = false;
  constructor(
    public world: World,
    private onFrame: (alpha: number, now: number) => void,
    private beforeStep: () => void,
  ) {}

  get tickSeconds() { return 1 / this.world.data.balance.time.tickHz; }

  start() {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    document.addEventListener('visibilitychange', this.onVisibility);
    requestAnimationFrame(this.frame);
  }
  stop() { this.running = false; document.removeEventListener('visibilitychange', this.onVisibility); }

  private hiddenAt = 0;
  private onVisibility = () => {
    if (document.hidden) { this.hiddenAt = Date.now(); return; }
    if (!this.hiddenAt) return;
    const away = (Date.now() - this.hiddenAt) / 1000;
    this.hiddenAt = 0;
    const max = this.world.data.balance.time.maxCatchUpSeconds;
    this.backlog += Math.floor(Math.min(away, max) * this.world.data.balance.time.tickHz * this.world.data.balance.time.debugSpeed);
    this.lastTime = performance.now();
    this.acc = 0;
  };

  private frame = (now: number) => {
    if (!this.running) return;
    let dt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    if (dt > 1) dt = 1; // long stalls are covered by the visibility backlog
    const speed = this.world.data.balance.time.debugSpeed;
    this.acc += dt * speed;
    const ts = this.tickSeconds;
    let guard = 0;
    while (this.acc >= ts && guard++ < 50) { this.beforeStep(); step(this.world); this.acc -= ts; }
    // background catch-up with a per-frame time budget
    if (this.backlog > 0) {
      this.catchingUp = true;
      const t0 = performance.now();
      while (this.backlog > 0 && performance.now() - t0 < 12) { this.beforeStep(); step(this.world); this.backlog--; }
      if (this.backlog <= 0) this.catchingUp = false;
    }
    this.alpha = Math.min(1, this.acc / ts);
    this.onFrame(this.alpha, now);
    requestAnimationFrame(this.frame);
  };
}
