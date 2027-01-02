const test=require('node:test')
const assert=require('node:assert/strict')
const {createEpisodeMapping}=require('../streaming/episode-mapping.cjs')

function fixture(overrides={}){
 const data={mappings:{anilist_id:'42',anidb_id:55},episodes:{
  1:{episode:'1',anidbEid:'101',episodeNumber:1,absoluteEpisodeNumber:26},
  2:{episode:2,anidbEid:102,absoluteEpisodeNumber:27},
  S1:{episode:'S1',anidbEid:201,absoluteEpisodeNumber:26}
 },...overrides}
 let calls=0
 const mapper=createEpisodeMapping({sleep:async()=>{},request:async url=>{
  assert.equal(url,'https://api.ani.zip/mappings?anilist_id=42')
  calls++
  return Response.json(data)
 }})
 return {...mapper,calls:()=>calls}
}
const target=episode=>({aniId:42,episode})

test('first-season offsets cannot redirect video or Arabic subtitles to later episodes',async()=>{
 const {matchEpisode}=await import('../streaming/episode-matcher.mjs')
 const {matches}=require('../streaming/subtitle-archive.cjs')
 const {candidates}=require('../streaming/opensubtitles.cjs')
 const episodes={},files=[]
 for(let n=1;n<=79;n++){
  episodes[n]={episode:n,anidbEid:100+n,seasonNumber:1,episodeNumber:n,absoluteEpisodeNumber:n+2}
  files.push({name:'[Erai-raws] Ashita no Joe - '+String(n).padStart(2,'0')+' [1080p CR WEB-DL AVC EAC3][MultiSub].mkv',length:100})
 }
 const m=fixture({episodes,mappings:{anilist_id:42,anidb_id:55,imdb_id:'tt1234567'}})
 for(let n=1;n<=79;n++){
  const ids=await m.mapEpisode(target(n)),sub=await m.subtitleIdentity(target(n))
  assert.equal(ids.absoluteEpisode,null)
  assert.equal(sub.absoluteEpisode,null)
  assert.equal(matchEpisode(files,{...ids,batch:true}),files[n-1])
  assert.equal(matchEpisode(files,{...ids,absoluteEpisode:n+2,batch:true}),files[n-1])
  assert.equal(matchEpisode(files.slice(n),ids),null)
  assert(matches(n+'.srt',sub,true))
  assert(!matches((n+2)+'.srt',sub,true))
  const rows=[n,n+2].map(k=>({lang:'ara',season:1,episode:n,subtitleFileName:'Ashita no Joe - '+k,
   url:'https://subs.strem.io/en/download/subencoding-stremio-utf8/src-api/file/'+k}))
  assert.deepEqual(candidates(rows,sub),[rows[0]])
  const numbered=rows.map((row,i)=>({...row,subtitleFileName:(n+2*i)+'.ara.srt'}))
  assert.deepEqual(candidates(numbered,sub),[numbered[0]])
 }
 assert.equal((await m.mapEpisode(target(3),{numbering:'absolute'})).eid,101)
})

test('later seasons and split cours retain genuine absolute subtitle and video aliases',async()=>{
 const {matches}=require('../streaming/subtitle-archive.cjs')
 for(const [seasonNumber,episodeNumber,absoluteEpisodeNumber] of [[2,1,26],[1,12,12],[21,1,892]]){
  const m=fixture({mappings:{anilist_id:42,anidb_id:55,imdb_id:'tt1234567'},
   episodes:{1:{episode:1,anidbEid:101,seasonNumber,episodeNumber,absoluteEpisodeNumber}}})
  const sub=await m.subtitleIdentity(target(1))
  assert.equal((await m.mapEpisode(target(1))).absoluteEpisode,absoluteEpisodeNumber)
  assert(matches(absoluteEpisodeNumber+'.srt',sub,true))
  assert(matches('S'+seasonNumber+'E'+episodeNumber+'.ass',sub,true))
 }
})

