import fs from 'node:fs';
import assert from 'node:assert/strict';
const {default:ts}=await import('typescript').catch(()=>import('../../native-app/node_modules/typescript/lib/typescript.js'));
const source=fs.readFileSync('components/wallet-screen.tsx','utf8');
const start=source.indexOf('function amountMicros('),end=source.indexOf('function requiredReason',start);
const code=ts.transpileModule(source.slice(start,end),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
const {amountMicros,quoteMatches}=new Function(code+';return {amountMicros,quoteMatches}')();
assert.equal(amountMicros('100.00'),100000000);assert.equal(amountMicros('0.01'),10000);assert.equal(amountMicros('1000000'),1e12);
assert.equal(amountMicros('0.000101',6),101);
for(const invalid of ['0','-1','0.001','1000000.01','1e2','NaN','Infinity'])assert.throws(()=>amountMicros(invalid));
assert.equal(quoteMatches({amount:100000000},'100'),true);assert.equal(quoteMatches({amount:100000000},'101'),false);
for(const file of ['components/wallet-screen.tsx','components/billing-reconciliation.tsx','lib/billing/routes.ts']){const result=ts.transpileModule(fs.readFileSync(file,'utf8'),{fileName:file,reportDiagnostics:true,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}});assert.equal(result.diagnostics.length,0);}
console.log('PASS: exact decimal parsing, cent boundaries, legacy micro amount, stale quote guard, wallet/API syntax. Source component validation; not a browser test or production activation.');
