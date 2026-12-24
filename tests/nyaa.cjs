const test=require('node:test')
const assert=require('node:assert/strict')
const {createNyaaClient,parseRSS}=require('../streaming/nyaa-client.cjs')
const {createNyaaDiscovery}=require('../streaming/nyaa-discovery.cjs')
const {createNyaaResolver}=require('../streaming/nyaa-doh.cjs')

const item=`<item><title>[Group] Alpha &amp; Beta - 03 [1080p]</title>
<guid>https://nyaa.si/view/123</guid><nyaa:categoryId>1_2</nyaa:categoryId>
<nyaa:infoHash>${'A'.repeat(40)}</nyaa:infoHash><nyaa:size>1.5 GiB</nyaa:size>
<nyaa:trusted>Yes</nyaa:trusted><nyaa:seeders>12</nyaa:seeders>
<description><![CDATA[<a href="https://example.org">ignored</a>]]></description></item>`
const feed=items=>'<rss xmlns:nyaa="https://nyaa.si/xmlns/nyaa"><channel>'+items+'</channel></rss>'
function setup(...responses){
 let time=10000
 const calls=[]
 const client=createNyaaClient({now:()=>time,sleep:async ms=>{time+=ms},request:async(url,options)=>{
  calls.push({url,options,time})
  const response=responses.shift()
  if(response instanceof Error)throw response
  return response||new Response(feed(item))
 }})
 return {client,calls,tick:ms=>{time+=ms}}
}

