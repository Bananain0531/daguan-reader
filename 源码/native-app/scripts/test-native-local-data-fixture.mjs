// Test-only bundle of the shared reader modules. This is injected by CDP into a
// fresh test profile; it is never exposed by, or packaged with, the App runtime.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {build,mergeConfig} from 'vite';

const appRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const reader=process.env.TRANSIGHT_READER_SOURCE_ROOT || path.resolve(appRoot,'../reader-source');
const folder=path.join(appRoot,'test-results/native-local-data-fixture');
const source=(name)=>JSON.stringify(path.join(reader,name).replaceAll('\\','/'));

export async function buildLocalDataFixture(){
  fs.mkdirSync(folder,{recursive:true});
  const entry='virtual:transight-local-data-fixture';
  const code=`
import * as db from ${source('lib/local-data/database.ts')};
import * as files from ${source('lib/local-data/file-store.ts')};
import * as archive from ${source('lib/local-data/backup.ts')};
import * as english from ${source('lib/local-data/library.ts')};
import * as chinese from ${source('lib/local-data/chinese.ts')};
import * as positionJournal from ${source('lib/local-data/position-journal.ts')};
import * as readerSessions from ${source('lib/local-data/reader-session.ts')};
import * as diskLibrary from ${source('lib/local-data/disk-library.ts')};
import * as preprocessing from ${source('lib/local-assist/preprocessing.ts')};
import * as preprocessCore from ${source('lib/local-assist/preprocessing-core.ts')};
import {hashContent} from ${source('lib/content-index.ts')};
import {DiskRecords} from ${source('lib/local-data/disk-records.ts')};
import {sampleBook} from ${source('lib/sample-book.ts')};
import {useBookshelf} from ${source('components/use-bookshelf.ts')};
import {createElement,useLayoutEffect} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
let root, host, shelf, shelfOwner;
function Harness({owner}){const value=useBookshelf(()=>{},owner);useLayoutEffect(()=>{shelf=value;shelfOwner=owner;});return null;}
function mountShelf(owner){if(root)unmountShelf();host=document.createElement('div');host.hidden=true;document.body.append(host);root=createRoot(host);flushSync(()=>root.render(createElement(Harness,{owner})));}
function switchShelf(owner){if(!root)return mountShelf(owner);flushSync(()=>root.render(createElement(Harness,{owner})));}
function unmountShelf(){if(root){flushSync(()=>root.unmount());root=undefined;}host?.remove();host=undefined;}
globalThis.__transightLocalDataTest={db,files,archive,english,chinese,positionJournal,readerSessions,diskLibrary,preprocessing,preprocessCore,hashContent,DiskRecords,sampleBook,mountShelf,switchShelf,unmountShelf,getShelf:()=>shelf,getShelfOwner:()=>shelfOwner};
`;
  const base=(await import(pathToFileURL(path.join(appRoot,'vite.config.ts')).href)).default;
  const configured=mergeConfig(base,{
    configFile:false,root:appRoot,publicDir:false,logLevel:'warn',
    plugins:[{name:'transight-local-data-test-entry',resolveId(id){if(id===entry)return '\0'+entry;},load(id){if(id==='\0'+entry)return code;}}],
    build:{outDir:folder,emptyOutDir:false,minify:false,sourcemap:false,rollupOptions:{input:entry,output:{format:'iife',inlineDynamicImports:true,entryFileNames:'fixture.js'}}},
  });
  await build(configured);
  const fixture=path.join(folder,'fixture.js');
  if(!fs.existsSync(fixture))throw new Error('Shared local-data fixture bundle was not produced');
  const snapshot={testOnly:true,fixtureSha256:createHash('sha256').update(fs.readFileSync(fixture)).digest('hex'),sources:{}};
  for(const name of ['lib/local-data/database.ts','lib/local-data/file-store.ts','lib/local-data/library.ts','lib/local-data/chinese.ts','lib/local-data/position-journal.ts','lib/local-data/reader-session.ts','lib/local-data/backup-archive.ts','lib/local-data/backup-inventory.ts','lib/local-data/disk-records.ts','components/use-bookshelf.ts'])snapshot.sources[name]=createHash('sha256').update(fs.readFileSync(path.join(reader,name))).digest('hex');
  fs.writeFileSync(path.join(folder,'snapshot.json'),JSON.stringify(snapshot,null,2)+'\n');
  return fixture;
}

export async function attachLocalDataFixture(page,file){
  await page.evaluate(fs.readFileSync(file,'utf8'));
  if(!await page.evaluate(()=>!!window.__transightLocalDataTest?.archive?.writeLocalArchive))throw new Error('Shared local-data test bundle was not installed in this isolated page');
}
