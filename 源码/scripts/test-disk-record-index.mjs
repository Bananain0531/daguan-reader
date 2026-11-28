import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {build} from 'esbuild';

const source = process.argv[2] || 'lib/local-data/disk-records.ts';
const {outputFiles} = await build({entryPoints:[source], bundle:true, format:'esm', write:false});
const {DiskRecords} = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'));
const directory = name => ({
  kind:'directory', name, children:new Map(),
  async *values() {yield* this.children.values();},
  async getFileHandle(key) {
    if (this.children.has(key)) return this.children.get(key);
    throw new DOMException('Missing file', 'NotFoundError');
  },
});
const records = directory('records');
const payloads = directory('files');
const counters = {indexReads:0, active:0, peak:0, values:[]};
function addFile(parent, name, data, beforeRead) {
  parent.children.set(name, {kind:'file', name, async getFile() {
    await beforeRead?.();
    return new Blob([JSON.stringify(data)]);
  }});
}
function createRecord(key) {
  const id = createHash('sha256').update(key).digest('hex');
  const dir = directory(id);
  records.children.set(id, dir);
  addFile(dir, 'key.json', key, async () => {
    counters.indexReads++;
    counters.peak = Math.max(++counters.active, counters.peak);
    await new Promise(resolve => setTimeout(resolve, 4));
    counters.active--;
  });
  const id1 = randomUUID();
  addFile(dir, 'r-' + id1 + '.json', {id:id1, parents:[], at:1, deleted:false});
  addFile(dir, 'v-' + id1 + '.json', {type:'scalar', value:key}, () => counters.values.push(key));
  return {dir, id1};
}
for (let i = 0; i < 90; i++) createRecord(['english:', 'chinese:', 'research:'][i%3] + String(i).padStart(2, '0'));
const disk = new DiskRecords('synthetic', records, payloads);
const start = performance.now();
const lists = await Promise.all(['english:', 'chinese:', 'research:'].map(prefix => disk.list(prefix, undefined, 2)));
const elapsed = Math.round(performance.now() - start);
console.log(JSON.stringify({buckets:90, simultaneousShelfQueries:3, simulatedReadMs:4, coldMs:elapsed, indexReads:counters.indexReads, peak:counters.peak}));
assert.deepEqual(lists.map(rows => rows.map(row => row.key)), [
  ['english:00','english:03'], ['chinese:01','chinese:04'], ['research:02','research:05'],
]);
assert.equal(counters.values.length, 6);
if (!process.argv[2]) {
  assert.equal(counters.indexReads, 90);
  assert.ok(counters.peak > 1 && counters.peak <= 6);
  const fresh = new DiskRecords('reordered', records, payloads);
  let backward = false;
  records.values = async function* () {
    const rows = [...this.children.values()];
    backward = !backward;
    yield* backward ? rows.reverse() : rows;
  };
  counters.indexReads = counters.peak = 0;
  await Promise.all(['english:', 'chinese:', 'research:'].map(prefix => fresh.list(prefix, undefined, 1)));
  assert.equal(counters.indexReads, 90);
  assert.ok(counters.peak > 1 && counters.peak <= 6, 'Bound all concurrent native key reads even with different directory order.');
}
const {dir, id1} = createRecord('chinese:10a');
assert.deepEqual((await disk.list('chinese:', 'chinese:10', 2)).map(row => row.key), ['chinese:10a','chinese:13']);
const deletion = randomUUID();
addFile(dir, 'r-' + deletion + '.json', {id:deletion, parents:[id1], at:2, deleted:true});
assert.ok(!(await disk.list('chinese:')).some(row => row.key === 'chinese:10a'));
const bad = createRecord('broken:');
addFile(bad.dir, 'key.json', 'wrong bucket');
await assert.rejects(disk.list('chinese:'), /索引损坏/);
addFile(bad.dir, 'key.json', 'broken:');
assert.equal((await disk.list('broken:')).length, 1, 'A corrected index must be retried.');
console.log('PASS cold metadata scans, limited payload reads, pagination, external records, deletion and index recovery.');
