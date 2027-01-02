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
test('all four start together, merge by hash in stable order and keep mappings separate',async()=>{
 const started=[],gate=Promise.withResolvers()
 const sources={}
 for(const source of ['nekobt','nyaa','animetosho','tsukihime']){
  sources[source]={async discover(_,opts){
   started.push(source)
   if(source==='nekobt')await gate.promise
   if(source==='animetosho')opts.onMapping({...ids,season:1,seasonEpisode:12})
   if(source==='nekobt')opts.onMapping({season:2,seasonEpisode:1})
   if(source==='tsukihime')return primary
   return {anime:{aniId:value.aniId,...(source==='nekobt'?{id:'s1'}:{})},scanned:1,
    releases:[{id:source==='nekobt'?'987654321012345678':7,infoHash:'A'.repeat(40),
     name:'Different name',audio:['ja'],subtitles:['ar'],batch:source==='nekobt'}]}
  }}
 }
 const pending=createMultiProvider(sources).discover(value)
 assert.deepEqual(started,['tsukihime','animetosho','nyaa','nekobt'])
 gate.resolve()
 const r=await pending
 assert.equal(r.total,1)
 assert.equal(r.duplicates,3)
 assert.equal(r.scanned,4)
 assert.equal(r.numbering.seasonEpisode,12)
 assert.equal(r.anime.id,4097)
 assert.equal(r.anime.nekobtId,'s1')
 assert.deepEqual(r.releases[0].providerIds,{tsukihime:7,animetosho:7,nyaa:7,nekobt:'987654321012345678'})
 assert.deepEqual(r.releases[0].subtitles,['en','ar'])
 assert.deepEqual(primary.releases[0].subtitles,['en'])
 assert.equal(r.releases[0].batch,true)
})

test('a single surviving provider supplies numbering and keeps distinct hashes with identical titles',async()=>{
 const nekobt={async discover(_,opts){
  opts.onMapping({season:22,seasonEpisode:1})
  return {...primary,releases:['a'.repeat(40),'b'.repeat(40),'bad','0'.repeat(40)]
   .map((infoHash,id)=>({...primary.releases[0],infoHash,id:String(id+1)}))}
 }}
 const r=await createMultiProvider({tsukihime:fail(404),animetosho:fail(504),nyaa:fail(429),nekobt}).discover(value)
 assert.equal(r.providers.nyaa.retryAt,123)
 assert.equal(r.partial,true)
 assert.equal(r.numbering.season,22)
 assert.equal(r.total,2)
 assert.equal(r.duplicates,0)
 assert.equal(r.providers.nekobt.accepted,2)
})

test('batch expansion merges repeated hashes and retains the other provider ID',async()=>{
 const animetosho={...secondary([]),batches:async()=>[{...primary.releases[0],id:91,batch:true}]}
 const r=await createMultiProvider({animetosho,nyaa:ok}).discover(value)
 assert.equal(r.total,1)
 assert.equal(r.duplicates,1)
 assert.deepEqual(r.releases[0].providerIds,{nyaa:7,animetosho:91})
})

test('invalid provider identity is isolated and all failures preserve retry timing',async()=>{
 const wrong={discover:async(_,opts)=>{opts.onMapping({season:9});return {...primary,episode:2}}}
 const providers={tsukihime:fail(404),animetosho:fail(504),nekobt:wrong,nyaa:ok}
 const r=await createMultiProvider(providers).discover(value)
 assert.equal(r.providers.nekobt.status,502)
 assert.equal(r.numbering,undefined)
 assert.equal(r.total,1)
 await assert.rejects(createMultiProvider({...providers,nyaa:fail(429)}).discover(value),{status:429,retryAt:123})
})

test('cancellation reaches all four providers and overrides partial results',async()=>{
 let cancelled=0
 const wait={discover:(_,opts)=>new Promise((resolve,reject)=>{
  opts.signal.addEventListener('abort',()=>{cancelled++;reject(opts.signal.reason)},{once:true})
 })}
 const ac=new AbortController()
 const pending=createMultiProvider({tsukihime:wait,animetosho:wait,nyaa:wait,nekobt:wait}).discover(value,{signal:ac.signal})
 ac.abort()
 await assert.rejects(pending,{name:'AbortError'})
 assert.equal(cancelled,4)
})
if(process.argv.includes('--live'))test('live discovery through the DEKOY releases endpoint',async t=>{
 const server=createDekoyServer()
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 const origin='http://127.0.0.1:'+server.address().port
 try{
  for(const [aniId,episode] of [[154587,3],[127720,1],[21234,1],[21519,1],[21,1086]]){
   const response=await fetch(origin+'/player',{method:'POST',headers:{
    origin,'content-type':'application/json','x-dekoy-session':randomUUID()
   },body:JSON.stringify({v:1,action:'releases',value:{aniId,episode}})})
   assert.equal(response.status,200)
   const r=await response.json()
   assert.deepEqual(Object.keys(r.providers),['tsukihime','animetosho','nyaa','nekobt','anirena'])
   t.diagnostic(JSON.stringify({aniId,episode,providers:r.providers,duplicates:r.duplicates,total:r.total}))
   assert.equal(r.partial,false)
   assert.equal(r.anime.aniId,aniId)
   assert.equal(r.episode,episode)
   assert(Object.values(r.providers).every(p=>p.status===200))
   assert.equal(r.total,Object.values(r.providers).reduce((sum,p)=>sum+p.accepted,0)-r.duplicates)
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

test('all 31 provider combinations restrict lookups, merged attribution and expanded batches',async()=>{
 const keys=['tsukihime','animetosho','nyaa','nekobt','anirena']
 const calls=[]
 const service=createMultiProvider(Object.fromEntries(keys.map(id=>[id,{
  async discover(){calls.push(id);return {...primary,numbering:ids}},
  async batches(){calls.push('batches');return []}
 }])))
 for(let mask=1;mask<32;mask++){
  const enabled=keys.filter((_,i)=>mask&(1<<i))
  calls.length=0
  const result=await service.discover(value,{enabled,expand:true})
  assert.deepEqual(calls.sort(),(enabled.includes('animetosho')?[...enabled,'batches']:[...enabled]).sort())
  assert.deepEqual(Object.keys(result.providers),enabled)
  assert.equal(result.total,1)
  assert.deepEqual(Object.keys(result.releases[0].providerIds),enabled)
  assert.equal(result.partial,false)
 }
 calls.length=0
 for(const enabled of [[],['unknown'],['nyaa','nyaa'],null,'all']){
  await assert.rejects(service.discover(value,{enabled}),RangeError)
 }
 assert.deepEqual(calls,[])
})