test('one cached anime index serves concurrent requests and explicit numbering modes',async()=>{
 const m=fixture()
 const ac=new AbortController()
 const cancelled=m.mapAnime(42,{signal:ac.signal})
 const anime=m.mapAnime(42)
 const first=m.mapEpisode(target(1))
 ac.abort()
 await assert.rejects(cancelled,{name:'AbortError'})
 assert.deepEqual(await anime,{aniId:42,aid:55})
 assert.deepEqual(await first,{aniId:42,episode:1,aid:55,eid:101,key:'1',absoluteEpisode:26})
 assert.equal((await m.mapEpisode(target('S1'))).eid,201)
 assert.equal((await m.mapEpisode(target(0),{numbering:'zero-based'})).eid,101)
 assert.equal((await m.mapEpisode(target(27),{numbering:'absolute'})).eid,102)
 await assert.rejects(m.mapEpisode(target(26)),{status:404})
 await assert.rejects(m.mapEpisode(target(0)),{status:404})
 assert.equal(m.calls(),1)
})
test('ambiguous absolute numbers, duplicate IDs and inconsistent keys fail closed',async()=>{
 const m=fixture({episodes:{
  0:{episode:'0',anidbEid:100},
  1:{episode:'1',anidbEid:101,absoluteEpisodeNumber:7},
  2:{episode:'2',anidbEid:102,absoluteEpisodeNumber:7},
  3:{episode:'4',anidbEid:103},
  4:{anidbEid:104},5:{anidbEid:104},6:{anidbEid:0}
 }})
 assert.equal((await m.mapEpisode(target(0))).eid,100)
 assert.equal((await m.mapEpisode(target(2))).eid,102)
 await assert.rejects(m.mapEpisode(target(7),{numbering:'absolute'}),{status:409})
 for(const n of [3,4,5])await assert.rejects(m.mapEpisode(target(n)),{status:409})
 await assert.rejects(m.mapEpisode(target(6)),{status:404})
})
test('reject malformed IDs before requesting data',async()=>{
 const m=fixture()
 for(const n of [0,-1,1.5,'42',2147483648])await assert.rejects(m.mapAnime(n),RangeError)
 for(const n of [-1,1.1,'1','S0','S1&aid=2',100001])await assert.rejects(m.mapEpisode(target(n)),RangeError)
 await assert.rejects(m.mapEpisode(target(1),{numbering:'guess'}),RangeError)
 assert.equal(m.calls(),0)
})
test('missing and mismatched anime IDs, missing episodes and invalid tables',async()=>{
 await assert.rejects(fixture({mappings:{anilist_id:43,anidb_id:55}}).mapAnime(42),{status:502})
 await assert.rejects(fixture({mappings:{anilist_id:42}}).mapAnime(42),{status:404})
 await assert.rejects(fixture({episodes:[]}).mapAnime(42),{status:502})
 const m=fixture({episodes:null})
 assert.equal((await m.mapAnime(42)).aid,55)
 await assert.rejects(m.mapEpisode(target(1)),{status:404})
})
if(process.argv.includes('--live'))test('real AniZip mappings and independent ERASED ID verification',async t=>{
 const mapper=createEpisodeMapping()
 for(const [aniId,episode,aid,eid] of [
  [21234,1,11292,174146],[21234,'S1',11292,176071],
  [21,892,69,218399],[20958,1,10944,186176],
  [21519,1,11829,176735],[154587,1,17617,271418],[101922,1,14107,213480]
 ]){
  const [anime,ep]=await Promise.all([mapper.mapAnime(aniId),mapper.mapEpisode({aniId,episode})])
  assert.deepEqual(anime,{aniId,aid})
  assert.equal(ep.aid,aid)
  assert.equal(ep.eid,eid)
  t.diagnostic(JSON.stringify(ep))
 }
 const absolute=await mapper.mapEpisode({aniId:20958,episode:26},{numbering:'absolute'})
 assert.equal(absolute.eid,186176)
 const {aid,eid}=await mapper.mapEpisode({aniId:21234,episode:1})
 const rows=await require('../streaming/animetosho-client.cjs').createClient().episode(eid)
 assert(rows.length&&rows.every(r=>r.anidb_aid===aid&&r.anidb_eid===eid))
 t.diagnostic(rows.length+' AnimeTosho rows confirmed both ERASED IDs')
})
