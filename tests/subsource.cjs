const test=require('node:test')
const assert=require('node:assert/strict')
const {subsource,rank,searchPath}=require('../streaming/subsource.cjs')
const {createSubtitleEngine}=require('../streaming/subtitle-engine.cjs')
const {createArabicDiscovery}=require('../streaming/arabic-subtitles.cjs')
const {zip,text}=require('./subtitle-zip-fixture.cjs')
const identity={imdb:'tt1234567',season:2,episode:5,titles:['Example']}
const title={movieId:45,imdbId:identity.imdb,type:'tvseries',season:2}
const row={movieId:45,subtitleId:71,language:'arabic',files:1,releaseInfo:['Example.S02E05']}
const root='https://api.subsource.net/api/v1/'
const response=data=>Response.json({success:true,data})
function fixture({titles=[title],items=[row],key='fixture',download=()=>new Response(zip(['S02E05.srt'])),status}={}){
 const calls=[]
 const engine=createSubtitleEngine([subsource],{keys:{get:async id=>id==='subsource'?key:null},sleep:async()=>{},request:async(url,opt)=>{
  calls.push([url,opt.headers['X-API-Key'],opt.redirect])
  if(status)return new Response(null,{status,headers:{'Retry-After':'60'}})
  if(url.includes('movies/search'))return response(titles)
  if(url.includes('subtitles?'))return response(items)
  return download(url)
 }})
 return {calls,lookup:()=>engine.find('subsource',{identity})}
}
test('authenticated v1 requests, trusted destinations, season ZIP selection and caching',async()=>{
 const {calls,lookup}=fixture({items:[{...row,files:28,releaseInfo:['Example'],url:'https://example.invalid'}],
  download:()=>new Response(zip(['Example - Episode 04.ass','Example - Episode 05.srt']))})
 assert.equal((await lookup()).text,text)
 assert.equal((await lookup()).provider,'subsource')
 assert.deepEqual(calls,['movies/search?searchType=imdb&imdb=tt1234567&type=series&season=2',
  'subtitles?movieId=45&language=arabic&sort=rating&limit=100','subtitles/71/download'].map(p=>[root+p,'fixture','error']))
})
test('skip missing key and reject inconsistent or ambiguous title mappings',async()=>{
 for(const options of [{key:null},{titles:[title,title]},...[{imdbId:'tt7654321'},{season:1},{type:'movie'}].map(o=>({titles:[{...title,...o}]}))]){
  const {calls,lookup}=fixture(options)
  assert.equal(await lookup(),undefined)
  assert.equal(calls.length,options.key===null?0:1)
 }
 assert.equal(searchPath({...identity,movie:true}),'movies/search?searchType=imdb&imdb=tt1234567&type=movie')
 assert.equal(searchPath({...identity,season:0}),undefined)
})
test('exclude conflicting episodes, foreign parts and invalid IDs before scoring',()=>{
 const wrong=[{language:'english'},{movieId:44},{foreignParts:true},{subtitleId:'../1'},{releaseInfo:['Example.S02E06']}]
 const list=[...wrong.map(v=>({...row,...v})),row,{...row,subtitleId:72,releaseInfo:['[Group] Example.S02E05']}]
 assert.deepEqual(rank(list,45,identity,'Group').map(r=>r.id),[72,71])
})
test('skip corrupt ZIP, conflicting episode and unlabelled season member',async()=>{
 const {lookup}=fixture({items:[row,{...row,subtitleId:72},{...row,subtitleId:73,files:28}],
  download:url=>new Response(url.includes('/71/')?'bad':zip([url.includes('/72/')?'S02E04.srt':'unknown.srt']))})
 assert.equal(await lookup(),undefined)
})
test('rate limit cools down the entire provider',async()=>{
 const {lookup,calls}=fixture({status:429})
 for(let i=0;i<2;i++)await assert.rejects(lookup(),{status:429})
 assert.equal(calls.length,1)
})
test('SubDL authentication failure falls through to SubSource without sharing credentials',async()=>{
 const calls=[]
 const lookup=createArabicDiscovery({includeProvider:true,keys:{get:async id=>['subdl','subsource'].includes(id)?id:undefined},sleep:async()=>{},request:async(url,opt)=>{
  calls.push([new URL(url).hostname,opt.headers.Authorization,opt.headers['X-API-Key']])
  if(url.startsWith('https://api.ani.zip/'))return Response.json({mappings:{anilist_id:42,anidb_id:2,imdb_id:identity.imdb,type:'TV'},
   episodes:{1:{episode:1,anidbEid:10,seasonNumber:2,episodeNumber:5}}})
  if(url.startsWith('https://api.subdl.com/'))return new Response(null,{status:401})
  if(url.startsWith('https://feed.animetosho.net/'))return Response.json([])
  if(url.startsWith('https://opensubtitles-v3.strem.io/'))return Response.json({subtitles:[]})
  if(url.includes('movies/search'))return response([title])
  if(url.includes('subtitles?'))return response([row])
  return new Response(zip(['S02E05.srt']))
 }})
 assert.equal((await lookup({aniId:42,episode:1},'Group')).provider,'subsource')
 assert.equal(calls.length,7)
 for(const [host,bearer,key] of calls){
  assert.equal(bearer,host==='api.subdl.com'?'Bearer subdl':undefined)
  assert.equal(key,host==='api.subsource.net'?'subsource':undefined)
 }
})
