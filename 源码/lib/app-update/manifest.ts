export const CURRENT_VERSION = '0.1.0';
export const DATA_VERSION = 1;
export const CHANNEL = 'stable';
export function compareVersions(a: string, b: string) {
  const parse = (v: string) => { const m = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?$/.exec(v); if (!m) throw new Error('Invalid semantic version'); return m; };
  const x=parse(a), y=parse(b);
  for(let i=1;i<=3;i++){ const d=Number(x[i])-Number(y[i]); if(d)return Math.sign(d); }
  if(x[4]===y[4])return 0; if(!x[4])return 1;if(!y[4])return -1;
  const p=x[4].split('.'),q=y[4].split('.');for(let i=0;i<Math.max(p.length,q.length);i++){if(p[i]===q[i])continue;if(p[i]===undefined)return -1;if(q[i]===undefined)return 1;const n=/^\d+$/;if(n.test(p[i])&&n.test(q[i]))return Math.sign(Number(p[i])-Number(q[i]));if(n.test(p[i]))return -1;if(n.test(q[i]))return 1;return p[i]<q[i]?-1:1;}return 0;
}
export function validateManifest(value: unknown) {
  const v=value as Record<string,unknown>;
  if(!v || typeof v.version!=='string'||typeof v.channel!=='string'||typeof v.notes!=='string'||v.notes.length>20000||!Number.isInteger(v.minDataVersion)||!Number.isInteger(v.maxDataVersion))throw new Error('Invalid update manifest');
  compareVersions(v.version,CURRENT_VERSION);
  return {buildId:typeof v.buildId==='string'?v.buildId:undefined,version:v.version,channel:v.channel,notes:v.notes,minDataVersion:Number(v.minDataVersion),maxDataVersion:Number(v.maxDataVersion),compatible:Number(v.minDataVersion)<=DATA_VERSION&&Number(v.maxDataVersion)>=DATA_VERSION,available:v.channel===CHANNEL&&compareVersions(v.version,CURRENT_VERSION)>0};
}
