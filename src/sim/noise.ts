import { hashSeed } from './rng';

/** Seeded 2D value noise with smooth interpolation, values in [0,1]. */
export class ValueNoise {
  constructor(private seed: number) {}
  private lattice(ix: number, iy: number): number {
    const h = hashSeed(this.seed, Math.imul(ix, 374761393) + Math.imul(iy, 668265263));
    return (h >>> 0) / 4294967296;
  }
  sample(x: number, y: number): number {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = this.lattice(ix, iy), b = this.lattice(ix + 1, iy);
    const c = this.lattice(ix, iy + 1), d = this.lattice(ix + 1, iy + 1);
    return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
  }
  fbm(x: number, y: number, octaves: number): number {
    let sum = 0, amp = 1, norm = 0, f = 1;
    for (let o = 0; o < octaves; o++) { sum += this.sample(x * f, y * f) * amp; norm += amp; amp *= 0.5; f *= 2; }
    return sum / norm;
  }
}
