const test=require('node:test')
const assert=require('node:assert/strict')
const {createNekoBTClient}=require('../streaming/nekobt-client.cjs')
const {createNekoBTDiscovery}=require('../streaming/nekobt-discovery.cjs')

const value={aniId:127720,episode:1}
const resolved={media_id:'s153',anilist_id:value.aniId}
const entry={anilist_id:value.aniId,season:1,src_start:12,src_end:23,dst_start:1,dst_end:12,
 ratio:null,media:{id:value.aniId,is_adult:false}}
const episode={id:3692,season:1,episode:12,absolute:12}
const media={id:'s153',title:'Series',anilist:{entries:[entry]},episodes:[episode]}
const row={id:'9876543210987654321',title:'Series 12',infohash:'A'.repeat(40),media_id:'s153',
 media_episode_ids:['3692'],filesize:'4294967296',audio_lang:'ja,en',sub_lang:'ar,en',fsub_lang:'en',
 hidden:false,waiting_approve:false,deleted:null,seeders:'8',leechers:'2',completed:'121',
 private_magnet:'not for export',description:'ignored',batch:false}
function setup(...responses){
 const calls=[]
 let time=10000
 const client=createNekoBTClient({now:()=>time,sleep:async ms=>{time+=ms},request:async(url,opts)=>{
  calls.push({url:new URL(url),time,opts})
  const result=responses.shift()
  if(result instanceof Error)throw result
  return result instanceof Response?result:Response.json({error:false,data:result})
 }})
 return {client,calls,advance:ms=>{time+=ms},...createNekoBTDiscovery({client})}
}

test('split season, exact episode ID, metadata, duplicate hashes and pagination',async()=>{
 const batch={...row,id:'2',infohash:'b'.repeat(40),media_episode_ids:['3691','3692']}
 const {discover,calls}=setup(resolved,media,{results:[row,{...row,media_episode_ids:['3691']}],more:true},
  {results:[batch,{...row,infohash:'a'.repeat(40)}],more:false})
 const r=await discover(value,{pageSize:2})
 assert.equal(r.numbering.seasonEpisode,12)
 assert.equal(r.scanned,4)
 assert.equal(r.truncated,false)
 assert.equal(r.releases.length,2)
 assert.equal(r.releases[1].batch,true)
 assert.deepEqual(r.releases[0],{id:row.id,name:row.title,infoHash:'a'.repeat(40),group:null,
  fileCount:null,bytes:4294967296,audio:['ja','en'],subtitles:['ar','en'],forcedSubtitles:['en'],
  seeders:8,leechers:2,downloads:121,batch:false})
 assert.equal(calls[0].url.searchParams.get('id'),'anilist-127720')
 assert.equal(calls[3].url.searchParams.get('offset'),'2')
 assert.equal(calls[3].url.searchParams.get('episode_ids'),'3692')
 assert.equal(calls[3].url.searchParams.get('media_id'),'s153')
 assert(calls.every(c=>c.url.origin==='https://nekobt.to'&&c.opts.redirect==='error'&&!c.opts.headers.Cookie))
})

test('reject wrong media, unlisted or unsafe rows, bad hashes and cap page count',async()=>{
 const results=[{media_id:'s1'},{hidden:true},{deleted:123},{waiting_approve:true},{is_adult:true},
  {infohash:'0'.repeat(40)},{infohash:'bad'},{id:'1/2'},{media_episode_ids:[]}]
  .map(changes=>({...row,...changes}))
 const {discover}=setup(resolved,media,{results,more:true})
 const r=await discover(value,{maxPages:1})
 assert.deepEqual(r.releases,[])
 assert.equal(r.truncated,true)
})

test('missing, adult, conflicting and non-unit mappings never search',async()=>{
 for(const [entries,episodes,status] of [
  [[],[episode],404],[[entry,entry],[episode],409],[[entry],[episode,episode],409],
  [[{...entry,ratio:'2:1'}],[episode],409],[[entry],[],404],
  [[{...entry,media:{id:value.aniId,is_adult:true}}],[episode],404]
 ]){
  const {discover,calls}=setup(resolved,{...media,anilist:{entries},episodes})
  await assert.rejects(discover(value),{status})
  assert.equal(calls.length,2)
 }
 const {discover,calls}=setup({...resolved,anilist_id:5})
 await assert.rejects(discover(value),{status:502})
 await assert.rejects(discover({...value,aniId:-1}),RangeError)
 await assert.rejects(discover(value,{pageSize:101}),RangeError)
 assert.equal(calls.length,1)
})

