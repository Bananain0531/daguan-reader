import {validateManifest,CURRENT_VERSION,CHANNEL,DATA_VERSION} from '@/lib/app-update/manifest';
export async function GET(request:Request){
 const headers={'Cache-Control':'no-store'};
 const source=process.env.APP_UPDATE_MANIFEST_URL;
 if(!source)return Response.json({configured:false,currentVersion:CURRENT_VERSION,channel:CHANNEL,dataVersion:DATA_VERSION},{headers});
 try{
 const url=new URL(source),origin=new URL(request.url).origin;
 const allowed=(process.env.APP_UPDATE_ALLOWED_ORIGINS||'').split(',').map(s=>s.trim());
 if(url.username||url.password||url.hash||(url.protocol!=='https:'&&url.origin!==origin)||(url.origin!==origin&&!allowed.includes(url.origin)))throw new Error('Update source is not allowed');
 const response=await fetch(url,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)});
 if(!response.ok)throw new Error('Update source unavailable');
 const body=await response.text();if(body.length>32768)throw new Error('Manifest too large');
 return Response.json({configured:true,currentVersion:CURRENT_VERSION,...validateManifest(JSON.parse(body))},{headers});
 }catch{return Response.json({error:'无法检查更新，请检查发布源配置或网络。'},{status:502,headers});}
}
