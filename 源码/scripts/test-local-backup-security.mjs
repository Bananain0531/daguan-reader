import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import {createHash} from 'node:crypto';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const expectedPolicyErrors = {
  1: '备份记录不合法。',
  2: '备份记录无效或重复。',
  3: '资料包包含无效的记录。',
};

// A positive twin must actually restore before its malicious-key variant is tried.
// Correct payload digests, v2 chunk IDs/references and v3 codecs prevent a broken
// archive or checksum from making a missing namespace check look successful.
async function buildFixture(version, secondKey) {
  const prefixKey = `notes:namespace-prefix-v${version}`;
  const values = [{text: 'first portable record', fixtureVersion: version}, {text: 'namespace policy target', fixtureVersion: version}];
  const zip = new JSZip(), records = [], chunks = [], payloads = [];
  for (const [index, value] of values.entries()) {
    const encoded = version === 3 ? {kind: 'object', entries: Object.entries(value)} : value;
    const bytes = Buffer.from(JSON.stringify(encoded), 'utf8');
    const sha256 = digest(bytes), key = index === 0 ? prefixKey : secondKey;
    payloads.push({size: bytes.length, sha256});
    if (version === 2) {
      const chunk = {id: String(index), sha256, size: bytes.length};
      chunks.push(chunk);
      records.push({key, chunks: [chunk], binary: false});
      zip.file(`payloads/${index}.bin`, bytes, {createFolders: false});
    } else {
      const name = `records/${index}.json`;
      records.push(version === 1 ? {key, file: name, sha256, binary: false} : {key, binary: false, entry: {name, size: bytes.length, sha256, type: 'application/json'}});
      zip.file(name, bytes, {createFolders: false});
    }
  }
  const manifest = {format: 'transight-local', version, createdAt: 1, records,
    ...(version === 2 ? {owner: 'synthetic-old-owner', setId: 'namespace-policy-v2', part: 1, total: 1, chunks} : {}),
    ...(version === 3 ? {attachments: []} : {}),
  };
  const manifestBytes = Buffer.from(JSON.stringify(manifest), 'utf8');
  zip.file('manifest.json', manifestBytes, {createFolders: false});
  if (version >= 2) zip.file('manifest.sha256', digest(manifestBytes), {createFolders: false});
  const bytes = await zip.generateAsync({type: 'uint8array', compression: 'STORE'});
  return {version, secondKey, prefixKey, manifest, payloads, values, bytes: Array.from(bytes)};
}

const fixtures = [];
for (const version of [1, 2, 3]) {
  const safeKey = `notes:namespace-control-v${version}`;
  const control = await buildFixture(version, safeKey), attacks = [];
  for (const key of ['wallet:balance', 'admin:role']) {
    const attack = await buildFixture(version, key);
    const normalized = structuredClone(attack.manifest);
    normalized.records[1].key = safeKey;
    assert.deepEqual(normalized, control.manifest, 'Only the second namespace may differ from the valid control');
    assert.deepEqual(attack.payloads, control.payloads, 'Attack payload sizes and hashes must remain valid');
    attacks.push({key, bytes: attack.bytes, expectedError: expectedPolicyErrors[version]});
  }
  fixtures.push({version, safeKey, prefixKey: control.prefixKey, values: control.values, control: control.bytes, attacks});
}

