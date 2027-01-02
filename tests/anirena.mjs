import test from 'node:test'
import assert from 'node:assert/strict'
import bencode from '../streaming/node_modules/bencode/index.js'
import {createAniRenaClient,parseFeed,parseMetadata} from '../streaming/anirena-client.cjs'
import {createAniRenaDiscovery} from '../streaming/anirena-discovery.cjs'
import {createMultiProvider} from '../streaming/multi-provider.cjs'
import {feed,id,fixtureProvider} from './anirena-fixture.mjs'

test('a capped title search retries with the mapped number and checks the exact file',async()=>{
 const calls=[]
 const provider=createAniRenaDiscovery({identity:async()=>({titles:['Bench'],format:'TV'}),
  mapping:{mapEpisode:async()=>({...value,season:2,seasonEpisode:1,absoluteEpisode:13})},
  client:{search:async q=>{
   calls.push(q)
   return q==='Bench'?{items:[],scanned:250}:{items:[{id,name:'Bench 13~24'}],scanned:1}
  },metadata:async()=>({infoHash:'c'.repeat(40),files:[13,14].map(n=>({name:'Bench_Capitulo_'+n+'.mp4',length:n}))})}})
 assert.equal((await provider.discover(value)).releases[0].bytes,13)
 assert.deepEqual(calls,['Bench','Bench 13'])
})

test('metadata budget stops the 21st request, then recovers',async()=>{
 let now=0,count=0
 const client=createAniRenaClient({now:()=>now,sleep:async()=>{},request:async()=>{count++;return new Response(encode(v1))}})
 const read=i=>client.metadata(id.slice(0,-2)+String(i).padStart(2,'0'))
 for(let i=0;i<20;i++)await read(i)
 await assert.rejects(read(20),{status:429})
 assert.equal(count,20)
 now=60001
 await read(20)
 assert.equal(count,21)
})

const name='Bench.S01E01.mp4',value={aniId:42,episode:1}
const encode=info=>Buffer.from(bencode.encode({info}))
const v1={name,length:10,'piece length':16384,pieces:Buffer.alloc(20,1)}
test('public RSS and torrent metadata only, cache and cooldown shared across lookups',async()=>{
 let calls=0
 const client=createAniRenaClient({sleep:async()=>{},request:async(url,init)=>{
  calls++
  assert.equal(init.redirect,'error')
  assert.deepEqual(Object.keys(init.headers),['Accept'])
  if(url.endsWith('.torrent'))return new Response(encode(v1))
  if(url.endsWith('q=Bench%20A'))return new Response(feed(name))
  return new Response(null,{status:429,headers:{'Retry-After':'60'}})
 }})
 for(let i=0;i<2;i++){
  assert.equal((await client.search('Bench A')).items[0].id,id)
  assert.equal((await client.metadata(id)).files[0].name,name)
 }
 await assert.rejects(client.search('B'),{status:429})
 await assert.rejects(client.metadata(id.replace(/^0/,'1')),{status:429})
 assert.equal(calls,3)
 assert.throws(()=>client.metadata('../'),RangeError)
 assert.equal(parseFeed(feed(name).replace('/torrents/','/other/')).items.length,0)
 assert.throws(()=>parseFeed('<!DOCTYPE rss>'+feed(name)))
})
test('v1 and hybrid v1 data accepted, private, malformed and v2-only rejected',async()=>{
 const v2={name,'meta version':2,'piece length':16384,'file tree':{[name]:{'':{length:10,'pieces root':Buffer.alloc(32,1)}}}}
 for(const info of [v1,{...v1,...v2}])assert.match((await parseMetadata(encode(info))).infoHash,/^[a-f0-9]{40}$/)
 for(const info of [v2,{...v1,private:1},{...v1,pieces:Buffer.alloc(0)}])await assert.rejects(parseMetadata(encode(info)))
 assert.equal((await fixtureProvider({name,torrentFile:encode(v1)}).discover(value)).releases.length,1)
})
function adapter(names,files,ids={},movie=false){
 const calls=[]
 const provider=createAniRenaDiscovery({identity:async()=>({titles:['Bench'],format:movie?'MOVIE':'TV'}),
  mapping:{mapEpisode:async()=>({...value,season:1,seasonEpisode:1,...ids})},
  client:{search:async()=>({items:names.map((name,id)=>({name,id})),scanned:names.length}),
   metadata:async id=>{
    calls.push(id)
    return {infoHash:String(id+1).repeat(40),files:files.map(name=>({name,length:100}))}
   }}})
 return {provider,calls}
}
test('prefers requested resolution, caps downloads and rejects conflicting episode metadata',async()=>{
 const a=adapter(['Bench S02E01','Bench 02','Bench OVA 01','Bench Side Story 01','Bench 01 [720p]','Bench 01 [480p]','Bench 01 [1080p]'],[name])
 assert.equal((await a.provider.discover(value,{resolution:1080})).releases.length,2)
 assert.deepEqual(a.calls,[6,4])
 assert.equal((await adapter(['Bench 01'],['Bench 03.mkv']).provider.discover(value)).releases.length,0)
 assert.equal((await adapter(['Bench 01'],['Other 01.mkv']).provider.discover(value)).releases.length,0)
})
test('season batches, mapped absolute numbering and movies',async()=>{
 const pack=adapter(['Bench 01-12'],['01.mkv','02.mkv'])
 assert.equal((await pack.provider.discover(value)).releases[0].batch,true)
 const abs=adapter(['Bench 13'],['Bench 13.mkv'],{season:2,absoluteEpisode:13})
 assert.equal((await abs.provider.discover(value)).releases.length,1)
 const film=adapter(['Bench [1080p]'],['Bench.mkv'],{},true)
 assert.equal((await film.provider.discover(value)).releases.length,1)
})
test('fast originals do not block on AniRena, late releases remain available and failures are isolated',async()=>{
 const ok={discover:async()=>({releases:[{id:1,infoHash:'a'.repeat(40),name}]})}
 const gate=Promise.withResolvers()
 const service=createMultiProvider({nyaa:ok,anirena:{discover:()=>gate.promise}})
 const result=await service.discover(value,{opportunistic:true})
 assert.equal(result.total,1)
 gate.resolve({releases:[{id,infoHash:'b'.repeat(40),name}]})
 assert.equal((await result.late).releases[0].provider,'anirena')
 const fail={discover:async()=>{throw Object.assign(Error(),{status:429})}}
 const degraded=await createMultiProvider({nyaa:ok,anirena:fail}).discover(value)
 assert.equal(degraded.providers.anirena.status,429)
 assert.equal(degraded.total,1)
 assert.equal((await createMultiProvider({nyaa:fail,anirena:ok}).discover(value)).releases[0].provider,'anirena')
})
