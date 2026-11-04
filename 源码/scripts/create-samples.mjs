import fs from 'node:fs';
import zlib from 'node:zlib';
import JSZip from 'jszip';
import {sampleBook,sampleDictionary} from '../lib/sample-book.ts';
const directory=new URL('../public/samples/',import.meta.url);fs.mkdirSync(directory,{recursive:true});
const escape=s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
const zip=new JSZip();zip.file('mimetype','application/epub+zip',{compression:'STORE'});
zip.file('META-INF/container.xml','<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
zip.file('OEBPS/book.opf',`<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="book-id">urn:uuid:leafread-original</dc:identifier><dc:title>${sampleBook.title}</dc:title><dc:creator>Transight</dc:creator><dc:language>en</dc:language><meta property="dcterms:modified">2026-10-07T00:00:00Z</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${sampleBook.chapters.map((c,i)=>`<item id="c${i}" href="chapter-${i+1}.xhtml" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine>${sampleBook.chapters.map((c,i)=>`<itemref idref="c${i}"/>`).join('')}</spine></package>`);
zip.file('OEBPS/nav.xhtml',`<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc" id="toc"><ol>${sampleBook.chapters.map((c,i)=>`<li><a href="chapter-${i+1}.xhtml">${c.title}</a></li>`).join('')}</ol></nav></body></html>`);
for(const [i,c] of sampleBook.chapters.entries())zip.file(`OEBPS/chapter-${i+1}.xhtml`,`<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${c.title}</title></head><body><h1>${c.title}</h1>${c.paragraphs.map(p=>`<p>${escape(p)}</p>`).join('')}</body></html>`);
fs.writeFileSync(new URL('the-letter.epub',directory),await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'}));
fs.writeFileSync(new URL('sample-dictionary.json',directory),JSON.stringify(sampleDictionary,null,2));
fs.writeFileSync(new URL('sample-dictionary.csv',directory),'\ufeffword,meaning,phonetic\r\n'+Object.entries(sampleDictionary).map(([word,value])=>[word,value.meaning,value.phonetic||''].map(v=>'"'+v.replace(/"/g,'""')+'"').join(',')).join('\r\n'));
function adler(data){let a=1,b=0;for(const c of data){a=(a+c)%65521;b=(b+a)%65521;}return ((b<<16)|a)>>>0;}
function n64(n){const b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(n));return b;}function n16(n){const b=Buffer.alloc(2);b.writeUInt16BE(n);return b;}function n32(n,little=false){const b=Buffer.alloc(4);little?b.writeUInt32LE(n):b.writeUInt32BE(n);return b;}
function block(raw){return Buffer.concat([Buffer.from([2,0,0,0]),n32(adler(raw)),zlib.deflateSync(raw)]);}
const pairs=Object.entries(sampleDictionary).sort(([a],[b])=>a.localeCompare(b)),records=[],keys=[];let offset=0;
for(const [word,value] of pairs){keys.push(n64(offset),Buffer.from(word+'\0'));const record=Buffer.from('<div>'+value.meaning.replace(/\n/g,'<br/>')+'</div>\0');records.push(record);offset+=record.length;}
const keyRaw=Buffer.concat(keys),recordRaw=Buffer.concat(records),keyBlock=block(keyRaw),recordBlock=block(recordRaw);
const first=Buffer.from(pairs[0][0]),last=Buffer.from(pairs.at(-1)[0]);
const keyInfoRaw=Buffer.concat([n64(pairs.length),n16(first.length),first,Buffer.from([0]),n16(last.length),last,Buffer.from([0]),n64(keyBlock.length),n64(keyRaw.length)]),keyInfo=block(keyInfoRaw);
const header=Buffer.from('<Dictionary GeneratedByEngineVersion="2.0" RequiredEngineVersion="2.0" Encrypted="0" Encoding="UTF-8" Format="Html" KeyCaseSensitive="No" StripKey="No" Description="Transight original demonstration entries" Title="Transight sample"/>\0','utf16le');
const keySummary=Buffer.concat([n64(1),n64(pairs.length),n64(keyInfoRaw.length),n64(keyInfo.length),n64(keyBlock.length)]);
const dictionary=Buffer.concat([n32(header.length),header,n32(adler(header),true),keySummary,n32(adler(keySummary)),keyInfo,keyBlock,n64(1),n64(pairs.length),n64(16),n64(recordBlock.length),n64(recordBlock.length),n64(recordRaw.length),recordBlock]);
fs.writeFileSync(new URL('sample-dictionary.mdx',directory),dictionary);
// Minimal original text PDF, with an ordinary page tree and exact byte offsets.
const pdfEscape=s=>s.replace(/\\/g,'\\\\').replace(/\(/g,'\\(').replace(/\)/g,'\\)');
const objects=['<< /Type /Catalog /Pages 2 0 R >>','','<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>'];const pageRefs=[];
for(const [i,c] of sampleBook.chapters.entries()){const pageId=objects.length+1,streamId=pageId+1;pageRefs.push(`${pageId} 0 R`);const lines=[c.title,''];for(const p of c.paragraphs){let rest=p.replace(/[’]/g,"'");while(rest.length>83){let cut=rest.lastIndexOf(' ',83);lines.push(rest.slice(0,cut));rest=rest.slice(cut+1);}lines.push(rest,'');}const stream='BT /F1 12 Tf 16 TL 50 760 Td '+lines.map((s,index)=>`${index?'T* ':''}(${pdfEscape(s)}) Tj`).join('\n')+' ET';objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${streamId} 0 R >>`,`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);}
objects[1]=`<< /Type /Pages /Count ${pageRefs.length} /Kids [${pageRefs.join(' ')}] >>`;let pdf='%PDF-1.4\n',offsets=[0];objects.forEach((o,i)=>{offsets.push(Buffer.byteLength(pdf));pdf+=`${i+1} 0 obj\n${o}\nendobj\n`;});const xref=Buffer.byteLength(pdf);pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.slice(1).map(o=>`${String(o).padStart(10,'0')} 00000 n \n`).join('')+`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;fs.writeFileSync(new URL('the-letter.pdf',directory),pdf);
console.log('Original EPUB, PDF, MDX, CSV and JSON samples created.');
