const test=require('node:test')
const assert=require('node:assert/strict')
const {crc32,deflateRawSync}=require('node:zlib')
const {subdl,rank,searchPath}=require('../streaming/subdl.cjs')
const {extract}=require('../streaming/subdl-archive.cjs')
const {createSubtitleEngine}=require('../streaming/subtitle-engine.cjs')
const {createArabicDiscovery}=require('../streaming/arabic-subtitles.cjs')
const identity={imdb:'tt1234567',season:2,episode:5,titles:['Example']}
const row={language:'AR',season:2,episode:5,n_id:'a123',name:'Example.S02E05.zip',url:'https://example.invalid'}
const data=(...subtitles)=>({status:true,results:[{imdb_id:identity.imdb,type:'tv'}],subtitles})
const text='1\n00:00:01,000 --> 00:00:02,000\nمرحبا بكم في الحلقة\n\n2\n00:00:03,000 --> 00:00:04,000\nهذا اختبار الترجمة العربية\n'
const signal=new AbortController().signal
// Small deflated ZIP with selectable names and checksum.
function zip(names,content=text,bad=false){
 const local=[],central=[],raw=Buffer.from(content),payload=deflateRawSync(raw)
 let offset=0
 for(const name of names){
  const n=Buffer.from(name),h=Buffer.alloc(30),c=Buffer.alloc(46)
  h.writeUInt32LE(0x04034b50)
  h.writeUInt16LE(20,4)
  h.writeUInt16LE(8,8)
  h.writeUInt32LE(bad?0:crc32(raw),14)
  h.writeUInt32LE(payload.length,18)
  h.writeUInt32LE(raw.length,22)
  h.writeUInt16LE(n.length,26)
  c.writeUInt32LE(0x02014b50)
  h.copy(c,6,4)
  c.writeUInt32LE(offset,42)
  local.push(h,n,payload)
  central.push(c,n)
  offset+=30+n.length+payload.length
 }
 const end=Buffer.alloc(22)
 end.writeUInt32LE(0x06054b50)
 end.writeUInt16LE(names.length,8)
 end.writeUInt16LE(names.length,10)
 end.writeUInt32LE(Buffer.concat(central).length,12)
 end.writeUInt32LE(offset,16)
 return Buffer.concat([...local,...central,end])
}
function find(request,key='fixture'){
 const engine=createSubtitleEngine([subdl],{keys:{get:async()=>key},request,sleep:async()=>{}})
 return ()=>engine.find('subdl',{identity})
}
test('v2 authenticated search and download, trusted destinations, retry and cache',async()=>{
 const calls=[]
 const lookup=find(async(url,options)=>{
  calls.push([url,options.headers.Authorization,options.redirect])
  if(calls.length===1)return new Response(null,{status:500})
  return calls.length===2?Response.json(data(row)):new Response(zip(['Example.S02E05.srt']))
 })
 assert.equal((await lookup()).text,text)
 assert.equal((await lookup()).provider,'subdl')
 const root='https://api.subdl.com/api/v2/subtitles/'
 const query=root+'search?imdb_id=tt1234567&type=tv&languages=ar&unpack=1&season=2&episode=5'
 assert.deepEqual(calls,[query,query,root+'a123/download?format=zip'].map(url=>[url,'Bearer fixture','error']))
})
test('reject wrong title, season, episode, language, unsafe IDs and prefer release group',()=>{
 const wrong=[{season:1},{episode:4},{episode_end:4},{episode_from:6},{language:'EN'},{n_id:'../abc'},{name:'OtherShow.S02E05'},{name:'Example.S02E04'},{unpack_files:[{name:'S02E06.srt'}]}]
 const rows=data(...wrong.map(o=>({...row,...o})),row,{...row,n_id:'b',release_name:'[Group] Example.S02E05'})
 assert.deepEqual(rank(rows,identity,'Group').map(r=>r.id),['b','a123'])
 assert.deepEqual(rank(rows,{...identity,imdb:'tt9999999'}),[])
 assert.equal(searchPath({...identity,episode:0}),undefined)
 assert.equal(searchPath({...identity,movie:true}),'search?imdb_id=tt1234567&type=movie&languages=ar&unpack=1')
})
test('pack requires one exact subtitle and validates content, size, paths and CRC',async()=>{
 const read=(names,...args)=>extract(zip(names,...args),identity,true,signal)
 assert.equal(await read(['S02E04.srt','ar/S02E05.srt']),text)
 for(const names of [['05.srt','S02E05.srt'],['unknown.srt'],['S02E04.srt'],['S02E05-06.srt']])
  assert.equal(await read(names),undefined)
 await assert.rejects(read(['../S02E05.srt']))
 assert.equal(await read(['05.srt'],text,true),undefined)
 assert.equal(await read(['05.srt'],text.replace(/[^\x00-\x7f]/g,'x')),undefined)
 assert.equal(await read(['05.srt'],text+' '.repeat(4194304)),undefined)
})
test('missing credentials skip requests and rate limit starts cooldown',async()=>{
 let calls=0
 const request=async()=>{calls++;return new Response(null,{status:429,headers:{'Retry-After':'60'}})}
 assert.equal(await find(request,null)(),undefined)
 const lookup=find(request)
 for(let i=0;i<2;i++)await assert.rejects(lookup(),{status:429})
 assert.equal(calls,1)
})
test('rejected SubDL key falls through to the existing external lookup',async()=>{
 const hosts=[]
 const lookup=createArabicDiscovery({includeProvider:true,keys:{get:async()=> 'fixture'},sleep:async()=>{},request:async(url,opt)=>{
  const host=new URL(url).hostname
  hosts.push(host)
  if(host==='api.subdl.com')return new Response(null,{status:401})
  assert.equal(opt.headers.Authorization,undefined)
  if(host==='api.ani.zip')return Response.json({mappings:{anilist_id:42,anidb_id:2,imdb_id:identity.imdb,type:'TV'},
   episodes:{1:{episode:1,anidbEid:10,seasonNumber:2,episodeNumber:5}}})
  if(host==='feed.animetosho.net')return Response.json([])
  if(host==='opensubtitles-v3.strem.io')return Response.json({subtitles:[{lang:'ara',season:2,episode:5,url:'https://subs5.strem.io/en/download/subencoding-stremio-utf8/src-api/file/1'}]})
  return new Response(text)
 }})
 assert.equal((await lookup({aniId:42,episode:1},'Group')).provider,'opensubtitles')
 assert(hosts.includes('api.subdl.com'))
})
