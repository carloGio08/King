import { extractContours } from '../sim/contours';
import type { World } from '../sim/types';

export interface NationBorder { nation: number; color: string; path: Path2D; cx: number; cy: number; cells: number }

/** Border paths per nation, rebuilt only when the influence version changes. */
export class BorderCache {
  private version = -1;
  borders: NationBorder[] = [];
  ownerCanvas: HTMLCanvasElement | null = null;
  update(world: World): boolean {
    if (world.state.influenceVersion === this.version) return false;
    this.version = world.state.influenceVersion;
    const { owner } = world.cache;
    const { gw, gh, cellSize } = world.map;
    const nations = new Set<number>();
    for (let i = 0; i < owner.length; i++) if (owner[i] >= 0) nations.add(owner[i]);
    const sum = new Map<number, [number, number, number]>();
    for (let i = 0; i < owner.length; i++) {
      const o = owner[i]; if (o < 0) continue;
      const e = sum.get(o) ?? [0, 0, 0]; e[0] += i % gw; e[1] += Math.floor(i / gw); e[2]++; sum.set(o, e);
    }
    this.borders = [...nations].sort((a, b) => a - b).map((n) => {
      const [sx, sy, c] = sum.get(n)!;
      const loops = extractContours(owner, gw, gh, cellSize, n, 3);
      const path = new Path2D();
      for (const loop of loops) {
        path.moveTo(loop[0].x, loop[0].y);
        for (let i = 1; i < loop.length; i++) path.lineTo(loop[i].x, loop[i].y);
        path.closePath();
      }
      return { nation: n, color: world.state.nations[n].color, path, cx: (sx / c + 0.5) * cellSize, cy: (sy / c + 0.5) * cellSize, cells: c };
    });
    // tiny ownership raster for the minimap
    const cv = this.ownerCanvas ?? document.createElement('canvas');
    cv.width = gw; cv.height = gh;
    const ctx = cv.getContext('2d')!;
    const img = ctx.createImageData(gw, gh);
    const rgb = world.state.nations.map((n) => { const v = parseInt(n.color.slice(1), 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255]; });
    for (let i = 0; i < owner.length; i++) {
      if (owner[i] < 0) continue;
      const c = rgb[owner[i]];
      img.data[i * 4] = c[0]; img.data[i * 4 + 1] = c[1]; img.data[i * 4 + 2] = c[2]; img.data[i * 4 + 3] = 120;
    }
    ctx.putImageData(img, 0, 0);
    this.ownerCanvas = cv;
    return true;
  }
}
