const test=require('node:test')
const assert=require('node:assert/strict')
const {once}=require('node:events')
const {randomUUID}=require('node:crypto')
const {createMultiProvider}=require('../streaming/multi-provider.cjs')
const {createAnimeToshoDiscovery}=require('../streaming/animetosho-discovery.cjs')
const {createDekoyServer}=require('../serve.cjs')

const value={aniId:21234,episode:1}
const ids={aid:11292,eid:174146}
const primary={anime:{aniId:value.aniId,id:4097,movie:false},episode:1,scanned:1,truncated:false,
 releases:[{id:7,infoHash:'a'.repeat(40),name:'Title',audio:['ja'],subtitles:['en'],group:null}]}
const row={id:8,title:'[Group] Title',info_hash:'A'.repeat(40),status:'complete',
 anidb_aid:ids.aid,anidb_eid:ids.eid,total_size:1234,seeders:3,leechers:0,tracker_updated:100,
 magnet_uri:'magnet:secret',nzb_url:'private',attachments:['private']}
function secondary(rows){
 return createAnimeToshoDiscovery({mapping:{mapEpisode:async()=>ids},client:{episode:async eid=>{
  assert.equal(eid,ids.eid)
  return rows
 }}})
}
const ok={discover:async()=>primary}
const fail=status=>({discover:async()=>{throw Object.assign(Error('private'),{status,retryAt:status===429?123:0})}})

test('both start before either resolves, deduplicate by hash and retain provider IDs',async()=>{
 const gate=Promise.withResolvers()
 const started=[]
 const animetosho=secondary([row,{...row,id:7,info_hash:'b'.repeat(40)},
  {...row,id:9,info_hash:'B'.repeat(40),tracker_updated:120}])
 const wrap=(key,provider)=>({async discover(...args){
  started.push(key)
  await gate.promise
  return provider.discover(...args)
 }})
 const service=createMultiProvider({tsukihime:wrap('t',ok),animetosho:wrap('a',animetosho)})
 const pending=service.discover(value)
 assert.deepEqual(started,['t','a'])
 gate.resolve()
 const r=await pending
 assert.equal(r.total,2)
 assert.equal(r.duplicates,2)
 assert.equal(r.scanned,4)
 assert.equal(r.partial,false)
 assert.deepEqual(r.releases[0].providerIds,{tsukihime:7,animetosho:8})
 assert.equal(r.releases[0].group,'Group')
 assert.equal(r.releases[0].bytes,1234)
 assert.deepEqual(r.releases[0].audio,['ja'])
 assert.equal(r.releases[1].tracker.at,120000)
 assert.equal(primary.releases[0].group,null)
 assert.doesNotMatch(JSON.stringify(r),/private|magnet:/)
})
test('ignore invalid hashes, mismatched IDs, adult entries, failed rows and season-zero recaps',async()=>{
 const rows=[{info_hash:null},{info_hash:'0'.repeat(40)},{info_hash:'bad'},{anidb_aid:1},
  {anidb_eid:2},{is_adult:1},{status:'failed'},{title:'Title - s00e01 - Ep 1-6 Digest'}]
 const m=createMultiProvider({tsukihime:fail(404),animetosho:secondary(rows.map(x=>({...row,...x})))})
 const r=await m.discover(value)
 assert.equal(r.total,0)
 assert.equal(r.partial,true)
 assert.equal(r.providers.tsukihime.status,404)
})
test('keep mapped numbering during a feed outage and exclude unrelated specials',async()=>{
 const mapping={...ids,season:1,seasonEpisode:12,absoluteEpisode:12}
 const animetosho=createAnimeToshoDiscovery({mapping:{mapEpisode:async()=>mapping},
  client:{episode:async()=>{throw Object.assign(Error('timeout'),{status:504})}}})
 const releases=['Show OVA01','Show - Special 1','Show - OAD','Show S01E12'].map((name,i)=>({
  ...primary.releases[0],name,infoHash:String(i+1).repeat(40)}))
 const tsukihime={discover:async()=>({...primary,releases})}
 const r=await createMultiProvider({tsukihime,animetosho}).discover(value)
 assert.deepEqual(r.numbering,mapping)
 assert.deepEqual(r.releases.map(x=>x.name),['Show S01E12'])
})
test('isolate outages, retain cooldown and reject malformed requests',async()=>{
 const a=createMultiProvider({tsukihime:fail(429),animetosho:secondary([row])})
 const r=await a.discover(value)
 assert.equal(r.providers.tsukihime.retryAt,123)
 assert.equal(r.releases[0].provider,'animetosho')
 assert.equal(r.anime.aid,ids.aid)
 const b=createMultiProvider({tsukihime:ok,animetosho:fail(504)})
 assert.equal((await b.discover(value)).releases[0].provider,'tsukihime')
 const c=createMultiProvider({tsukihime:fail(429),animetosho:fail(404)})
 await assert.rejects(c.discover(value),{status:429,retryAt:123})
 await assert.rejects(c.discover({...value,episode:-1}),RangeError)
})
test('cancellation reaches both providers and overrides partial results',async()=>{
 let cancelled=0
 const wait={discover:(_,opts)=>new Promise((resolve,reject)=>{
  opts.signal.addEventListener('abort',()=>{cancelled++;reject(opts.signal.reason)},{once:true})
 })}
 const ac=new AbortController()
 const pending=createMultiProvider({tsukihime:wait,animetosho:wait}).discover(value,{signal:ac.signal})
 ac.abort()
 await assert.rejects(pending,{name:'AbortError'})
 assert.equal(cancelled,2)
})
if(process.argv.includes('--live'))test('live discovery through the DEKOY releases endpoint',async t=>{
 const server=createDekoyServer()
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 const origin='http://127.0.0.1:'+server.address().port
 try{
  for(const [aniId,episode] of [[21234,1],[21,892],[154587,1]]){
   const response=await fetch(origin+'/player',{method:'POST',headers:{
    origin,'content-type':'application/json','x-dekoy-session':randomUUID()
   },body:JSON.stringify({v:1,action:'releases',value:{aniId,episode}})})
   assert.equal(response.status,200)
   const r=await response.json()
   const {tsukihime,animetosho}=r.providers
   t.diagnostic(JSON.stringify({aniId,episode,providers:r.providers,duplicates:r.duplicates,total:r.total}))
   assert.equal(r.partial,false)
   assert.equal(r.anime.aniId,aniId)
   assert.equal(r.episode,episode)
   assert(tsukihime.accepted>0&&animetosho.accepted>0)
   assert.equal(r.total,tsukihime.accepted+animetosho.accepted-r.duplicates)
   assert.equal(r.total,r.releases.length)
   assert.doesNotMatch(JSON.stringify(r),/infoHash|info_hash|magnet:|nzb_url|torrent_url|attachments/)
   if(aniId===21234){
    assert.equal(r.eid,ids.eid)
    assert(r.releases.some(x=>x.providerIds.tsukihime&&x.providerIds.animetosho))
    assert(!r.releases.some(x=>/s00e01/i.test(x.name)))
   }
  }
 }finally{server.close();server.closeAllConnections()}
})
