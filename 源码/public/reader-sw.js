self.addEventListener('message',event=>{if(event.data?.type==='ACTIVATE_UPDATE')self.skipWaiting();});
/* Only public application assets and the identity-free /local shell are cached.
   Reading files live in IndexedDB; all /api, login and private SSR are excluded. */
const CACHE='transight-offline-v1';
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const manifestResponse=await fetch('/offline-assets.json',{cache:'no-store',credentials:'omit'});
  if(!manifestResponse.ok)throw new Error('Offline assets unavailable');
  const manifest=await manifestResponse.json(),cache=await caches.open(CACHE);
  const shell=await fetch('/local',{credentials:'omit',cache:'no-store'});
  if(!shell.ok||!shell.headers.get('content-type')?.includes('text/html'))throw new Error('Offline shell unavailable');
  await cache.put('/local',shell);
  for(let i=0;i<manifest.assets.length;i+=4)await Promise.all(manifest.assets.slice(i,i+4).map(async path=>{if(!/^\/(?:_next\/|assets\/|vendor\/|transight-icon)/.test(path))return;const response=await fetch(path,{credentials:'omit'});if(!response.ok)throw new Error('Offline resource incomplete');await cache.put(path,response);}));

})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{for(const key of await caches.keys())if(key.startsWith('transight-offline-')&&key!==CACHE)await caches.delete(key);await self.clients.claim();})()));
self.addEventListener('fetch',event=>{
  const request=event.request,url=new URL(request.url);
  if(request.method!=='GET'||url.origin!==self.location.origin||url.pathname.startsWith('/api/')||url.pathname.includes('login')||url.pathname.includes('auth'))return;
  if(request.mode==='navigate'){
    if(!['/','/chinese','/research','/local'].includes(url.pathname))return;
    event.respondWith(fetch(request).catch(async()=>{const shell=await(await caches.open(CACHE)).match('/local');if(shell)return shell;throw new Error('Offline reader not prepared');}));return;
  }
  if(/^\/(?:_next\/|assets\/|vendor\/|transight-icon)/.test(url.pathname))event.respondWith((async()=>{const cache=await caches.open(CACHE),cached=await cache.match(request);if(cached)return cached;const response=await fetch(request);if(response.ok&&!url.search)await cache.put(request,response.clone());return response;})());
});

