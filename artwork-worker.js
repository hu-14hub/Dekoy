// Cache only images. Player requests, metadata and credentials bypass this worker.
const CACHE='dekoy-art-v1', CONFIG='dekoy-art-policy-v1'
const policyUrl=new URL('/artwork-policy',location.origin).href
let work=Promise.resolve()
const enqueue=fn=>work=work.catch(()=>{}).then(fn)
async function read(){
 const stored=await (await caches.open(CONFIG)).match(policyUrl)
 return stored?stored.json():{enabled:true,limit:5e9,items:{}}
}
async function write(state){
 const cache=await caches.open(CONFIG)
 await cache.put(policyUrl,new Response(JSON.stringify(state)))
}
const total=s=>Object.values(s.items).reduce((n,v)=>n+v,0)
async function trim(state){
 let used=total(state)
 if(used<=state.limit)return
 const cache=await caches.open(CACHE)
 for(const url of Object.keys(state.items)){
  await cache.delete(url)
  used-=state.items[url]
  delete state.items[url]
  if(used<=state.limit)break
 }
}
self.addEventListener('install',e=>e.waitUntil(self.skipWaiting()))
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()))
self.addEventListener('message',event=>{
 const {action,limit,enabled}=event.data||{}
 event.waitUntil(enqueue(async()=>{
  const state=await read()
  if(action==='configure'&&[2,5,10,20].includes(limit)){
   state.enabled=Boolean(enabled)
   state.limit=limit*1e9
   await trim(state)
  }
  if(action==='clear'||!state.enabled){
   await caches.delete(CACHE)
   state.items={}
  }
  await write(state)
  event.ports[0]?.postMessage(total(state))
 }).catch(()=>event.ports[0]?.postMessage(null)))
})
self.addEventListener('fetch',event=>{
 const request=event.request
 if(request.destination!=='image'||request.method!=='GET')return
 const url=new URL(request.url)
 if(url.origin===location.origin?!/^\/(art|logos)\//.test(url.pathname):
    url.protocol!=='https:'||!/(^|\.)(anilist\.co|anilistcdn\.com|tvmaze\.com|themoviedb\.org|tmdb\.org)$/.test(url.hostname)||url.search)return
 let finish
 event.waitUntil(new Promise(resolve=>finish=resolve))
 event.respondWith((async()=>{
  try{
   const state=await read()
   if(!state.enabled)return fetch(request,{cache:'no-store'})
   const hit=await caches.match(url.href,{cacheName:CACHE})
   if(hit)return hit
   // Readable image responses give real byte counts. Leave opaque responses uncached.
   const response=await fetch(url.href,{credentials:'omit',referrerPolicy:'no-referrer'}).catch(()=>null)
   if(!response?.ok||!response.headers.get('content-type')?.startsWith('image/'))return fetch(request)
   const copy=response.clone()
   const done=finish
   finish=null
   enqueue(async()=>{
    const latest=await read()
    if(!latest.enabled)return
    const blob=await copy.blob(),bytes=blob.size
    if(!bytes||bytes>16e6)return
    latest.items[url.href]=bytes
    await trim(latest)
    await (await caches.open(CACHE)).put(url.href,new Response(blob,{headers:{'Content-Type':blob.type}}))
    await write(latest)
    for(const client of await self.clients.matchAll())client.postMessage({action:'artwork-usage'})
   }).catch(()=>{}).finally(done)
   return response
  }finally{finish?.()}
 })())
})
