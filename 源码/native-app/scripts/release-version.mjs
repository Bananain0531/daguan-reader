// Semantic-version comparison without dependencies; strict numeric identifiers.
export function compare(a,b) {
 const parse=v=>{const m=/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?$/.exec(v);if(!m || m.slice(1,4).some(n=>!Number.isSafeInteger(Number(n))))throw Error('Invalid version');const pre=m[4]?.split('.');if(pre?.some(n=>!n || /^\d+$/.test(n)&&n.length>1&&n[0]==='0'))throw Error('Invalid prerelease');return {core:m.slice(1,4).map(Number),pre};};
 const x=parse(a),y=parse(b);for(let i=0;i<3;i++)if(x.core[i]!==y.core[i])return Math.sign(x.core[i]-y.core[i]);
 if(!x.pre || !y.pre)return x.pre===y.pre?0:x.pre?-1:1;
 for(let i=0;i<Math.max(x.pre.length,y.pre.length);i++){const p=x.pre[i],q=y.pre[i];if(p===q)continue;if(p===undefined)return -1;if(q===undefined)return 1;const pn=/^\d+$/.test(p),qn=/^\d+$/.test(q);if(pn&&qn)return BigInt(p)<BigInt(q)?-1:1;if(pn!==qn)return pn?-1:1;return p<q?-1:1;}return 0;
}
