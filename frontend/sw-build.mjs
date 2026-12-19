import { readdirSync, writeFileSync } from "node:fs";
const files = [
  "/player",
  "/manifest.webmanifest",
  "/icon192.png",
  "/icon512.png",
  ...readdirSync("dist/assets").map((s) => "/assets/" + s),
];
writeFileSync(
  "dist/sw.js",
  `const shell='gnm-shell-${Date.now()}',files=${JSON.stringify(files)};
self.addEventListener('install',e=>e.waitUntil(caches.open(shell).then(c=>c.addAll(files)).then(()=>self.skipWaiting())))
self.addEventListener('activate',e=>e.waitUntil((async()=>{for(const k of await caches.keys())if(k.startsWith('gnm-shell-')&&k!==shell)await caches.delete(k);await self.clients.claim()})()))
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(u.origin!==location.origin||e.request.method!=='GET')return;
if(u.pathname==='/player') {
  // The Studio and Player must boot the same release when online.
  e.respondWith(fetch(e.request,{cache:'no-store',signal:AbortSignal.timeout(6000)})
    .catch(()=>caches.match('/player',{cacheName:shell})))
} else if(files.includes(u.pathname)) {
  e.respondWith(caches.match(u.pathname,{cacheName:shell}).catch(()=>undefined).then(r=>r||fetch(e.request)))
}
})`,
);
