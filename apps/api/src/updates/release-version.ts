export type ReleaseVersion = { major: number; minor: number; patch: number; pre: string[] };
export function parseVersion(value: string): ReleaseVersion | null {
  const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(value);
  if (!match) return null;
  const numbers = match.slice(1,4).map(Number);
  const pre = match[4]?.split('.') ?? [];
  if (numbers.some(n => !Number.isSafeInteger(n)) || pre.some(p => /^\d+$/.test(p) && p.length > 1 && p[0] === '0')) return null;
  return { major:numbers[0]!, minor:numbers[1]!, patch:numbers[2]!, pre };
}
export function compareVersions(a: string, b: string): number {
  const x=parseVersion(a), y=parseVersion(b);
  if (!x || !y) throw new Error('Invalid release version');
  for (const key of ['major','minor','patch'] as const) if(x[key]!==y[key]) return x[key]>y[key]?1:-1;
  if (!x.pre.length || !y.pre.length) return x.pre.length===y.pre.length?0:x.pre.length?-1:1;
  for(let i=0;i<Math.max(x.pre.length,y.pre.length);i++){
    const l=x.pre[i], r=y.pre[i];
    if(l===undefined || r===undefined) return l===r?0:l===undefined?-1:1;
    if(l===r)continue;
    const ln=/^\d+$/.test(l), rn=/^\d+$/.test(r);
    if(ln && rn) return BigInt(l)>BigInt(r)?1:-1;
    if(ln!==rn)return ln?-1:1;
    return l>r?1:-1;
  }
  return 0;
}
