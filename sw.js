// Hydro Studio Elite v6.2 — scope-relative offline shell.
const CACHE = 'hydro-studio-elite-6-2-github';
const ROOT = new URL(self.registration.scope);
const ASSETS = ['index.html','manifest.webmanifest','icon-192.png','icon-512.png'].map(p=>new URL(p, ROOT).href);
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS.map(url=>new Request(url,{cache:'reload'}))))));
self.addEventListener('activate', e=>e.waitUntil((async()=>{for(const k of await caches.keys())if(k.startsWith('hydro-studio-elite-')&&k!==CACHE)await caches.delete(k);await self.clients.claim()})()));
self.addEventListener('fetch', e=>{
 const r=e.request,u=new URL(r.url);
 if(r.method!=='GET'||u.origin!==ROOT.origin||!u.pathname.startsWith(ROOT.pathname))return;
 if(r.mode==='navigate'&&(u.pathname===ROOT.pathname||u.pathname===new URL('index.html',ROOT).pathname)){
   e.respondWith((async()=>{try{const response=await fetch(r);if(response.ok)return response;throw Error('Network response unavailable')}catch(err){const c=await caches.open(CACHE);return await c.match(ASSETS[0])||Response.error()}})());
 }else if(ASSETS.includes(u.href)){
   e.respondWith((async()=>{const c=await caches.open(CACHE);return await c.match(r)||fetch(r)})());
 }
});
