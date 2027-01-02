const test=require('node:test')
const assert=require('node:assert/strict')
const {setTimeout:delay}=require('node:timers/promises')
const {createArabicSearch,mergeTracks}=require('../streaming/arabic-subtitles.cjs')
const {text,zip}=require('./subtitle-zip-fixture.cjs')
const value={aniId:42,episode:1}
const mapping=()=>Response.json({mappings:{anilist_id:42,anidb_id:20,imdb_id:'tt1234567',type:'TV'},
 episodes:{1:{episode:1,anidbEid:30,seasonNumber:1,episodeNumber:1}}})
const open='https://subs5.strem.io/en/download/subencoding-stremio-utf8/src-api/file/1'
const listing=()=>Response.json({subtitles:[{lang:'ara',season:1,episode:1,url:open}]})
const noKey={get:async()=>undefined}
test('verified standalone series resolves the same episode across three numbering schemes',async()=>{
 const {extract,matches}=require('../streaming/subtitle-archive.cjs')
 const {createEpisodeMapping}=require('../streaming/episode-mapping.cjs')
 const title='Bleach: Thousand-Year Blood War'
 const target={aniId:185874,episode:1}
 const show={id:80375,type:'Animation',name:title,externals:{imdb:'tt14986406'}}
 const hit={season:4,number:1,name:'God of Thunder',airdate:'2026-07-25'}
 const episodes=Array.from({length:40},(_,i)=>({season:1,number:i+1}))
 let listing=[hit],requested=[],downloads=0,series=[show]
 const opts={keys:{get:async()=> 'fixture'},sleep:async()=>{},request:async raw=>{
  const {hostname,pathname,searchParams:q}=new URL(raw)
  if(hostname==='api.ani.zip')return Response.json({mappings:{anilist_id:185874,imdb_id:'tt0434665'},
   titles:{en:title+' - The Calamity'},episodes:{1:{seasonNumber:17,episodeNumber:41,absoluteEpisodeNumber:407,
    airDate:hit.airdate,title:{en:'GOD OF THUNDER'}}}})
  if(hostname==='api.tvmaze.com'){
   if(pathname==='/search/shows')return Response.json(q.get('q')===title?series.map(show=>({show})):[])
   return Response.json([...episodes,...listing])
  }
  assert.equal(hostname,'sub.wyzie.io')
  if(pathname==='/search'){
   requested.push([q.get('id'),q.get('season'),q.get('episode')])
   if(q.get('season')!=='4')return new Response(null,{status:404})
   return Response.json(['42 (408)','41 (408)','41 (407)'].map((label,i)=>({
    fileName:'[Group] Bleach - Sennen Kessen-hen - '+label+'.ass',language:'ar',format:'ssa',
    url:'https://sub.wyzie.io/c/test/'+i+'?tok=fixture'})))
  }
  downloads++
  assert.equal(pathname,'/c/test/2')
  return new Response(text)
 }}
 const run=()=>createArabicSearch(opts)(target,{},undefined,['wyzie'])
 assert.equal((await run())[0].text,text)
 assert.deepEqual(requested,[['tt0434665','17','41'],['tt14986406','4','1']])
 let lookup
 await createEpisodeMapping(opts).subtitleIdentity(target,undefined,fn=>{lookup=fn})
 const [local,continuous]=await lookup()
 assert.equal(continuous.episode,41)
 for(const label of ['Bleach TYBW S04E01','Bleach S04E041','Bleach S01E41','Bleach - 41 (407)'])
  assert(matches(label,local,true),label)
 for(const label of ['Bleach S04E02','Bleach S01E01','Bleach S04E01-E02','Bleach - 42 (407)','Bleach - 41 (408)'])
  assert(!matches(label,local,true),label)
 const signal=new AbortController().signal
 assert.equal(await extract(zip(['Season 3/01.srt','Season 4/01.srt']),local,true,signal),text)
 assert.equal(await extract(zip(['Season 3/01.srt']),local,true,signal),undefined)
 assert.equal(await extract(zip(['S04E01.srt','S04E041.srt']),local,true,signal),undefined)
 for(const variants of [[{...hit,name:'Different'}],[{...hit,airdate:'2025-07-25'}],[hit,hit]]){
  listing=variants
  assert.deepEqual(await run(),[])
 }
 listing=[hit]
 series=[show,show]
 assert.deepEqual(await run(),[])
 assert.equal(downloads,1)
})
test('five parallel searches, one mapping, one failed source and duplicate timed translations',async()=>{
 const started=new Set()
 let release,lookups=0
 const barrier=new Promise(resolve=>{release=resolve})
 const timeout=setTimeout(release,2500)
 const search=createArabicSearch({sleep:async()=>{},keys:{get:async id=>id},request:async(raw,{signal})=>{
  const {hostname:host,pathname:p}=new URL(raw)
  if(host==='api.ani.zip'){lookups++;return mapping()}
  started.add(host)
  if(started.size===5)release()
  await barrier
  signal.throwIfAborted()
  if(host==='feed.animetosho.net')return new Response(null,{status:429})
  if(host==='opensubtitles-v3.strem.io')return listing()
  if(raw===open)return new Response(text)
  if(host==='api.subdl.com'){
   if(p.endsWith('/search'))return Response.json({status:true,results:[{imdb_id:'tt1234567',type:'tv'}],
    subtitles:[{language:'AR',season:1,episode:1,n_id:'1'}]})
   await delay(15)
   return new Response(zip(['S01E01.srt']))
  }
  if(host==='api.subsource.net'){
   if(p.endsWith('/search'))return Response.json({success:true,data:[{movieId:1,imdbId:'tt1234567',type:'tvseries',season:1}]})
   if(p.endsWith('/subtitles'))return Response.json({success:true,data:[{movieId:1,subtitleId:1,language:'arabic',files:1}]})
   return new Response(zip(['S01E01.srt'],text.replace('01,000','01,500')))
  }
  if(host==='sub.wyzie.io'&&p==='/search')return Response.json([{url:'https://sub.wyzie.io/c/test/id/1?tok=x',release:'[ExampleGroup] Example.S01E01',language:'ar',format:'srt'}])
  if(host==='sub.wyzie.io')return new Response(text.replace('مرحبا بكم','مرحبا\nبكم'))
  throw Error('Unexpected provider')
 }})
 // A sequential implementation cannot pass this barrier.
 const tracks=await search(value,{},AbortSignal.timeout(2000)).finally(()=>clearTimeout(timeout))
 assert.equal(lookups,1)
 assert.deepEqual(tracks.map(t=>t.providers),[['subdl','wyzie','opensubtitles'],['subsource']])
 assert.equal(tracks[0].text,text)
 const matched=await search(value,{name:'[ExampleGroup] Example.S01E01.mkv'})
 assert.equal(matched[0].provider,'wyzie')
 assert(matched[0].score>matched[1].score)
 assert.deepEqual(matched[0].providers,['wyzie','subdl','opensubtitles'])
})
test('merge ignores numbering, whitespace and line endings but preserves different translations and cuts',()=>{
 const track=(provider,text)=>({provider,text})
 const results=mergeTracks([track('a',text),track('b',text.replace(/^1/,'99').replaceAll('\n','\r\n')),
  track('c',text.replace('مرحبا','أهلا')),track('d',text.replace('02,000','02,500'))])
 assert.deepEqual(results.map(r=>r.providers),[['a','b'],['c'],['d']])
})
test('slow providers are cancelled after a usable result, without losing the completed subtitle',async()=>{
 let stalled
 const search=createArabicSearch({keys:noKey,mergeWindowMs:15,sleep:async()=>{},request:async(url,{signal})=>{
  if(url.includes('api.ani.zip'))return mapping()
  if(url.includes('feed.animetosho.net')){stalled=signal;await delay(1000,null,{signal})}
  if(url===open)return new Response(text)
  return listing()
 }})
 const tracks=await search(value)
 assert.equal(tracks[0].provider,'opensubtitles')
 assert(stalled.aborted)
})
test('caller cancellation discards a pending merge',async()=>{
 const controller=new AbortController()
 const search=createArabicSearch({keys:noKey,sleep:async()=>{},request:async(url,{signal})=>{
  if(url.includes('api.ani.zip'))return mapping()
  if(url.includes('feed.animetosho.net'))await delay(1000,null,{signal})
  if(url===open){setTimeout(()=>controller.abort(),15);return new Response(text)}
  return listing()
 }})
 await assert.rejects(search(value,{},controller.signal),{name:'AbortError'})
})
