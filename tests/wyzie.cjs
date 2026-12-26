const test=require('node:test')
const assert=require('node:assert/strict')
const {createSubtitleEngine}=require('../streaming/subtitle-engine.cjs')
const {wyzie,query,rank}=require('../streaming/wyzie.cjs')
const {text}=require('./subtitle-zip-fixture.cjs')
const identity={imdb:'tt1234567',season:2,episode:5,titles:['Example']}
const root='https://sub.wyzie.io'
const url=root+'/c/demo/id/1?format=srt&encoding=UTF-8&tok=token%2B1&lang=ar'
const row={language:'ar',format:'srt',fileName:'Example.S02E05.srt',url}
function service(respond,key='test+key'){
 const calls=[]
 const keys={get:async id=>id==='wyzie'?key:null}
 const engine=createSubtitleEngine([wyzie],{keys,sleep:async()=>{},request:async(raw,opts)=>{
  calls.push({raw,opts})
  return respond(calls.length)
 }})
 return {calls,lookup:(signal)=>engine.find('wyzie',{identity},{signal}),rotate:v=>{key=v}}
}
test('Wyzie exact search, query authentication, isolated signed download, cache and rotation',async()=>{
 const {lookup,calls,rotate}=service(n=>n%2?Response.json([row]):new Response(text))
 assert.equal((await lookup()).text,text)
 assert.equal((await lookup()).provider,'wyzie')
 assert.equal(calls.length,2)
 const u=new URL(calls[0].raw)
 assert.equal(u.origin+u.pathname,root+'/search')
 assert.deepEqual(Object.fromEntries(u.searchParams),{id:identity.imdb,language:'ar',format:'srt,vtt,ass,ssa',
  machine:'exclude',limit:'100',season:'2',episode:'5',key:'test+key'})
 assert.equal(calls[1].raw,url+'&to=srt')
 for(const {opts} of calls)assert.equal(opts.redirect,'error')
 rotate('second')
 await lookup()
 assert.equal(calls.length,4)
 assert.equal(new URL(calls[2].raw).searchParams.get('key'),'second')
})
test('Wyzie skips missing credentials, invalid identity and unmapped episodes',async()=>{
 const {lookup,calls}=service(()=>Response.json([row]),null)
 assert.equal(await lookup(),undefined)
 assert.equal(calls.length,0)
 assert.equal(query({...identity,episode:0}),undefined)
 assert.equal(query({...identity,imdb:'tt1234567&key=bad'}),undefined)
 assert.doesNotMatch(query({...identity,movie:true}),/season|episode/)
})
test('Wyzie rejects incorrect metadata and scores local release matches',()=>{
 const bad=[{season:1},{episode:4},{language:'en'},{ai:true},{machine:true},{format:'sub'},
  {fileName:'Example.S02E06.srt'},{release:'Another.S02E05'},{release:'Example.S02E05-06'},
  {match:{reasons:['wrong_episode']}},{quality:{flags:['wrong_language']}},{fileName:'Signs.srt'}]
 assert.deepEqual(rank(bad.map(o=>({...row,...o})),identity),[])
 const best={...row,release:'[Group] Example.S02E05',url:url.replace('/1?','/2?')}
 assert.equal(rank([row,best],identity,'Group')[0].id,'/c/demo/id/2')
})
test('Wyzie refuses unsigned, cross-origin, credential-bearing and altered downloads',()=>{
 for(const bad of [url.replace('https','http'),url.replace('sub.wyzie.io','other.invalid'),
  url.replace('/c/','/search/'),url.replace('tok=','x='),url+'&key=secret',url+'&shift=500',url+'&dual=en',
  url.replace('lang=ar','lang=en'),url.replace('https://','https://user@')])
  assert.equal(rank([{...row,url:bad}],identity).length,0)
})
test('Wyzie skips non-Arabic payloads and extracts timed VTT from a second candidate',async()=>{
 const {lookup,calls}=service(n=>n===1?Response.json([row,row,{...row,url:url.replace('/1?','/2?')}]):
  new Response(n===2?text.replace(/[^\x00-\x7f]/g,'z'):'WEBVTT\n\n'+text.replaceAll(',','.')))
 assert.equal((await lookup()).text,text)
 assert.equal(calls.length,3)
})
test('Wyzie handles empty results, retries and cooldown without disclosing keys',async()=>{
 assert.equal(await service(()=>new Response(null,{status:404})).lookup(),undefined)
 const {lookup,calls}=service(()=>new Response(null,{status:429,headers:{'Retry-After':'60'}}))
 for(let i=0;i<2;i++)await assert.rejects(lookup(),e=>e.status===429&&!e.message.includes('test'))
 assert.equal(calls.length,1)
 const failed=service(()=>{throw Error('test+key')})
 await assert.rejects(failed.lookup(),/Wyzie unavailable/)
 assert.equal(failed.calls.length,2)
})

test('Wyzie authentication failure preserves the existing fallback path',async()=>{
 const {createArabicDiscovery}=require('../streaming/arabic-subtitles.cjs')
 const hosts=[]
 const lookup=createArabicDiscovery({includeProvider:true,keys:{get:async id=>id==='wyzie'?'fixture':undefined},
  sleep:async()=>{},request:async(raw)=>{
   const u=new URL(raw)
   hosts.push(u.hostname)
   if(u.origin===root)return new Response(null,{status:401})
   assert.equal(u.searchParams.has('key'),false)
   if(u.hostname==='api.ani.zip')return Response.json({mappings:{anilist_id:42,anidb_id:2,imdb_id:identity.imdb,type:'TV'},
    episodes:{1:{episode:1,anidbEid:10,seasonNumber:2,episodeNumber:5}}})
   if(u.hostname==='feed.animetosho.net')return Response.json([])
   if(u.hostname==='opensubtitles-v3.strem.io')return Response.json({subtitles:[{lang:'ara',season:2,episode:5,url:'https://subs5.strem.io/en/download/subencoding-stremio-utf8/src-api/file/1'}]})
   return new Response(text)
  }})
 assert.equal((await lookup({aniId:42,episode:1},'Group')).provider,'opensubtitles')
 assert(hosts.includes('sub.wyzie.io'))
})
