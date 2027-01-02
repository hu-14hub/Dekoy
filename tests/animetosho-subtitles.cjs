const test=require('node:test')
const assert=require('node:assert/strict')
const {createArabicDiscovery}=require('../streaming/arabic-subtitles.cjs')
const {createSubtitleEngine}=require('../streaming/subtitle-engine.cjs')
const {animeTosho}=require('../streaming/animetosho-subtitles.cjs')
const {convert,unpack,videoFile}=require('../streaming/animetosho-subtitles.cjs')
const ids={aid:20,eid:30,episode:1,season:2,seasonEpisode:5,absoluteEpisode:25}
const video={aniId:42,episode:1}
const storage='https://storage.animetosho.net/attachments/001bf/8c3.xz?filename=track.ara.ass.xz'
const track={type:'subtitle',info:{language_code:'ara',name:'Arabic',format:'ASS'},url:storage}
const file={size:10,filename:'Show S02E05.mkv',attachments:[track]}
const row={id:7,title:'[Group] Show S02E05',anidb_aid:20,anidb_eid:30,status:'unknown',info_hash:'a'.repeat(40)}
const xz=Buffer.from('/Td6WFoAAATm1rRGAgAhARYAAAB0L+Wj4ACBACpdABiCglwMZizdwI10n2AfLLohpxkLgdOxwOXasuSceiHDE6U27YBYGadAAAAAAJvJ2+yiaekfAAFGggEAAAA7uc5pscRn+wIAAAAABFla','base64')
test('alternate series attachment still requires the exact episode and AniDB identity',async()=>{
 const label='Show.S01E46.1080p.Shahid.WEB-DL'
 const query={ids:{...ids,episode:6,season:17,seasonEpisode:46,absoluteEpisode:412},
  alternateSeries:async()=>[{season:4,episode:6},{season:1,episode:46,titles:['Show']}]}
 for(const [filename,eid,expected] of [[label+'.mkv',30,true],['Show.S01E47.mkv',30,false],[label+'.mkv',31,false]]){
  const listing={...row,title:label}
  const engine=createSubtitleEngine([animeTosho],{sleep:async()=>{},request:async url=>{
   if(url.includes('?eid='))return Response.json([...Array.from({length:13},(_,i)=>({...row,id:100+i})),listing])
   if(url===storage)return new Response(xz)
   const id=Number(new URL(url).searchParams.get('id'))
   return Response.json({...listing,id,anidb_eid:eid,files:[{...file,filename,torrent_id:id}]})
  }})
  const track=await engine.find('animetosho',query,{smart:true})
  assert.equal(!!track,expected)
  assert.equal(query.ids.season,17)
 }
})
function fixture({rows=[row],files=[file],detail={},status=200,imdb,bytes=xz}={}){
 const calls=[]
 const find=createArabicDiscovery({keys:{get:async()=>undefined},includeProvider:true,sleep:async()=>{},request:async(url,{redirect})=>{
  calls.push(url)
  assert.equal(redirect,'error')
  if(url.startsWith('https://api.ani.zip/'))return Response.json({
   mappings:{anilist_id:42,anidb_id:20,imdb_id:imdb},
   episodes:{1:{anidbEid:30,seasonNumber:2,episodeNumber:5}}})
  if(url==='https://feed.animetosho.net/json?eid=30&limit=100')return Response.json(rows,{status})
  if(url.includes('?show=torrent&id=')){
   const id=Number(new URL(url).searchParams.get('id'))
   return Response.json({...rows.find(r=>r.id===id),files:files.map(f=>({...f,torrent_id:id})),...detail})
  }
  if(url===storage)return new Response(bytes)
  if(url.startsWith('https://opensubtitles-v3.strem.io/'))return Response.json({subtitles:[
   {lang:'ara',season:2,episode:5,url:'https://subs.strem.io/en/download/subencoding-stremio-utf8/src-api/file/1'}]})
  if(url.startsWith('https://subs.strem.io/'))return new Response(await unpack(xz,new AbortController().signal))
  throw Error('Unexpected URL')
 }})
 return {calls,lookup:release=>find(video,release)}
}
test('AniDB-only lookup, exact group, cached extraction, no transmitted release path',async()=>{
 const {lookup,calls}=fixture({rows:[{...row,id:8,title:'[Other] Show [ARA]'},row]})
 const release={name:'private.mkv',group:'Group'}
 const result=await lookup(release)
 assert.equal(result.provider,'animetosho')
 assert.match(result.text,/00:00:01,000/)
 assert.deepEqual(await lookup(release),result)
 // The two-cue fixture is sparse, so inspect the other release before settling.
 assert.equal(calls.length,5)
 assert.match(calls[4],/id=8$/)
 assert.match(calls[2],/id=7$/)
 assert(!calls.join('').includes('private'))
 assert.equal(calls[3],storage)
})
test('selected release ID takes precedence over similar group',async()=>{
 const {lookup,calls}=fixture({rows:[row,{...row,id:8,title:'[Other] Show'}]})
 await lookup({group:'Group',animeToshoId:8})
 assert.match(calls[2],/id=8$/)
})
test('wrong identity, hash, CRC and episode cannot supply a track',async()=>{
 for(const detail of [{anidb_aid:12},{anidb_eid:10},{deleted:true},{info_hash:'b'.repeat(40)}]){
  const {lookup,calls}=fixture({detail})
  assert.equal(await lookup(),undefined)
  assert(!calls.includes(storage))
 }
 const videos=['Show S02E04.mkv','Show S02E05.mkv'].map(filename=>({...file,filename}))
 assert.equal(videoFile(videos,ids,{}),videos[1])
 assert.equal(videoFile([{filename:'02.mkv'}],ids,{}),undefined)
 assert.equal(videoFile([{filename:'Show S02E05-E06.mkv'}],ids,{}),undefined)
 assert.equal(videoFile([...videos,videos[1]],ids,{}),undefined)
 assert.equal(videoFile([{...file,crc32:'aaaabbbb'}],ids,{name:'Show [11223344].mkv'}),undefined)
 assert.equal(videoFile([{filename:'Show - 25.mkv'}],ids,{}).filename,'Show - 25.mkv')
})
test('reject untrusted links, forced, non-Arabic, signs and non-text tracks before download',async()=>{
 const attachments=[{...track,type:'font'},{...track,url:storage.replace('.net/','.net.evil/')},
  ...[{forced:true},{name:'Signs & Songs'},{language_code:'eng'},{format:'PGS'}].map(info=>({...track,info:{...track.info,...info}}))]
 const {lookup,calls}=fixture({files:[{...file,attachments}]})
 assert.equal(await lookup(),undefined)
 assert.equal(calls.length,3)
})
test('missing, throttled or invalid attachment falls back to OpenSubtitles',async()=>{
 for(const options of [{rows:[]},{status:429},{bytes:Buffer.from('invalid')},{bytes:xz.subarray(0,25)}]){
  const {lookup}=fixture({...options,imdb:'tt1234567'})
  assert.equal((await lookup()).provider,'opensubtitles')
 }
})
test('ASS, SSA and WebVTT timings and Arabic text survive plain SRT conversion',()=>{
 const text='هذه ترجمة عربية للاختبار'
 for(const style of ['0','Marked=0']){
  const line=style+',0:00:01.24,0:00:03.42,Default,,0,0,0,,{\\i1}'+text+'\\N'+text
  const ass='[Events]\nDialogue: '+line+'\nDialogue: '+line.replace('01.24','02.25')
  assert.match(convert(ass),/00:00:01,240 --> 00:00:03,420/)
  assert.equal(convert(ass.replaceAll('Default','Signs')),undefined)
 }
 assert.match(convert('WEBVTT\n\n1\n00:01.240 --> 00:02.240 align:start\n'+text+'\n\n00:03.000 --> 00:04.000\n'+text),/00:00:01,240/)
})
