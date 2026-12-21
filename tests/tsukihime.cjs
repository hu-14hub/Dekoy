const assert=require('node:assert/strict')
const {once}=require('node:events')
const {randomUUID}=require('node:crypto')
const {createClient}=require('../streaming/tsukihime-client.cjs')
const {createDiscovery}=require('../streaming/release-discovery.cjs')
const {createPlayer}=require('../player-process.cjs')
const {createDekoyServer}=require('../serve.cjs')

async function endpoint(service,value,expected){
 const server=createDekoyServer(createPlayer(()=>assert.fail('Unexpected playback'),undefined,service))
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 const origin='http://127.0.0.1:'+server.address().port
 const post=(value,from=origin)=>fetch(origin+'/player',{method:'POST',
  headers:{origin:from,'content-type':'application/json','x-dekoy-session':randomUUID()},
  body:JSON.stringify({v:1,action:'releases',value})})
 try{
  assert.equal((await post(value,'https://example.org')).status,403)
  assert.equal((await post({...value,source:'bad'})).status,400)
  const response=await post(value)
  assert.equal(response.status,expected)
  if(expected===429)assert(+response.headers.get('retry-after')>0)
  if(expected===200){
   const result=await response.json()
   assert(result.releases.length>0)
   assert(!JSON.stringify(result).match(/infoHash|magnet:|attachments|links_audio/))
   console.log('Local endpoint',result.anime.title,value.episode,result.total,result.releases.length)
  }
 }finally{server.close();server.closeAllConnections()}
}

async function unit(){
 let now=Date.now(),calls=0
 const opts={now:()=>now,sleep:async ms=>{now+=ms}}
 const anime={id:19,anilist:154587,title:'Frieren'}
 const value={aniId:154587,episode:1}
 const row={id:1,episode_no:1,is_adult:0,state:'completed',btih:'A'.repeat(40),name:'Test'}
 const results=[row,{...row,btih:row.btih.toLowerCase()},{...row,episode_no:2},{...row,state:'error'},
  {...row,btih:null,has_nzb:1,links:['mirror']},{...row,is_adult:1},{...row,btih:'b'.repeat(40),name:'Frieren (Mini Anime)'}]
 const data={anime,episode:{anime_id:19,episode_num:1},start:0,error:false,total:results.length,results}
 const service=createDiscovery(createClient({...opts,request:async url=>{
  calls++
  return Response.json(url.includes('/episodes/')?data:anime,{headers:{'Cache-Control':'public, max-age=2'}})
 }}))
 const cancel=new AbortController()
 const first=service.discover(value,{signal:cancel.signal})
 const second=service.discover(value)
 cancel.abort()
 await assert.rejects(first,{name:'AbortError'})
 const found=await second
 assert.equal(found.releases.length,1)
 found.releases.length=0
 assert.equal((await service.discover(value)).releases.length,1)
 assert.equal(calls,2)
 now+=3000
 await service.discover(value)
 assert.equal(calls,4)
 await assert.rejects(service.discover({...value,episode:-1}),RangeError)
 await assert.rejects(service.mapAniList(21),{status:502})
 data.episode.episode_num=2
 now+=3000
 await assert.rejects(service.discover(value),{status:502})
 for(const header of ['30',new Date(now+90000).toUTCString()]){
  let n=0
  const limited=createDiscovery(createClient({...opts,request:async()=>{
   if(++n===1)return new Response(null,{status:429,headers:{'Retry-After':header}})
   return Response.json(anime)
  }}))
  await assert.rejects(limited.mapAniList(154587),{status:429})
  await assert.rejects(limited.mapAniList(21),{status:429})
  assert.equal(n,1)
  now+=100000
  await limited.mapAniList(154587)
  assert.equal(n,2)
 }
 let attempts=0
 const retry=createDiscovery(createClient({...opts,request:async()=>++attempts===1?new Response(null,{status:503}):Response.json(anime)}))
 await retry.mapAniList(154587)
 assert.equal(attempts,2)
 await endpoint({discover:async()=>{throw Object.assign(Error(),{status:429,retryAt:Date.now()+10000})}},value,429)
 console.log('Offline validation, filtering, shared cancellation, caching, expiry, retries and cooldown passed')
}
async function live(){
 const urls=[]
 const service=createDiscovery(createClient({request:(url,opts)=>{urls.push(url);return fetch(url,opts)}}))
 const value={aniId:154587,episode:11}
 const discover=()=>service.discover(value,{pageSize:10})
 const [a,b]=await Promise.all([discover(),discover()])
 assert.deepEqual(a,b)
 assert.equal(a.anime.aniId,value.aniId)
 assert(a.releases.length>0&&!a.truncated)
 assert.equal(a.scanned,a.total)
 const calls=urls.length
 assert.equal(calls,1+Math.ceil(a.total/10))
 assert.deepEqual(await discover(),a)
 assert.equal(urls.length,calls)
 console.log(a.anime,a.episode,a.total,a.releases.length,calls,'HTTP requests including mapping, zero on repeat')
 const best=a.releases.find(r=>r.state==='completed'&&r.fileCount===1)
 assert(best)
 const files=await service.files(best)
 assert(files.length>0&&files[0].name)
 console.log('File metadata',best.id,files[0].name,files[0].bytes)
 await endpoint(service,{aniId:21,episode:892},200)
 const empty=await service.discover({aniId:154587,episode:99999})
 assert.equal(empty.releases.length,0)
 await assert.rejects(service.mapAniList(2147483647),{status:404})
 console.log('Empty episode and unmapped ID passed')
 // Use actual file manifests without contacting any public peers.
 const {matchEpisode}=await import('../streaming/episode-matcher.mjs')
 for(const [aniId,episode,batch] of [[21,892,false],[154587,11,true],[1,1,true]]){
  const result=await service.discover({aniId,episode})
  const candidates=result.releases.filter(r=>batch?r.fileCount>1:r.fileCount===1)
  let found=false
  for(const release of candidates.slice(0,4)){
   const files=(await service.files(release)).map(f=>({...f,length:f.bytes}))
   if(!files.length)continue
   const match=matchEpisode(files,{episode})
   if(!match)continue
   assert(match.length>0)
   console.log(result.anime.title,episode,'release',release.id,files.length,'files:',match.name)
   found=true
   break
  }
  assert(found,'No matching manifest for '+aniId+' episode '+episode)
 }
}
unit().then(()=>process.argv.includes('--live')&&live()).catch(e=>{console.error(e);process.exitCode=1})
