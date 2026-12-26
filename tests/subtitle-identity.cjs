const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const os=require('node:os')
const path=require('node:path')
const {createEpisodeMapping}=require('../streaming/episode-mapping.cjs')
const {createSubtitleEngine}=require('../streaming/subtitle-engine.cjs')
const {titleMatches}=require('../streaming/subtitle-identity.cjs')
const subdl=require('../streaming/subdl.cjs')
const subsource=require('../streaming/subsource.cjs')
const value={aniId:116566,episode:1}
const raw={mappings:{anilist_id:116566,anidb_id:15437,thetvdb_id:378879,themoviedb_id:'100436',type:'TV'},
 titles:{en:'Akudama Drive'},episodes:{1:{seasonNumber:1,episodeNumber:1,airDate:'2020-10-08'}}}
const imdb='tt12331342'
const resolve=opts=>createEpisodeMapping({sleep:async()=>{},...opts}).subtitleIdentity(value)
test('TVmaze verified redirect, disk reuse across sessions and expiry',async t=>{
 const cacheRoot=await fs.mkdtemp(path.join(os.tmpdir(),'dekoy-id-'))
 t.after(()=>fs.rm(cacheRoot,{recursive:true,force:true}))
 let calls=0,time=0
 const opts={cacheRoot,now:()=>time,request:async url=>{
  if(url.includes('ani.zip'))return Response.json(raw)
  if(url.includes('lookup'))return Response.redirect('https://api.tvmaze.com/shows/50737',301)
  calls++
  return Response.json({externals:{thetvdb:378879,imdb}})
 }}
 for(let i=0;i<2;i++)assert.equal((await resolve(opts)).imdb,imdb)
 assert.equal(calls,1)
 time+=31*86400000
 assert.equal((await resolve(opts)).imdb,imdb)
 assert.equal(calls,2)
})
test('TVmaze refuses foreign redirects and falls back to TMDB with isolated authorization',async()=>{
 const calls=[]
 const result=await resolve({tmdbToken:'fixture',request:async(url,init)=>{
  calls.push([url,init.headers.Authorization])
  if(url.includes('ani.zip'))return Response.json(raw)
  if(url.includes('tvmaze'))return Response.redirect('https://example.org/shows/1')
  return Response.json({id:100436,imdb_id:imdb,tvdb_id:378879})
 }})
 assert.equal(result.imdb,imdb)
 assert.equal(calls.length,3)
 assert.deepEqual(calls[2],['https://api.themoviedb.org/3/tv/100436/external_ids','Bearer fixture'])
 assert(!calls.slice(0,2).some(c=>c[1]))
})
test('movie mapping uses movie namespace and skips TVmaze',async()=>{
 let target
 const id=await resolve({tmdbToken:'fixture',request:async url=>{
  if(url.includes('ani.zip'))return Response.json({...raw,mappings:{...raw.mappings,type:'MOVIE'}})
  target=url
  return Response.json({id:100436,imdb_id:imdb})
 }})
 assert.match(target,/movie\/100436\/external_ids$/)
 assert(id.movie&&id.imdb===imdb)
})
test('conflicting external IDs do not become IMDb matches, title fallback requires year and alias',async()=>{
 const id=await resolve({tmdbToken:'fixture',request:async url=>Response.json(url.includes('ani.zip')?raw:
  {externals:{thetvdb:1,imdb},id:100436,imdb_id:imdb,tvdb_id:2})})
 assert(!id.imdb)
 assert.match(subdl.searchPath(id),/tmdb_id=100436/)
 assert.match(subdl.searchPath({...id,tmdbId:null}),/film_name=Akudama\+Drive/)
 assert.match(subsource.searchPath(id),/searchType=text&q=Akudama%20Drive/)
 assert(titleMatches(id,'Akudama Drive',2020))
 assert(!titleMatches(id,'Akudama Drive',2021))
 assert(!titleMatches(id,'Akudama Drive 2',2020))
 assert(!titleMatches(id,'Akudama Drive',2020,222))
})
test('AnimeTosho can find later attachments with bounded attempts',async()=>{
 for(const [id,hit,count] of [['animetosho',7,7],['animetosho',13,12],['subdl',7,3]]){
  let calls=0
  const engine=createSubtitleEngine([{id,create:()=>({
   search:async()=>Array.from({length:16},(_,i)=>({id:i+1,language:'ar',format:'srt'})),
   download:async()=>++calls===hit?'dialogue':undefined
  })}])
  assert.equal(!!await engine.find(id,{}),count===hit)
  assert.equal(calls,count)
 }
})

test('subtitle matching remains available when AniDB is missing',async()=>{
 const id=await resolve({request:async()=>Response.json({...raw,mappings:{anilist_id:116566,imdb_id:imdb}})})
 assert.equal(id.imdb,imdb)
 assert.equal(id.episode,1)
})
test('unmapped episodes do not request any recovery or get silently renumbered',async()=>{
 let calls=0
 const result=await resolve({request:async()=>{calls++;return Response.json({...raw,episodes:{}})}})
 assert.equal(result,undefined)
 assert.equal(calls,1)
})

test('SubDL title retry accepts a unique season match and rejects ambiguous or contradictory metadata',async()=>{
 const identity={titles:['Example'],name:'Example',year:2020,season:1,episode:1,tmdbId:123}
 const match={name:'Example',year:2020,type:'tv'}
 for(const [results,expected] of [[[match],1],[[match,match],0],[[{...match,tmdb_id:345}],0],[[{...match,year:2010}],0]]){
  const adapter=subdl.subdl.create({apiKey:async()=>'fixture',client:()=>({
   get:async path=>path.includes('tmdb_id=')?{results:[],subtitles:[]}:
    {results,subtitles:[{n_id:'x',language:'AR',season:1,episode:1,name:'Example.S01E01.zip'}]}
  })})
  const rows=await adapter.search({identity},new AbortController().signal)
  assert.equal(rows.length,expected)
 }
})
