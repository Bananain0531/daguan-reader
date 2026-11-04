'use client';
export async function prepareOfflineReader(){
  if(!('serviceWorker' in navigator))throw new Error('当前浏览器不支持离线应用资源。');
  const registration=await navigator.serviceWorker.register('/reader-sw.js',{scope:'/',updateViaCache:'none'});
  await new Promise<void>((resolve,reject)=>{
    if(registration.active&&!registration.installing&&!registration.waiting){resolve();return;}
    const worker=registration.installing||registration.waiting;if(!worker){reject(new Error('离线资源未开始准备。'));return;}
    const timer=setTimeout(()=>reject(new Error('离线资源准备超时，请联网后重试。')),120000);
    worker.addEventListener('statechange',()=>{if(worker.state==='activated'||worker.state==='installed'){clearTimeout(timer);resolve();}else if(worker.state==='redundant'){clearTimeout(timer);reject(new Error('离线资源尚未就绪，请使用生产构建预览重试。'));}});
  });
}

