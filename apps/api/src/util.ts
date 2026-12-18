export const HOUR = 3600_000;
export const hoursAgo = (h: number) => new Date(Date.now() - h * HOUR);
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const money = (n: number) => `${Math.round(n).toLocaleString('fr-FR')} $`;
export function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout ${ms} ms`)), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}
export const parse = <T = any>(s: string | null | undefined, d: T): T => { try { return s ? JSON.parse(s) : d; } catch { return d; } };