test('strict RSS, numeric metadata, XML entities and invalid items',()=>{
 const {items,scanned}=parseRSS(feed(item+item.replace('1_2','1_4')+item.replace('nyaa.si/view','invalid/view')+
  item.replace('A'.repeat(40),'bad')))
 assert.equal(scanned,4)
 assert.equal(items.length,1)
 const row=items[0]
 assert.equal(row.name,'[Group] Alpha & Beta - 03 [1080p]')
 assert.equal(row.id,123)
 assert.equal(row.infoHash,'a'.repeat(40))
 assert.equal(row.bytes,1.5*1024**3)
 assert.equal(row.seeders,12)
 assert.equal(row.trusted,true)
 assert.equal(row.leechers,null)
 assert.deepEqual(parseRSS(feed('')).items,[])
 for(const xml of ['<html/>','<!DOCTYPE rss>'+feed(item),feed(item).slice(0,-3),
  feed(item.repeat(201)),feed(item.replace('</title>','</title><title>duplicate</title>'))])
  assert.throws(()=>parseRSS(xml))
})
test('encoded fixed origin, coalescing, cancellation, cache isolation, age and expiry',async()=>{
 const {client,calls,tick}=setup(new Response(feed(item),{headers:{'Cache-Control':'max-age=20',Age:'10'}}))
 const abort=new AbortController()
 const a=client.search('A & B',{signal:abort.signal})
 const b=client.search(' A   & B ')
 abort.abort()
 await assert.rejects(a,{name:'AbortError'})
 const r=await b
 r.items.pop()
 tick(9999)
 assert.equal((await client.search('A & B')).items.length,1)
 assert.equal(calls.length,1)
 assert.equal(calls[0].url,'https://nyaa.si/?page=rss&c=1_2&q=A+%26+B')
 tick(1)
 await client.search('A & B')
 assert.equal(calls.length,2)
 assert.throws(()=>client.search('   '))
})
test('network and 5xx retry once, reject invalid XML, no-store, size limit and redirects',async()=>{
 for(const problem of [Error('network'),new Response('',{status:502})]){
  const {client,calls}=setup(problem)
  await client.search('Alpha')
  assert.deepEqual(calls.map(c=>c.time),[10000,12000])
 }
 const {client,calls}=setup(new Response('<html/>'),new Response(feed(item),{headers:{'Cache-Control':'no-store'}}),
  new Response('x'.repeat(4194305)),new Response(null,{status:302}))
 await assert.rejects(client.search('A'),/Invalid Nyaa RSS/)
 await client.search('A')
 await assert.rejects(client.search('A'),/Oversized/)
 await assert.rejects(client.search('A'),{status:302})
 assert.equal(calls.length,4)
})
test('429 and 503 cooldown blocks all new queries until Retry-After',async()=>{
 for(const status of [429,503]){
  const {client,calls,tick}=setup(new Response(null,{status,headers:{'Retry-After':status===429?'30':new Date(40000).toUTCString()}}))
  await assert.rejects(client.search('A'),{status,retryAt:40000})
  await assert.rejects(client.search('B'),{status:429})
  assert.equal(calls.length,1)
  tick(30000)
  await client.search('B')
  assert.equal(calls.length,2)
 }
})
function fixture(names,{titles=['Alpha'],season=1,seasonEpisode=3,absoluteEpisode=3,format='TV'}={}){
 const items=names.map((name,id)=>({id:id+1,name,infoHash:name}))
 const client={search:async()=>({items,scanned:items.length})}
 const mapping={mapEpisode:async value=>({...value,season,seasonEpisode,absoluteEpisode})}
 return createNyaaDiscovery({client,mapping,identity:async()=>({titles,format,date:'2016-06-01'})})
}
test('wrong season, episode, spin-offs, duplicates, special and range boundaries',async()=>{
 const names=['[G] Alpha - 03v2 [1080p].mkv','Alpha S01E03','Alpha - 01-12 [BD]']
 const d=fixture([...names,names[0],'Alpha S2 - 03','Alpha 2nd Season - 03','Alpha S02E03',
  'Alpha S01E03.5','Alpha - 04 [03F3DCCA]','Alpha Next - 03','Not Alpha - 03','Alpha 03 OVA',
  'Alpha 04-12','Alpha 03 & 05','Alpha S01E03E04','Alpha - 030','Alpha 03.5','Alpha 03 trailer'])
 const result=await d.discover({aniId:20,episode:3})
 assert.deepEqual(result.releases.map(r=>r.name),names)
 assert.equal(result.releases[2].batch,true)
 await assert.rejects(d.discover({aniId:0,episode:1}),RangeError)
})
test('cour-local, absolute and explicit season numbering, movie year and sequels',async()=>{
 const valid=['Alpha Part 2 - 01','Alpha S01E12','Alpha - 12']
 const d=fixture([...valid,'Alpha - 01','Alpha S01E01','Alpha Part 1 - 01','Alpha S02E12'],
  {titles:['Alpha Part 2'],seasonEpisode:12,absoluteEpisode:12})
 assert.deepEqual((await d.discover({aniId:20,episode:1})).releases.map(r=>r.name),valid)
 const m=fixture(['Alpha (2016) [BD]','Alpha (2020)','Alpha 2','Alpha S01E01'],{format:'MOVIE'})
 assert.deepEqual((await m.discover({aniId:20,episode:1})).releases.map(r=>r.name),['Alpha (2016) [BD]'])
})

if(process.argv.includes('--live'))test('live RSS via DoH, AniList identity and AniZip episode mapping',async()=>{
 const dns=createNyaaResolver()
 let lookups=0
 const client=createNyaaClient({resolver:{lookup(name,opts,cb){
  assert.equal(name,'nyaa.si')
  lookups++
  dns.lookup(name,opts,cb)
 }}})
 const d=createNyaaDiscovery({client})
 for(const [aniId,episode] of [[154587,3],[21519,1],[127720,1]]){
  const r=await d.discover({aniId,episode})
  console.log(r.anime.title,r.scanned,r.releases.length)
  assert(r.releases.length>0)
  assert.equal(new Set(r.releases.map(x=>x.infoHash)).size,r.releases.length)
  if(aniId===154587)assert(!r.releases.some(x=>/S02|S2 |2nd Season/i.test(x.name)))
  if(aniId===127720)assert.equal(r.numbering.seasonEpisode,12)
 }
 assert(lookups>=3)
})