const origin = process.env.TRANSIGHT_TEST_ORIGIN || 'http://127.0.0.1:5175';
const browserModule = process.env.TRANSIGHT_BACKUP_BROWSER_MODULE || '/scripts/fixtures/backup-browser-modules.ts';
const output = path.resolve(process.env.TRANSIGHT_BACKUP_SECURITY_OUTPUT || 'tmp/local-backup-security');
fs.mkdirSync(output, {recursive: true});
const reportFile = path.join(output, 'report.json');
const scope = 'Synthetic browser workspace backup policy regression; valid v1/v2/v3 positive controls and forbidden-namespace twins; not native-device storage integration';
fs.writeFileSync(reportFile, JSON.stringify({status: 'RUNNING', scope}, null, 2) + '\n');
let browser;
try {
  const {chromium} = await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE || 'file:///C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
  browser = await chromium.launch({channel: 'msedge', headless: true});
  const page = await browser.newPage();
  await page.goto(origin + '/login');
  const result = await page.evaluate(async ({fixtures, browserModule}) => {
    const fixtureURL = new URL(browserModule, location.href);
    const {archive, db} = await import(fixtureURL.href);
    const {excludedFromBackup} = await import(new URL('../../lib/local-data/backup-inventory.ts', fixtureURL).href);
    const owner = 'backup-security-' + crypto.randomUUID();
    for (const key of ['research:session:paper', 'chinese:session:book']) await db.localSet(owner, key, {version: 1, revision: 'test', value: {text: 'portable draft'}});
    for (const key of ['wallet:balance', 'admin:role']) await db.localSet(owner, key, {value: 'PRIVATE'});
    const sourceSnapshot = JSON.stringify(await db.localList(owner, ''));
    let sessions = 0, controls = 0, rejected = 0;
    const policyRejections = [];

    // Preserve the original exporter/reader-session round trip for all versions.
    for (const version of [1, 2, 3]) {
      const target = owner + '-v' + version;
      let files;
      if (version === 1) files = [new File([await archive.exportLegacyLocalBackup(owner)], 'v1.zip')];
      else if (version === 2) {files = [];for await (const part of archive.exportLocalBackupParts(owner)) files.push(new File([part.blob], part.filename));}
      else {const chunks = [];await archive.writeLocalArchive(owner, new WritableStream({write(chunk) {chunks.push(chunk);}}));files = [new File(chunks, 'v3.zip')];}
      await archive.restoreLocalArchive(target, files);
      for (const key of ['research:session:paper', 'chinese:session:book']) {if ((await db.localGet(target, key))?.value?.text !== 'portable draft') throw Error('Lost reading draft v' + version);sessions++;}
      for (const key of ['wallet:balance', 'admin:role']) if (await db.localGet(target, key) !== undefined) throw Error('Sensitive export v' + version);
    }

    for (const fixture of fixtures) {
      if (excludedFromBackup(fixture.safeKey) || excludedFromBackup(fixture.prefixKey)) throw Error('Positive-control namespace must be portable');
      const controlTarget = owner + '-valid-v' + fixture.version;
      const restored = await archive.restoreLocalArchive(controlTarget, [new File([new Uint8Array(fixture.control)], `valid-v${fixture.version}.zip`)]);
      if (restored.imported !== 2) throw Error('Valid namespace control did not restore both records for v' + fixture.version);
      for (const [index, key] of [fixture.prefixKey, fixture.safeKey].entries()) if (JSON.stringify(await db.localGet(controlTarget, key)) !== JSON.stringify(fixture.values[index])) throw Error('Positive-control payload/codec mismatch v' + fixture.version);
      controls++;
      for (const attack of fixture.attacks) {
        if (!excludedFromBackup(attack.key)) throw Error('Sensitive namespace was not classified as forbidden: ' + attack.key);
        const target = owner + '-attack-' + rejected;
        const before = JSON.stringify(await db.localList(target, ''));
        if (before !== '[]') throw Error('Policy attack must start with a fresh target');
        let errorMessage;
        try {await archive.restoreLocalArchive(target, [new File([new Uint8Array(attack.bytes)], `forbidden-v${fixture.version}.zip`)]);}
        catch (error) {errorMessage = error instanceof Error ? error.message : String(error);}
        if (errorMessage !== attack.expectedError) throw Error(`Expected namespace-policy error for v${fixture.version} ${attack.key}; received ${errorMessage || 'success'}`);
        if (JSON.stringify(await db.localList(target, '')) !== before) throw Error('Rejected namespace archive changed its target');
        if (await db.localGet(target, fixture.prefixKey) !== undefined) throw Error('A portable record preceding the forbidden record was published');
        if (JSON.stringify(await db.localList(owner, '')) !== sourceSnapshot) throw Error('Rejected archive changed existing source data');
        policyRejections.push({version: fixture.version, key: attack.key, error: errorMessage});
        rejected++;
      }
    }
    return {sessions, controls, rejected, versions: 3, sourceUnchanged: true, rejectedTargetsUnchanged: true, policyRejections};
  }, {fixtures, browserModule});
  assert.equal(result.sessions, 6);
  assert.equal(result.controls, 3);
  assert.equal(result.rejected, 6);
  assert.equal(result.sourceUnchanged, true);
  assert.equal(result.rejectedTargetsUnchanged, true);
  fs.writeFileSync(reportFile, JSON.stringify({status: 'PASS', scope, result}, null, 2) + '\n');
  console.log('PASS valid backup namespace controls, exact policy rejection and session roundtrip', result);
} catch (error) {
  fs.writeFileSync(reportFile, JSON.stringify({status: 'FAIL', scope, error: error instanceof Error ? error.message : String(error)}, null, 2) + '\n');
  throw error;
} finally {await browser?.close();}
