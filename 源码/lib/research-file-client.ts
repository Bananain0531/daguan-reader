const MAX_BYTES=60*1024*1024;
export type ResearchFileProgress={stage:'uploading'|'downloading'|'verifying';completedBytes:number;totalBytes:number};
export type ResearchFileTransferOptions={signal?:AbortSignal;onProgress?:(progress:ResearchFileProgress)=>void};
const hash=async(bytes:ArrayBuffer)=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(byte=>byte.toString(16).padStart(2,'0')).join('');
const cancelled=()=>new DOMException('文献文件传输已取消。','AbortError');
const verifiedFiles=new WeakMap<Blob,string>();
function check(signal?:AbortSignal){if(signal?.aborted)throw cancelled();}
export async function identifyResearchFile(file:Blob,options:ResearchFileTransferOptions={}):Promise<string>{
  check(options.signal);if(!(file instanceof Blob)||file.size<1||file.size>MAX_BYTES)throw new Error('科研阅读支持 60 MB 以内的 PDF 文献。');
  const cached=verifiedFiles.get(file);
  if(cached){options.onProgress?.({stage:'verifying',completedBytes:file.size,totalBytes:file.size});return cached;}
  options.onProgress?.({stage:'verifying',completedBytes:0,totalBytes:file.size});
  const prefix=new TextDecoder('latin1').decode(await file.slice(0,1024).arrayBuffer());if(!prefix.includes('%PDF-'))throw new Error('文件不是有效的 PDF 文献。');
  const fingerprint=await hash(await file.arrayBuffer());check(options.signal);const id='pdf-'+fingerprint;
  verifiedFiles.set(file,id);
  options.onProgress?.({stage:'verifying',completedBytes:file.size,totalBytes:file.size});
  return id;
}
export async function verifyResearchFile(id:string,file:Blob,options:ResearchFileTransferOptions={}):Promise<void>{
  if(await identifyResearchFile(file,options)!==id)throw new Error('PDF 内容与当前文献不一致，原有笔记仍保留，请导入正确的原文件。');
}
