import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';
import ts from 'typescript';
const dir=path.resolve('.sites-runtime/word-review-tests');fs.mkdirSync(dir,{recursive:true});
for(const name of ['word-review','favorite-types','analysis-types','word-review-store','ai-provider-presets']){
  const code=ts.transpileModule(fs.readFileSync(`lib/${name}.ts`,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText
    .replace(/from '(\.\/[^']+)'/g,(_,id)=>`from '${id}.mjs'`).replace(/from 'cloudflare:workers'/g,"from './fixture.mjs'")
    .replace(/from '\.\/library-store\.mjs'/g,"from './fixture.mjs'").replace(/from '\.\/favorite-store\.mjs'/g,"from './fixture.mjs'");
  fs.writeFileSync(path.join(dir,`${name}.mjs`),code);
}
fs.writeFileSync(path.join(dir,'fixture.mjs'),`export const env=globalThis.reviewFixture.env;
export class LibraryError extends Error {constructor(message,status=400){super(message);this.status=status;}}
export async function getFavorite(owner,id){const f=await listFavorites(owner);const item=f.find(f=>f.id===id);if(!item)throw new LibraryError('不属于当前账号',404);return item;}
export async function listFavorites(owner){return globalThis.reviewFixture.favorites(owner);}`);
const database=new DatabaseSync(':memory:');database.exec('PRAGMA foreign_keys = ON; CREATE TABLE reading_favorites (owner_id TEXT NOT NULL,id TEXT NOT NULL,kind TEXT NOT NULL,meaning TEXT NOT NULL,PRIMARY KEY(owner_id,id));');
database.exec(fs.readFileSync('drizzle/0010_word_reviews.sql','utf8'));
const fixture=[];
function favorite(owner,id,kind='word',meaning='中文释义',bookId='book-one'){
  database.prepare('INSERT INTO reading_favorites VALUES (?,?,?,?)').run(owner,id,kind,meaning);
  const item={id,bookId,kind,bookTitle:'A Book',chapterTitle:'第一章',text:kind==='word'?'hesitated':'She hesitated.',meaning,context:'She hesitated at the door.',anchor:null,createdAt:1,available:true};fixture.push({owner,item});return item;
}
favorite('alice','word-a');favorite('alice','sentence-a','sentence');favorite('alice','blank-a','word','');favorite('alice','word-b','word','另一个释义','book-two');favorite('bob','word-a');
const db={
  prepare(sql){
    const stmt=database.prepare(sql);
    return {bind(...values){return {
      async first(){return stmt.get(...values)||null;},
      async all(){return {results:stmt.all(...values)};},
      async run(){return {meta:{changes:Number(stmt.run(...values).changes)}};},
    };}};
  },
};
globalThis.reviewFixture={env:{DB:db},favorites:owner=>fixture.filter(x=>x.owner===owner&&database.prepare('SELECT 1 FROM reading_favorites WHERE owner_id=? AND id=?').get(owner,x.item.id)).map(x=>x.item)};
const load=name=>import(pathToFileURL(path.join(dir,`${name}.mjs`)));
const {initialWordReview,scheduleWordReview,reviewInputSchema}=await load('word-review');
const {listWordReviews,saveWordReview}=await load('word-review-store');
const now=1_800_000_000_000, day=86_400_000;
let state=initialWordReview();for(const days of [1,3,7,15,30,60,120,120]){state=scheduleWordReview(state,'good',now);assert.equal(state.dueAt,now+days*day);assert.equal(state.intervalDays,days);}
const forgotten=scheduleWordReview(state,'again',now);assert.equal(forgotten.stage,0);assert.equal(forgotten.dueAt,now+600_000);assert.equal(forgotten.lapses,1);assert.equal(scheduleWordReview(forgotten,'good',now).intervalDays,1);
assert.equal(scheduleWordReview(initialWordReview(),'hard',now).intervalDays,1);assert.equal(scheduleWordReview(state,'hard',now).intervalDays,60);
assert.equal(reviewInputSchema.safeParse({favoriteId:'word-a',rating:'bad',eventId:crypto.randomUUID(),expectedVersion:0}).success,false);
const before=await listWordReviews('alice');assert.deepEqual(before.map(x=>x.favorite.id),['word-a','word-b']);assert.equal((await listWordReviews('alice','book-two')).length,1);assert.equal((await listWordReviews('bob')).length,1);
const input={favoriteId:'word-a',rating:'good',expectedVersion:0,eventId:crypto.randomUUID()};const saved=await saveWordReview('alice',input);assert.equal(saved.version,1);assert.equal(saved.stage,1);
assert.deepEqual(await saveWordReview('alice',input),saved,'Retry must not advance twice');
await assert.rejects(()=>saveWordReview('alice',{...input,rating:'again'}),/不同评价/);
await assert.rejects(()=>saveWordReview('alice',{...input,eventId:crypto.randomUUID()}),error=>error.status===409);
assert.equal((await listWordReviews('bob'))[0].review.version,0,'Owner isolation');
await assert.rejects(()=>saveWordReview('bob',{...input,favoriteId:'word-b'}),error=>error.status===404);
await assert.rejects(()=>saveWordReview('alice',{...input,favoriteId:'sentence-a'}),/仅支持/);
await assert.rejects(()=>saveWordReview('alice',{...input,favoriteId:'blank-a'}),/补充/);
fixture.find(x=>x.owner==='alice'&&x.item.id==='word-a').item.available=false;assert.equal((await listWordReviews('alice'))[0].review.version,1,'Removed original book retains review');
const second=await saveWordReview('alice',{...input,rating:'again',expectedVersion:1,eventId:crypto.randomUUID()});assert.equal(second.version,2);assert.equal(second.stage,0);
database.prepare('DELETE FROM reading_favorites WHERE owner_id=? AND id=?').run('alice','word-a');assert.equal(database.prepare('SELECT COUNT(*) n FROM reading_word_reviews WHERE owner_id=?').get('alice').n,0,'Removing favorite cascades review');
await assert.rejects(()=>saveWordReview('alice',{...input,expectedVersion:2,eventId:crypto.randomUUID()}),error=>error.status===404);
database.close();console.log('Word review: schedule, owner isolation, meanings, filtering, retries, concurrent versions, removed books and favorite deletion passed.');
