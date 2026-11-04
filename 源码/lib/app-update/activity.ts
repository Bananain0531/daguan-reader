'use client';
const LOCK='transight:update-activation';
let active=0;
export function beginUpdateSensitiveActivity(){
 active++; let release!:()=>void;
 const hold=new Promise<void>(resolve=>{release=resolve;});
 if(typeof navigator!=='undefined'&&navigator.locks)void navigator.locks.request(LOCK,{mode:'shared'},()=>hold);
 let done=false;return ()=>{if(!done){done=true;active--;release();}};
}
export async function runUpdateSensitiveActivity<T>(task:()=>Promise<T>){const done=beginUpdateSensitiveActivity();try{return await task();}finally{done();}}
export async function activateWebUpdate(){
 if(!navigator.locks)throw new Error('当前浏览器无法保证跨标签资料操作安全，请关闭其他标签并手动刷新；自动激活已停用。');
 if(active)throw new Error('请等待导入、导出或预处理完成。');
 const apply=async()=>{if(active)throw new Error('资料操作仍在进行。');const registration=await navigator.serviceWorker.getRegistration('/');await registration?.update();if(registration?.installing)throw new Error('更新资源正在下载，请稍后重试。');if(registration?.waiting){navigator.serviceWorker.addEventListener('controllerchange',()=>location.reload(),{once:true});registration.waiting.postMessage({type:'ACTIVATE_UPDATE'});}else location.reload();};
 if(navigator.locks)await navigator.locks.request(LOCK,{ifAvailable:true},async lock=>{if(!lock)throw new Error('其他标签页正在处理资料，请稍后重试。');await apply();});else await apply();
}
export interface NativeUpdateProvider {check():Promise<{version:string;notes:string}>; installConfirmed():Promise<void>}
export function nativeUpdateProvider():NativeUpdateProvider|null{return null;}

