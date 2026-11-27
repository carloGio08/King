/** Presentation constants (not game rules). */
export const INK = '#2b2118';
export const INK_SOFT = 'rgba(43,33,24,0.55)';
export const PAPER = '#ecdcb5';
export const PAPER_DARK = '#d9c597';
export const RIVER = '#5c7d9e';
export const BIOME_TINT = ['#e9dcaa', '#c9d29c', '#dcc49a', '#eedfb4']; // plain, forest, hill, steppe
export const MAP_SCALE = 1; // offscreen map pixels per world unit (3600×2400 stays under the iOS canvas-area limit)
export function hexToRgba(hex: string, a: number): string {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
