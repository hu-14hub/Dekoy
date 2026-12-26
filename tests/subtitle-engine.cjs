const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const {join}=require('node:path')
const {tmpdir}=require('node:os')
const {randomUUID}=require('node:crypto')
const {createSubtitleEngine}=require('../streaming/subtitle-engine.cjs')
const {openSubtitles}=require('../streaming/opensubtitles.cjs')
const {createKeyStore}=require('../streaming/subtitle-keys.cjs')
const row={lang:'ara',season:1,episode:1,url:'https://subs5.strem.io/en/download/subencoding-stremio-utf8/src-api/file/1'}
const srt='1\n00:00:01,000 --> 00:00:03,000\nمرحبا بكم في الحلقة\n\n2\n00:00:04,000 --> 00:00:06,000\nهذه هي الترجمة العربية\n'
const query={identity:{imdb:'tt1234567',season:1,episode:1},release:{name:'Private.mkv'}}
const response=()=>Response.json({subtitles:[row]})
function fixture(request,options={}){
 const calls=[]
 const engine=createSubtitleEngine([openSubtitles],{sleep:async()=>{},request:(url,init)=>{
  assert.equal(init.redirect,'error')
  assert(!url.includes('Private'))
  calls.push(url)
  return request(url,init)
 },...options})
 return {calls,find:(q=query,signal)=>engine.find('opensubtitles',q,{signal})}
}
test('shared interface scopes credentials and limits distinct downloads',async()=>{
 const downloads=[]
 const mock={id:'test',create:({apiKey})=>({
  async search(){
   assert.equal(await apiKey(),'key-test')
   return [1,1,2,3,4].map(id=>({id,language:'ar',format:'srt'}))
  },
  async download({id}){downloads.push(id);throw Error('missing')}
 })}
 const engine=createSubtitleEngine([mock],{keys:{get:id=>'key-'+id}})
 assert.equal(await engine.find('test',query),undefined)
 assert.deepEqual(downloads,[1,2,3])
 await assert.rejects(engine.find('unknown',query),RangeError)
 assert.throws(()=>createSubtitleEngine([mock,mock]),TypeError)
})
test('retry transient failures and expire cached files and listings',async()=>{
 let time=0,n=0
 const {calls,find}=fixture(url=>{
  if(++n===1)return new Response(null,{status:502})
  return url===row.url?new Response(srt):response()
 },{now:()=>time,sleep:async ms=>{time+=ms}})
 assert.deepEqual(await find(),{provider:'opensubtitles',format:'srt',language:'ar',text:srt})
 await find()
 assert.equal(calls.length,3)
 time+=61000
 await find()
 assert.equal(calls.length,5)
})
for(const status of [429,503])test('download cooldown blocks new searches until Retry-After '+status,async()=>{
 let time=100000
 const {calls,find}=fixture(url=>url===row.url?new Response(null,{status,
  headers:{'retry-after':status===429?'15':new Date(115000).toUTCString()}}):response(),{now:()=>time})
 await assert.rejects(find(),{status,retryAt:115000})
 const other={identity:{...query.identity,episode:2}}
 await assert.rejects(find(other),{status:429,retryAt:115000})
 assert.equal(calls.length,2)
 time+=15001
 assert.equal(await find(other),undefined)
 assert.equal(calls.length,3)
})
test('no-store and malformed indexes never poison future lookups',async()=>{
 let n=0
 const {find}=fixture(()=>++n===1?Response.json({error:true}):Response.json({subtitles:[]},{headers:{'cache-control':'no-store'}}))
 await assert.rejects(find(),{status:502})
 await find()
 await find()
 assert.equal(n,3)
})
test('one cancelled lookup does not cancel a shared request',async()=>{
 const controller=new AbortController()
 const {find,calls}=fixture(url=>url===row.url?new Response(srt):response())
 const a=find(query,controller.signal),b=find()
 controller.abort()
 await assert.rejects(a,{name:'AbortError'})
 assert.equal((await b).text,srt)
 assert.equal(calls.length,2)
})
test('deadline aborts an outstanding request',async()=>{
 const {find}=fixture((url,{signal})=>new Promise((resolve,reject)=>{
  const timer=setTimeout(resolve,1000)
  signal.addEventListener('abort',()=>{clearTimeout(timer);reject(signal.reason)},{once:true})
 }),{timeoutMs:25})
 await assert.rejects(find(),{name:'TimeoutError'})
})
test('Windows current-user storage round trip, rotation, isolation and corruption',{skip:process.platform!=='win32'},async t=>{
 const root=await fs.mkdtemp(join(tmpdir(),'dekoy-key-test-'))
 t.after(()=>fs.rm(root,{recursive:true,force:true}))
 const store=createKeyStore(root)
 const secret=randomUUID()
 await assert.rejects(store.set('../escape',secret))
 await assert.rejects(store.set('subdl',''))
 await store.set('subdl',secret)
 const file=join(root,'Dekoy','SubtitleKeys','subdl.dpapi')
 const blob=await fs.readFile(file)
 assert(!blob.includes(secret))
 assert.equal(await createKeyStore(root).get('subdl'),secret)
 await fs.copyFile(file,join(root,'Dekoy','SubtitleKeys','subsource.dpapi'))
 await assert.rejects(store.get('subsource'),/protection failed/)
 await store.set('subdl',secret+'2')
 assert.equal(await store.get('subdl'),secret+'2')
 await fs.writeFile(file,blob.subarray(0,20))
 await assert.rejects(store.get('subdl'),/protection failed/)
 await store.remove('subdl')
 assert.equal(await store.get('subdl'),undefined)
})
test('one provider cooling down cannot block another provider',async()=>{
 const other={...openSubtitles,id:'other'}
 let n=0
 const engine=createSubtitleEngine([openSubtitles,other],{now:()=>0,sleep:async()=>{},
  request:async url=>++n===1?new Response(null,{status:429}):url===row.url?new Response(srt):response()})
 await assert.rejects(engine.find('opensubtitles',query),{status:429,retryAt:60000})
 assert.equal((await engine.find('other',query)).text,srt)
 await assert.rejects(engine.find('opensubtitles',query),{status:429})
 assert.equal(n,3)
})
test('retries stop after two attempts and authorization failures stop immediately',async()=>{
 for(const [status,count] of [[401,1],[403,1],[408,2],[500,2]]){
  const {find,calls}=fixture(()=>new Response(null,{status}))
  await assert.rejects(find(),{status})
  assert.equal(calls.length,count)
 }
})
test('default OpenSubtitles flow never reads a key or forwards release metadata',async()=>{
 const {find,calls}=fixture(url=>url===row.url?new Response(srt):response(),{
  keys:{get(){throw Error('Unexpected secret read')}}
 })
 assert.equal((await find()).text,srt)
 assert.deepEqual(calls,['https://opensubtitles-v3.strem.io/subtitles/series/tt1234567:1:1.json',row.url])
})
