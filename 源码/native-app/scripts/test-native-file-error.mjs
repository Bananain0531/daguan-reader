import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import ts from 'typescript';

// Exercise the actual formatter without a browser, native picker, or IPC mock.
const source = await fs.readFile(new URL('../src/native-file-error.ts', import.meta.url), 'utf8');
const {outputText} = ts.transpileModule(source, {compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022}});
const {nativeFileError} = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'));

const missing = nativeFileError({code: 'not_found', message: 'missing', operation: 'marker_open', osCode: 2});
assert.equal(missing.name, 'NotFoundError');
assert.equal(missing.message, 'missing（诊断 F08-2）');
assert.equal(nativeFileError({code: 'linked_path'}).name, 'NotAllowedError');
assert.equal(nativeFileError({code: 'library_identity_changed'}).name, 'NotAllowedError');
assert.equal(nativeFileError({code: 'unknown_handle'}).name, 'NotAllowedError');
assert.equal(nativeFileError({code: 'file_io', message: 'retry', operation: 'directory_open', osCode: 5}).message, 'retry（诊断 F02-5）');
assert.equal(nativeFileError({code: 'file_io', message: 'retry', operation: 'service_state'}).message, 'retry（诊断 F24）');
for (const operation of ['C:\\private\\book.txt', '__proto__', 'constructor', 'directory_open/path', null, {}]) {
  assert.equal(nativeFileError({message: 'retry', operation, osCode: 5}).message, 'retry');
}
for (const osCode of ['C:\\private', '5', NaN, Infinity, -1, 1.5, 0x80000000, {}]) {
  assert.equal(nativeFileError({message: 'retry', operation: 'directory_open', osCode}).message, 'retry（诊断 F02）');
}
const original = new Error('original');assert.equal(nativeFileError(original), original);
assert.ok(nativeFileError(null) instanceof Error);assert.ok(nativeFileError(undefined) instanceof Error);
console.log('PASS: native file error diagnostics preserve DOM exception control flow and accept only fixed stages and bounded integer OS codes.');
