export function fmt(n: number): string {
  return Math.round(n).toLocaleString('it-IT');
}
export function rate(n: number): string {
  const r = Math.round(n * 10) / 10;
  return `${r >= 0 ? '+' : ''}${r.toLocaleString('it-IT', { maximumFractionDigits: 1 })}/min`;
}
export function mmss(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}
export function costText(c: { gold?: number; food?: number; materials?: number }): string {
  const parts: string[] = [];
  if (c.gold) parts.push(`${fmt(c.gold)} oro`);
  if (c.food) parts.push(`${fmt(c.food)} cibo`);
  if (c.materials) parts.push(`${fmt(c.materials)} mat.`);
  return parts.join(', ') || 'gratis';
}
