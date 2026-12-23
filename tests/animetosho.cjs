const test=require('node:test')
const assert=require('node:assert/strict')
const {createClient}=require('../streaming/animetosho-client.cjs')

const row={id:5,title:'Fixture',anidb_eid:7,anidb_aid:9}
function setup(respond){
 let time=Date.UTC(2026,0,1)
 const calls=[]
 const client=createClient({now:()=>time,sleep:async ms=>{time+=ms},request:(url,opts)=>{
  assert.equal(opts.redirect,'error')
  assert.equal(opts.headers.Accept,'application/json')
  calls.push({url,time})
  return respond(calls.length,opts.signal)
 }})
 return {client,calls,advance:ms=>{time+=ms}}
}

test('cache keys, concurrent cancellation, copy isolation, age and expiry',async()=>{
 const {client,calls,advance}=setup(()=>Response.json([row],{headers:{'cache-control':'max-age=30',age:'28'}}))
 const ac=new AbortController()
 const first=client.episode(7,{signal:ac.signal})
 const second=client.episode(7)
 ac.abort()
 await assert.rejects(first,{name:'AbortError'})
 ;(await second)[0].title='changed'
 assert.deepEqual(await client.episode(7),[row])
 assert.equal(calls.length,1)
 await client.anime(9,{limit:3})
 assert.equal(calls[1].url,'https://feed.animetosho.net/json?aid=9&limit=3')
 assert.equal(calls[1].time-calls[0].time,1000)
 advance(1001)
 await client.episode(7)
 assert.equal(calls.length,3)
})
test('no-store, no-cache and already stale responses bypass cache',async()=>{
 for(const headers of [{'cache-control':'no-store'},{'cache-control':'no-cache'},{'cache-control':'max-age=30',age:'162'}]){
  const {client,calls}=setup(()=>Response.json([],{headers}))
  await client.episode(7)
  await client.episode(7)
  assert.equal(calls.length,2)
 }
})
test('bounded retry, exponential backoff and non-retryable HTTP errors',async()=>{
 const {client,calls}=setup(n=>{
  if(n===1)throw Error('network')
  return n===2?new Response(null,{status:503}):Response.json([row])
 })
 assert.deepEqual(await client.episode(7),[row])
 assert.deepEqual(calls.map(c=>c.time-calls[0].time),[0,1000,3000])
 for(const status of [404,502]){
  const failure=setup(()=>new Response(null,{status}))
  await assert.rejects(failure.client.episode(7),{status})
  assert.equal(failure.calls.length,status===404?1:3)
 }
})
test('provider cooldown covers queued queries and expires',async()=>{
 for(const [status,header,seconds] of [[429,'30',30],[429,undefined,60],[503,new Date(Date.UTC(2026,0,1,0,2)).toUTCString(),120]]){
  const {client,calls,advance}=setup(n=>n===1?
   new Response(null,{status,headers:header?{'Retry-After':header}:{}}):Response.json([row]))
  const retryAt=Date.UTC(2026,0,1)+seconds*1000
  await Promise.all([assert.rejects(client.episode(7),{status,retryAt}),
   assert.rejects(client.anime(9),{status:429,retryAt})])
  assert.equal(calls.length,1)
  advance(seconds*1000)
  assert.deepEqual(await client.episode(7),[row])
 }
})
test('invalid queries, malformed data, mismatches and oversized responses never enter cache',async()=>{
 const {client,calls}=setup(n=>[
  ()=>new Response('not json'),()=>Response.json([row]),()=>new Response('x'.repeat(4194305)),
  ()=>Response.json({...row,files:[{torrent_id:6}]}),()=>Response.json([])
 ][n-1]())
 await assert.rejects(client.episode('7&aid=9'),RangeError)
 await assert.rejects(client.anime(9,{limit:101}),RangeError)
 await assert.rejects(client.torrent(-1),RangeError)
 assert.equal(calls.length,0)
 for(let i=0;i<3;i++)await assert.rejects(client.episode(8),{status:502})
 await assert.rejects(client.torrent(5),{status:502})
 assert.deepEqual(await client.episode(8),[])
})
test('last subscriber cancels in-flight fetch without retries',async()=>{
 const started=Promise.withResolvers()
 const {client,calls}=setup((n,signal)=>new Promise((resolve,reject)=>{
  started.resolve(signal)
  signal.addEventListener('abort',()=>reject(signal.reason),{once:true})
 }))
 const ac=new AbortController()
 const request=client.episode(7,{signal:ac.signal})
 const signal=await started.promise
 ac.abort()
 await assert.rejects(request,{name:'AbortError'})
 assert(signal.aborted)
 assert.equal(calls.length,1)
})
if(process.argv.includes('--live'))test('live AnimeTosho episode, anime and file metadata',async t=>{
 let requests=0
 const client=createClient({request:(url,options)=>{requests++;return fetch(url,options)}})
 const [rows,duplicate]=await Promise.all([client.episode(174146),client.episode(174146)])
 assert.deepEqual(rows,duplicate)
 assert(rows.length>0&&rows.every(r=>r.anidb_aid===11292))
 t.diagnostic(rows.length+' episode records from '+requests+' HTTP request(s)')
 const series=await client.anime(11292,{limit:3})
 assert(series.length>0&&series.length<=3)
 t.diagnostic(series.length+' anime records')
 const item=rows.find(r=>r.status==='complete'&&r.num_files===1)
 assert(item)
 const detail=await client.torrent(item.id)
 assert.equal(detail.info_hash,item.info_hash)
 assert.equal(detail.files.length,1)
 t.diagnostic('Verified release '+detail.id+' and file metadata, total requests '+requests)
})
