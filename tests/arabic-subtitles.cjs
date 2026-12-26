const test=require('node:test')
const assert=require('node:assert/strict')
const {readFile,access}=require('node:fs/promises')
const {join}=require('node:path')
const {tmpdir}=require('node:os')
const {createArabicDiscovery,cleanSrt,subtitleSession}=require('../streaming/arabic-subtitles.cjs')
const value={aniId:42,episode:1}
const url='https://subs5.strem.io/en/download/subencoding-stremio-utf8/src-api/file/'
const row={lang:'ara',season:2,episode:5,url:url+1}
const text='1\n00:00:01,000 --> 00:00:04,000\n<b>\u0645\u0631\u062d\u0628\u0627 \u0628\u0643\u0645 \u0641\u064a \u0627\u0644\u062d\u0644\u0642\u0629</b>\n\n2\n00:00:05,000 --> 00:00:07,000\n{\\an8}\u0647\u0630\u0647 \u0647\u064a \u0627\u0644\u062a\u0631\u062c\u0645\u0629 \u0627\u0644\u0639\u0631\u0628\u064a\u0629\n'
function fixture(rows,{movie=false,imdb='tt1234567',conflict=false}={}){
 const calls=[]
 const find=createArabicDiscovery({keys:{get:async()=>undefined},sleep:async()=>{},request:async(path,options)=>{
  if(path.startsWith('https://feed.animetosho.net/json?eid='))return Response.json([])
  calls.push(path)
  assert.equal(options.redirect,'error')
  if(path.startsWith('https://api.ani.zip/'))return Response.json({
   mappings:{anilist_id:42,anidb_id:2,imdb_id:imdb,type:movie?'MOVIE':'TV'},
   episodes:{1:{episode:conflict?2:1,anidbEid:10,seasonNumber:2,episodeNumber:5}}})
  if(path.startsWith('https://opensubtitles-v3.strem.io/'))return Response.json({subtitles:rows})
  return new Response(path===url+2?'Bad subtitle':text)
 }})
 return {calls,search:()=>find(value,'Group',new AbortController().signal)}
}
test('exact episode, Arabic only, trusted host, release preference, retry next file and cache',async()=>{
 const {calls,search}=fixture([{...row,season:1},{...row,episode:1},{...row,lang:'eng'},
  {...row,url:'https://example.org/file/1'},{...row,subtitleFileName:'Signs Only.srt'},
  row,{...row,url:url+2,releaseGroup:'GROUP'}].map((r,i)=>i<3||i===4?{...r,url:url+(i+10)}:r))
 assert.equal(await search(),cleanSrt(text))
 assert.equal(await search(),cleanSrt(text))
 assert.deepEqual(calls.slice(1),['https://opensubtitles-v3.strem.io/subtitles/series/tt1234567:2:5.json',url+2,url+1])
})
test('skip invalid identity, conflicting episodes and missing Arabic',async()=>{
 for(const options of [{imdb:'tt1234567/other'},{conflict:true}]){
  const {calls,search}=fixture([row],options)
  assert.equal(await search(),undefined)
  assert.equal(calls.length,1)
 }
 assert.equal(await fixture([]).search(),undefined)
})
test('movie lookup excludes series tracks',async()=>{
 const {calls,search}=fixture([row,{...row,season:0,episode:0,url:url+3}],{movie:true})
 assert(await search())
 assert.equal(calls[1],'https://opensubtitles-v3.strem.io/subtitles/movie/tt1234567.json')
 assert.equal(calls[2],url+3)
})
test('plain Arabic cues, encoding recovery, timing preservation and invalid input',()=>{
 const cleaned=cleanSrt(text)
 assert.match(cleaned,/\u0645\u0631\u062d\u0628\u0627/)
 assert.match(cleaned,/00:00:05,000 --> 00:00:07,000/)
 assert.doesNotMatch(cleaned,/[<{}]/)
 assert.equal(cleanSrt(Buffer.from(text).toString('latin1')),cleaned)
 for(const invalid of ['<html>no</html>',text.replace(/[\u0621-\u064a]/g,'x'),text.replaceAll('-->','---'),text+'\0'])
  assert.equal(cleanSrt(invalid),undefined)
})
test('one private file per playback, removed on close',async()=>{
 let notify,count=0
 const ready=new Promise(resolve=>{notify=resolve})
 const session=subtitleSession(value,'',notify,async()=>{count++;return text})
 session.request()
 session.request()
 const line=await ready
 const token=line.match(/^arabic ([a-f0-9]{32})\n$/)[1]
 const file=join(tmpdir(),'dekoy-'+token+'.ar.srt')
 try{assert.equal(await readFile(file,'utf8'),text)}finally{await session.close()}
 assert.equal(count,1)
 await assert.rejects(access(file),{code:'ENOENT'})
})
test('cancellation and provider failure never attach or interrupt playback',async()=>{
 let sent=false
 for(const lookup of [async()=>text,async()=>{throw Error('offline')}]){
  const session=subtitleSession(value,'',()=>{sent=true},lookup)
  session.request()
  await session.close()
 }
 assert.equal(sent,false)
})

