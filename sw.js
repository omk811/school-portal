/* المحبرة: ملفات الواجهة العامة فقط. لا تُخزّن بيانات المعلم أو طلبات Google Apps Script. */
const CACHE='mihbara-public-v20261223-deep-proposals';
const ROOT=new URL('./',self.location.href);
const PUBLIC=['./','./index.html','./schedule.html','./links.html','./calendar.html','./config.js?v=1','./date-time.js?v=1','./notice-meta.js?v=3','./read-more.js?v=2','./calendar.js?v=8','./public-data.js?v=2','./manifest.json','./brand.svg','./icon-192.png','./icon-512.png','./identity.css?v=20261207desktop','./design.css?v=3','./timetable-data.js?v=20261202a','./schedule.js?v=20261218fast'];
const URLS=new Set(PUBLIC.map(path=>new URL(path,ROOT).href));
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(PUBLIC)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>(k.startsWith('mihbara-public-')||k==='khalil-app-v2')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{
  const request=event.request;
  if(request.method!=='GET')return;
  const url=new URL(request.url), scheduleURL=new URL('./schedule.html',ROOT);
  const isClassSchedule=url.origin===scheduleURL.origin&&url.pathname===scheduleURL.pathname&&url.searchParams.size===1&&['5A','5B','5C'].includes(url.searchParams.get('class'));
  const cacheKey=isClassSchedule?scheduleURL.href:request.url;
  if(!URLS.has(cacheKey))return;
  event.respondWith((async()=>{
    const cache=await caches.open(CACHE);
    // Only explicitly versioned static assets are cache-first; HTML stays network-first.
    if(url.searchParams.has('v')&&request.mode!=='navigate'){const saved=await cache.match(cacheKey);if(saved)return saved;}
    try{const response=await fetch(request,{cache:request.mode==='navigate'?'no-cache':'default'});if(response.ok){try{await cache.put(cacheKey,response.clone());}catch{}return response;}if(response.status>=500){const cached=await cache.match(cacheKey);if(cached)return cached;}return response}
    catch(error){const cached=await cache.match(cacheKey);if(cached)return cached;throw error}
  })());
});
