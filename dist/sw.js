const cacheName='lumen50-camera-v10';
const assets=['./','./index.html','./app.js','./live.js','./about.html','./depth.js','./optics.js','./style.css','./sample.jpg','./manifest.webmanifest','./icon-192.png','./icon-512.png'];
self.addEventListener('install',e=>e.waitUntil(caches.open(cacheName).then(c=>c.addAll(assets)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil((async()=>{for(const k of await caches.keys())if(k.startsWith('lumen50-')&&k!==cacheName)await caches.delete(k);await self.clients.claim()})()));
self.addEventListener('fetch',e=>{
 if(e.request.method!=='GET'||!assets.some(a=>new URL(a,self.registration.scope).href===e.request.url))return;
 e.respondWith(fetch(e.request).then(res=>{if(!res.ok)throw Error();return res}).catch(()=>caches.match(e.request)))
});