const {candidates}=require('../streaming/arabic-subtitles.cjs')
const identity={season:2,episode:1,absoluteEpisode:25,titles:['Jujutsu Kaisen (2023)','JJK S2']}
function sub(id,name,extra={}){
 return {...row,episode:1,url:url+(id+1),subtitleFileName:name,...extra}
}
test('reject conflicting anime, season, episode and range even with matching release group',()=>{
 for(const name of ['Other.Anime.S02E01','Jujutsu.Kaisen.S01E01','Jujutsu.Kaisen.S02E02',
  'Jujutsu.Kaisen.S02E01-E02','Jujutsu Kaisen - 26','Jujutsu.Kaisen.2x02','S02E01E02',
  'Jujutsu.Kaisen.Season.2.Episode.2','Jujutsu.Kaisen.S02E01.Forced']){
  assert.deepEqual(candidates([sub(1,name,{releaseGroup:'ABC'})],identity,'ABC'),[],name)
 }
})
test('explicit mapped season and absolute anime numbering, alternate names and duplicate URLs',()=>{
 const rows=['Jujutsu.Kaisen.S02E01','Jujutsu Kaisen - 025','JJK.2x01'].map((name,i)=>sub(i,name))
 const result=candidates([...rows,rows[1]],identity)
 assert.equal(result.length,3)
 assert(result.every(r=>rows.includes(r)))
})
test('CRC tag, source, resolution, codec and group affect ranking without altering metadata',()=>{
 const video={name:'[Test] Jujutsu.Kaisen.S02E01.1080p.WEB-DL.x265.[AABB1234].mkv',group:'Test'}
 const rows=['BluRay.1080p.x265','WEB-DL.720p.x264','WEB-DL.1080p.x264','WEB-DL.1080p.HEVC',
  'WEB-DL.720p','[aabb1234]'].map((name,i)=>sub(i,'Jujutsu.Kaisen.S02E01.'+name,i===4?{releaseGroup:'TEST'}:{}))
 assert.deepEqual(candidates(rows,identity,video),rows.slice().reverse())
})
test('movie aliases rank correctly and exclude episode labels and unrelated releases',()=>{
 const movie={movie:true,titles:['Your Name.','Kimi no Na wa']}
 const rows=['Other.Movie.2016','Your.Name.S01E01','Kimi.No.Na.Wa.2016.BRRip.720p','Your.Name.2016.1080p.BluRay']
  .map((name,i)=>sub(i,name,{season:0,episode:0}))
 assert.deepEqual(candidates(rows,movie,{name:'Film.BluRay.1080p'}),[rows[3],rows[2]])
})