test('open season range maps to an existing episode only',async()=>{
 const range={...entry,season:23,dst_start:1156,dst_end:null,src_start:1,src_end:null}
 const {discover}=setup(resolved,{...media,anilist:{entries:[range]},
  episodes:[{...episode,season:23,episode:1,absolute:1156}]},{results:[],more:false})
 assert.equal((await discover({...value,episode:1156})).numbering.seasonEpisode,1)
 await assert.rejects(discover({...value,episode:1157}),{status:404})
})

test('movie lookup has no episode query',async()=>{
 const id='m317'
 const {discover,calls}=setup({...resolved,media_id:id},{id,title:'Movie',
  anilist:{entries:[{...entry,season:null,src_start:1,src_end:1,dst_end:1}]}},
  {results:[{...row,media_id:id,media_episode_ids:[]}],more:false})
 const r=await discover(value)
 assert(r.anime.movie)
 assert.equal(r.releases.length,1)
 assert(!calls[2].url.searchParams.has('episode_ids'))
 await assert.rejects(discover({...value,episode:2}),{status:404})
})

test('cache coalescing, cancellation, age, copy isolation and no-store',async()=>{
 const reply=cache=>Response.json({error:false,data:media},{headers:{'cache-control':cache,age:'5'}})
 const {client,calls,advance}=setup(reply('max-age=15'),reply('no-store'),reply('max-age=60'))
 const abort=new AbortController()
 const a=client.media('s153',{signal:abort.signal}),b=client.media('s153')
 abort.abort()
 await assert.rejects(a,{name:'AbortError'})
 const first=await b
 first.entries.pop()
 advance(9999)
 assert.equal((await client.media('s153')).entries.length,1)
 assert.equal(calls.length,1)
 advance(1)
 await client.media('s153')
 await client.media('s153')
 assert.equal(calls.length,3)
})

test('retry network and server errors once, reject permanent and invalid responses',async()=>{
 for(const problem of [Error('offline'),new Response(null,{status:502})]){
  const {client,calls}=setup(problem,resolved)
  assert.equal(await client.resolve(value.aniId),'s153')
  assert.deepEqual(calls.map(x=>x.time),[10000,11500])
 }
 for(const response of [new Response('<html>'),Response.json({error:true}),new Response(null,{status:403})]){
  const {client,calls}=setup(response)
  await assert.rejects(client.resolve(value.aniId))
  assert.equal(calls.length,1)
 }
 const {client,calls}=setup(Error('offline'),Error('offline'))
 await assert.rejects(client.resolve(value.aniId),{status:502})
 assert.equal(calls.length,2)
})

test('provider-wide cooldown for numeric, date and missing Retry-After',async()=>{
 for(const [status,header,until] of [[429,'20',30000],[503,new Date(30000).toUTCString(),30000],[429,null,70000]]){
  const {client,calls,advance}=setup(new Response(null,{status,headers:header?{'Retry-After':header}:{}}),resolved)
  await assert.rejects(client.resolve(value.aniId),{status,retryAt:until})
  await assert.rejects(client.media('s153'),{status:429,retryAt:until})
  assert.equal(calls.length,1)
  advance(until-10000)
  await client.resolve(value.aniId)
  assert.equal(calls.length,2)
 }
})

if(process.argv.includes('--live'))test('live public nekoBT metadata only',async()=>{
 const d=createNekoBTDiscovery()
 for(const [aniId,episode,season,number] of [[154587,3,1,3],[127720,1,1,12],[21519,1],[21234,1,1,1],[21,1086,22,1]]){
  const r=await d.discover({aniId,episode})
  console.log(r.anime.title,r.numbering.episodeId,r.scanned,r.releases.length)
  assert.equal(r.anime.movie,season===undefined)
  assert.equal(r.numbering.season,season)
  assert.equal(r.numbering.seasonEpisode,number)
  assert(r.releases.length>0)
  assert.equal(new Set(r.releases.map(x=>x.infoHash)).size,r.releases.length)
 }
})
