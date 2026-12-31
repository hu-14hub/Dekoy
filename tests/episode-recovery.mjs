import test from 'node:test'
import assert from 'node:assert/strict'
import {createEpisodeMapping} from '../streaming/episode-mapping.cjs'
import {createMultiProvider} from '../streaming/multi-provider.cjs'
import {createAnimeToshoDiscovery} from '../streaming/animetosho-discovery.cjs'
import {matchEpisode} from '../streaming/episode-matcher.mjs'

const value={aniId:123,episode:1}
const fixture=(episodes,titles={en:'Example Show'})=>createEpisodeMapping({
 request:async url=>Response.json({mappings:{anilist_id:Number(new URL(url).searchParams.get('anilist_id')),anidb_id:88},episodes,titles})
})
const row={id:42,title:'Example Show S01',anidb_aid:88,anidb_eid:null,num_files:12,status:'complete',info_hash:'b'.repeat(40)}
const empty={discover:async()=>({anime:{aniId:123},scanned:0,releases:[]})}
const select=(names,opts)=>matchEpisode(names.map((name,index)=>({name,index,length:42})),{episode:1,...opts})?.index

test('movie identity survives missing indexer flags and prevents season fallback',async()=>{
 const mapping=createEpisodeMapping({request:async()=>Response.json({
  mappings:{anilist_id:123,anidb_id:88,type:'MOVIE'},episodes:{1:{anidbEid:12}}
 })})
 const client={episode:async()=>[{...row,title:'A Silent Voice',anidb_eid:12}]}
 const tsukihime={discover:async()=>({anime:{aniId:123,movie:false},releases:[]})}
 const discovery=createMultiProvider({tsukihime,animetosho:createAnimeToshoDiscovery({mapping,client})})
 const result=await discovery.discover(value)
 assert.equal(result.anime.movie,true)
 assert.equal(result.expanded,false)
 assert.equal((await discovery.discover(value,{enabled:['tsukihime'],movie:true})).anime.movie,true)
 const film='Koe no Katachi 1080p FLAC 2.0.mkv'
 assert.equal(select([film,'Trailer.mp4'],result.anime),0)
 assert.equal(select([film,'Other.mkv'],result.anime),undefined)
 assert.equal(select(['Film E02 DD5.1.mp4'],result.anime),undefined)
 assert.equal(select([film],{movie:false}),undefined)
})

