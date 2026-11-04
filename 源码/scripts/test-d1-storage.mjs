import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';
import ts from 'typescript';

const output = path.resolve('.sites-runtime/d1-storage-tests');
fs.mkdirSync(output, {recursive:true});
for (const name of ['deepseek-client','ai-usage','book-index-store','plot-conversation','text-storage','book-preparation','book-preparation-types','book-images','library-store','library-types','book-content','sample-book','content-index','context-store','analysis-types','analysis-material','analysis-store','favorite-store','favorite-types','favorite-context','word-lexeme','ai-endpoint','ai-provider-presets']) {
  const compiled = ts.transpileModule(fs.readFileSync(`lib/${name}.ts`, 'utf8'), {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText
    .replace(/from '(\.\/[^']+)'/g, (_, id) => `from '${id}.mjs'`)
    .replace(/from 'cloudflare:workers'/g, "from './fixture.mjs'");
  fs.writeFileSync(path.join(output, `${name}.mjs`), compiled);
}
fs.writeFileSync(path.join(output, 'fixture.mjs'), 'export const env={READER_STORAGE:"d1"};');
const load = name => import(pathToFileURL(path.join(output, `${name}.mjs`)));
const {env} = await load('fixture'), sqlite = new DatabaseSync(':memory:');
for (const file of fs.readdirSync('drizzle').filter(name => name.endsWith('.sql')).sort()) sqlite.exec(fs.readFileSync(path.join('drizzle',file),'utf8'));
function execute(prepared) {
  return {results:[],meta:{changes:Number(prepared.statement.run(...prepared.values).changes)}};
}
env.DB = {
  prepare(sql) {
    const statement = sqlite.prepare(sql); let values = [];
    return {statement, get values(){return values;}, bind(...input){values=input;return this;},
      async first(){return statement.get(...values) || null;}, async all(){return {results:statement.all(...values)};},
      async run(){return execute(this);}};
  },
  async batch(statements) {
    sqlite.exec('BEGIN');
    try {const result=statements.map(execute);sqlite.exec('COMMIT');return result;}
    catch(error){sqlite.exec('ROLLBACK');throw error;}
  },
};
const {readerTextStorage,textTransferManifest,textTransferPart} = await load('text-storage'), a=readerTextStorage('A'), b=readerTextStorage('B');
assert.throws(()=>readerTextStorage(''), error=>error.status===401);
const payload={text:'a'.repeat(499_990)+'😀'+'汉'.repeat(600_000)};
assert.ok(Buffer.byteLength(JSON.stringify(payload))>2_000_000);
await a.put('same-key',JSON.stringify(payload));await b.put('same-key',JSON.stringify({text:'B private'}));
assert.deepEqual(await (await a.get('same-key')).json(),payload);
assert.deepEqual(await (await b.get('same-key')).json(),{text:'B private'});
const transfer=await textTransferManifest('A','same-key'),pieces=[];for(const part of transfer.parts)for(let segment=0;segment<part.segments;segment++)pieces.push((await textTransferPart('A','same-key',transfer.version,part.index,segment)).content);
assert.deepEqual(JSON.parse(pieces.join('')),payload,'Unicode D1 substr segments reconstruct the authoritative stored JSON');
await assert.rejects(()=>textTransferPart('B','same-key',transfer.version,0,0),e=>e.status===409);
await assert.rejects(()=>textTransferPart('A','same-key',transfer.version,0,5),e=>e.status===400);
await assert.rejects(()=>textTransferPart('A','same-key',crypto.randomUUID(),0,0),e=>e.status===409);
assert.ok(sqlite.prepare('SELECT MAX(length(CAST(content AS BLOB))) AS n FROM reading_text_parts').get().n<2_000_000);
const version=sqlite.prepare('SELECT version FROM reading_text_objects WHERE owner_id=? AND object_key=?').get('A','same-key').version;
sqlite.exec("CREATE TRIGGER fail_part BEFORE INSERT ON reading_text_parts WHEN NEW.owner_id='A' AND NEW.part_index=1 BEGIN SELECT RAISE(ABORT,'injected write failure'); END;");
await assert.rejects(()=>a.put('same-key',JSON.stringify({text:'x'.repeat(700_000)})),/injected write failure/);
assert.equal(sqlite.prepare('SELECT version FROM reading_text_objects WHERE owner_id=? AND object_key=?').get('A','same-key').version,version);
assert.deepEqual(await (await a.get('same-key')).json(),payload);sqlite.exec('DROP TRIGGER fail_part');
await Promise.all([a.put('same-key',JSON.stringify({text:'first'})),a.put('same-key',JSON.stringify({text:'second'}))]);
assert.deepEqual(await (await a.get('same-key')).json(),{text:'second'});
await a.delete('same-key');assert.equal(await a.get('same-key'),null);assert.ok(await b.get('same-key'));await b.delete('same-key');

Object.assign(env,{READER_SITE_TEXT_BYTES:'10',READER_USER_TEXT_BYTES:'10'});
const reservations=await Promise.allSettled(Array.from({length:8},(_,i)=>readerTextStorage('quota-'+i).put('small','"x"')));
assert.equal(reservations.filter(value=>value.status==='fulfilled').length,3);
assert.equal(sqlite.prepare('SELECT SUM(byte_length) AS n FROM reading_text_objects').get().n,9);
sqlite.exec('DELETE FROM reading_text_parts; DELETE FROM reading_text_objects;');
Object.assign(env,{READER_SITE_TEXT_BYTES:'100',READER_USER_TEXT_BYTES:'5'});
await a.put('limited','"x"');await assert.rejects(()=>a.put('limited','"oversized"'),error=>error.status===413);
assert.equal(await (await a.get('limited')).json(),'x');
await a.put('limited','""');assert.equal(sqlite.prepare('SELECT byte_length FROM reading_text_objects WHERE owner_id=?').get('A').byte_length,2);
await a.put('second','"x"');await assert.rejects(()=>a.put('third','""'),error=>error.status===413);
await a.delete(['limited','second']);delete env.READER_SITE_TEXT_BYTES;delete env.READER_USER_TEXT_BYTES;
const prefix='reader-context/'+encodeURIComponent('transight:'+'a'.repeat(36))+'/'+'b'.repeat(36)+'/';
assert.ok(prefix.length>50);await a.put(prefix+'one','{}');await a.put(prefix+'two','{}');await b.put(prefix+'one','{}');
await a.deletePrefix(prefix);assert.equal(await a.get(prefix+'one'),null);assert.ok(await b.get(prefix+'one'));await b.deletePrefix(prefix);

const library=await load('library-store'),context=await load('context-store'),favorites=await load('favorite-store');
const input={title:'A book',author:'QA',format:'EPUB',chapters:[{title:'One',paragraphs:['Mara kept the letter. She left.']}]};
const importId=crypto.randomUUID(),first=await library.addBook('A',input,importId),other=await library.addBook('B',{...input,title:'B book'});
await library.addBook('B',{...input,title:'B isolated import'},importId);
assert.equal((await library.getBook('B',importId)).book.title,'B isolated import');
await library.removeBook('B',importId);
assert.equal((await library.addBook('A',input,importId)).book.id,first.book.id);
assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM library_books WHERE owner_id=? AND id=?').get('A',importId).n,1);
assert.equal((await library.getLibraryEntry('A',importId)).entry.title,input.title);
await assert.rejects(()=>library.getLibraryEntry('C',importId),error=>error.status===404);
await assert.rejects(()=>library.addBook('A',{...input,title:'Different book'},importId),error=>error.status===409);
await assert.rejects(()=>library.addBook('A',input,'invalid-id'),error=>error.status===400);
const concurrentId=crypto.randomUUID();await Promise.all([library.addBook('A',input,concurrentId),library.addBook('A',input,concurrentId)]);
assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM library_books WHERE owner_id=? AND id=?').get('A',concurrentId).n,1);
assert.equal((await library.getBook('A',concurrentId)).book.chapters[0].paragraphs[0],input.chapters[0].paragraphs[0]);
await library.removeBook('A',concurrentId);
assert.equal((await library.getBook('A',first.book.id)).book.title,'A book');
await assert.rejects(()=>library.getBook('B',first.book.id),/不在你的书架/);
assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM reading_text_objects WHERE owner_id=?').get('A').n,1);
const index=await context.getContentIndex('A',first.book);assert.match(JSON.stringify(index),/Mara kept/);
assert.deepEqual(await context.getContentIndex('A',first.book),index);
await context.saveVectors('A',first.book.id,'test',{version:1,fingerprint:index.fingerprint,vectors:{one:[1,0]}});
assert.deepEqual((await context.getVectors('A',first.book.id,'test',index.fingerprint)).vectors.one,[1,0]);
const favorite=await favorites.saveFavorite('A',{bookId:first.book.id,kind:'word',word:'letter',meaning:'信件',anchor:{start:{chapter:0,paragraph:0,offset:14},end:{chapter:0,paragraph:0,offset:20}}});
assert.equal(favorite.context,'Mara kept the letter.');
sqlite.prepare('INSERT INTO chinese_reading_books(owner_id,book_id,content_revision,state_json,version,updated_at) VALUES(?,?,?,?,?,?)').run('A',first.book.id,'fixture','{}',1,1);
await library.removeBook('A',first.book.id);
assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM chinese_reading_books WHERE owner_id=? AND book_id=?').get('A',first.book.id).n,0,'D1 source deletion clears Chinese anchors');
assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM reading_text_objects WHERE owner_id=?').get('A').n,0);
assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM reading_text_parts WHERE owner_id=?').get('A').n,0);
assert.equal((await favorites.getFavorite('A',favorite.id)).meaning,'信件');assert.equal((await favorites.getFavorite('A',favorite.id)).available,false);
assert.equal((await library.getBook('B',other.book.id)).book.title,'B book');
await assert.rejects(()=>context.saveContentIndex('A',first.book),/已经移除/);
await library.addBook('A',input,first.book.id);
assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM chinese_reading_books WHERE owner_id=? AND book_id=?').get('A',first.book.id).n,0,'Reusing a deleted source id cannot resurrect old Chinese notes');
await library.removeBook('A',first.book.id);

const imports=await Promise.allSettled(Array.from({length:21},()=>library.addBook('C',input)));
assert.equal(imports.filter(value=>value.status==='fulfilled').length,20);
assert.equal(imports.filter(value=>value.status==='rejected'&&value.reason.status===413).length,1);
assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM reading_text_objects WHERE owner_id=?').get('C').n,20);

const illustrationAsset={id:'image-1',data:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jhuQAAAAASUVORK5CYII=',width:1,height:1};
const illustratedInput={title:'Illustrated storage test',author:'Example',format:'EPUB',assets:[illustrationAsset],chapters:[{title:'Chapter 1',paragraphs:['A reader opens the book.','The illustration stays beside the text.'],illustrations:[{imageId:'image-1',beforeParagraph:1,alt:'Local image'}]},{title:'Illustration',paragraphs:[],illustrations:[{imageId:'image-1',beforeParagraph:0}]}]};
const imageSaved=await library.addBook('image-owner',illustratedInput),imageReloaded=(await library.getBook('image-owner',imageSaved.book.id)).book;
assert.deepEqual(imageReloaded.assets,illustratedInput.assets);assert.deepEqual(imageReloaded.chapters.map(c=>c.illustrations),illustratedInput.chapters.map(c=>c.illustrations));
assert.equal(imageReloaded.chapters[1].kind,'content');assert.deepEqual(imageReloaded.chapters[1].paragraphs,[]);
await assert.rejects(()=>library.getBook('other-image-owner',imageSaved.book.id),error=>error.status===404);
const imageManifest=await library.getLibraryTransfer('image-owner',imageSaved.book.id),imagePieces=[];
for(const part of imageManifest.transfer.parts)for(let segment=0;segment<part.segments;segment++)imagePieces.push((await library.getLibraryTransferPart('image-owner',imageSaved.book.id,imageManifest.transfer.version,part.index,segment)).content);
assert.deepEqual(JSON.parse(imagePieces.join('')).assets,illustratedInput.assets);
const imageIndex=await context.getContentIndex('image-owner',imageReloaded);assert.match(JSON.stringify(imageIndex),/A reader opens/);assert.doesNotMatch(JSON.stringify(imageIndex),/data:image|base64|Local image/,'Image bytes do not enter AI text retrieval.');
assert.throws(()=>library.validateBook({...illustratedInput,assets:[{...illustrationAsset,data:'https://example.invalid/tracker.png'}]}),/插图/);
assert.throws(()=>library.validateBook({...illustratedInput,chapters:[{title:'Bad anchor',paragraphs:[],illustrations:[{imageId:'image-1',beforeParagraph:1}]}]}),/插图/);
await library.removeBook('image-owner',imageSaved.book.id);
assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM reading_text_objects WHERE owner_id=?').get('image-owner').n,0);
assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM reading_text_parts WHERE owner_id=?').get('image-owner').n,0);
console.log('PASS: real D1 image persistence, transfer, account isolation, image-only leaves, text-only indexing and complete deletion.');

sqlite.close();
console.log('PASS: D1-only import/read/delete, >2 MB Unicode chunking, atomic rollback/overwrite, account isolation, concurrent storage and book quotas, literal long-prefix deletion, deferred text/vector indexes and retained favorite snapshots.');