test('batch recovery verifies anime ID and title, excludes other seasons and duplicate hashes',async()=>{
 const mapping=fixture({1:{anidbEid:12,seasonNumber:1,episodeNumber:1}})
 const client={episode:async()=>[],anime:async()=>[
  row,row,{...row,anidb_aid:77,info_hash:'a'.repeat(40)},
  ...['Wrong Series','Example Show S02','Example Show ED','Example Show OVA'].map((title,i)=>({...row,title,info_hash:String(i+1).repeat(40)}))
 ]}
 const result=await createMultiProvider({tsukihime:empty,animetosho:createAnimeToshoDiscovery({mapping,client})}).discover(value)
 assert.equal(result.total,1)
 assert.equal(result.releases[0].batch,true)
})
test('only a unique matching parent special with a matching date and filename is usable',async()=>{
 const entry={title:{en:'Example: Extra Story'},airDate:'2024-01-01',anidbEid:99}
 const media={parent:21,date:entry.airDate,titles:['Example Extra Story']}
 const map=fixture({S44:entry})
 const ids=await map.parentSpecial(media)
 assert.equal(ids.eid,99)
 await assert.rejects(map.parentSpecial({...media,date:'2024-02-02'}))
 await assert.rejects(fixture({S44:entry,S45:{...entry,anidbEid:100}}).parentSpecial(media))
 assert.equal(select(['Example Movie.mkv','Example.Extra.Story.1080p.mkv'],ids),1)
 assert.equal(select(['Example Extra Story trailer.mkv'],ids),undefined)
})
test('season zero prologue is distinct from the first regular episode',async()=>{
 const m=fixture({1:{anidbEid:11,seasonNumber:0,title:{en:'Episode 00: Prologue'}},2:{anidbEid:12,seasonNumber:1,episodeNumber:1}})
 for(const episode of [0,1]){
  const ids=await m.mapEpisode({...value,episode})
  assert.equal(ids.eid,11+episode)
  assert.equal(select(['Show - 00.mkv','Show - 01.mkv'],ids),episode)
 }
})
test('split season aliases, conflicts and ambiguous files',()=>{
 const split={season:3,seasonEpisode:13,absoluteEpisode:50}
 for(const name of ['Show S3-P2 (2019) - 01.mkv','Show (Season 3 Part 2) - 50.mkv','Show S03E13.mkv'])assert.equal(select([name],split),0)
 assert.equal(select(['Show S03E01.mkv','Show S02E13.mkv'],split),undefined)
 assert.equal(select(['Show - 01.mkv','Show - 50.mkv'],{...split,batch:true}),1)
 assert.equal(select(['Show S03E13.mkv','Show S03E13v2.mkv'],split),undefined)
})
test('empty indexer file lists fall back to the same hash at the second provider or torrent metadata',async()=>{
 const mapping=fixture({1:{anidbEid:12}})
 const tsukihime={discover:async()=>({releases:[{id:5,infoHash:row.info_hash,name:row.title}]}),files:async()=>[]}
 const client={episode:async()=>[{...row,anidb_eid:12}],anime:async()=>[],
  torrent:async()=>({...row,files:[{filename:'Show - 01.mkv',size:42}]})}
 const service=createMultiProvider({tsukihime,animetosho:createAnimeToshoDiscovery({mapping,client})})
 assert.equal((await service.discover(value)).releases[0].fileMatch,true)
 client.torrent=async()=>({...row,info_hash:'a'.repeat(40),files:[{filename:'Show - 01.mkv',size:42}]})
 const result=await service.discover(value)
 assert.equal(result.total,1)
 assert.equal(result.releases[0].fileMatch,undefined)
})

test('a timed out episode feed can still recover via the series feed without ignoring cancellation',async()=>{
 const mapping=fixture({1:{anidbEid:12}})
 const client={episode:async()=>{throw Object.assign(Error('timeout'),{status:504})},
  anime:async(aid,{signal})=>{
   signal.throwIfAborted()
   assert.equal(aid,88)
   return [row]
  }}
 const service=createMultiProvider({tsukihime:empty,animetosho:createAnimeToshoDiscovery({mapping,client})})
 const result=await service.discover(value)
 assert.equal(result.providers.animetosho.status,504)
 assert.equal(result.providers.animetosho.batches,1)
 assert.equal(result.total,1)
 const controller=new AbortController()
 client.anime=async(aid,{signal})=>{controller.abort();signal.throwIfAborted()}
 await assert.rejects(service.discover(value,{signal:controller.signal}),{name:'AbortError'})
})

test('do not request the batch feed while rate limited',async()=>{
 let calls=0
 const client={episode:async()=>{throw Object.assign(Error('cooldown'),{status:429})},
  anime:async()=>{calls++;return [row]}}
 const mapping=fixture({1:{anidbEid:12}})
 const service=createMultiProvider({tsukihime:empty,animetosho:createAnimeToshoDiscovery({mapping,client})})
 const result=await service.discover(value)
 assert.equal(result.providers.animetosho.status,429)
 assert.equal(calls,0)
})

test('parent lookup refuses a movie belonging to another release even on the same special feed',async()=>{
 const mapping={mapEpisode:async()=>{throw Object.assign(Error('missing'),{status:404})},
  parentSpecial:async()=>({aid:88,eid:19,specialTitles:['Example Fan Letter']})}
 const identity=async()=>({parent:12,format:'SPECIAL',count:1})
 const client={episode:async()=>[{...row,anidb_eid:19,title:'Example Movie 2019'}]}
 const service=createMultiProvider({tsukihime:empty,animetosho:createAnimeToshoDiscovery({mapping,identity,client})})
 assert.equal((await service.discover(value)).total,0)
})
