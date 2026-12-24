const {test}=require('node:test')
const assert=require('node:assert/strict')
const {Readable}=require('node:stream')
const {EventEmitter}=require('node:events')
const https=require('node:https')
const {createNyaaResolver}=require('../streaming/nyaa-doh.cjs')

const name='nyaa.si'
function answer(type=1,data='8.8.4.4',TTL=2){
 return {Status:0,TC:false,Question:[{name,type}],Answer:[{name:name+'.',type,TTL,data}]}
}
function mock(replies,options={}){
 const calls=[]
 const resolver=createNyaaResolver({...options,get(o,cb){
  calls.push(o)
  const req=new EventEmitter(),reply=replies.shift()
  if(reply==='timeout'){
   const timer=setTimeout(()=>req.emit('error',Error('Deadline exceeded')),500)
   o.signal.addEventListener('abort',()=>{clearTimeout(timer);req.emit('error',o.signal.reason)},{once:true})
  }else if(reply instanceof Error)queueMicrotask(()=>req.emit('error',reply))
  else queueMicrotask(()=>cb(Object.assign(Readable.from([Buffer.from(
   typeof reply==='string'?reply:JSON.stringify(reply??{}))]),{statusCode:typeof reply==='number'?reply:200})))
  return req
 }})
 return {...resolver,calls}
}
const lookup=(r,opts)=>new Promise((resolve,reject)=>r.lookup(name,opts,
 (err,address,family)=>err?reject(err):resolve(opts.all?address:{address,family})))

test('Nyaa only, fixed DoH bootstrap, TLS hostname checks and no redirects',async()=>{
 const r=mock([302,answer()])
 await assert.rejects(r.resolve('other.test'))
 await assert.rejects(r.resolve(name,9))
 assert.equal(r.calls.length,0)
 assert.deepEqual(await lookup(r,4),{address:'8.8.4.4',family:4})
 assert.deepEqual(r.calls.map(x=>x.hostname),['1.1.1.1','8.8.8.8'])
 assert.deepEqual(r.calls.map(x=>x.servername),['cloudflare-dns.com','dns.google'])
 for(const o of r.calls){
  assert.equal(o.headers.Host,o.servername)
  assert.equal(o.rejectUnauthorized,true)
  assert(o.path.endsWith('?name=nyaa.si&type=1'))
 }
})
test('parallel callers share requests, cache is isolated, expires at shortest TTL and skips zero TTL',async()=>{
 let clock=0
 const a=answer(1,'8.8.4.4',8000)
 a.Answer.push(...answer().Answer,...answer(1,'1.1.1.1',1).Answer)
 const r=mock([a,answer(1,'9.9.9.9',0),answer()],{now:()=>clock})
 const results=await Promise.all(Array.from({length:12},()=>r.resolve(name,4)))
 assert.equal(results[0].length,2)
 results[0][0].address='bad'
 clock=999
 assert.equal((await lookup(r,4)).address,'8.8.4.4')
 assert.equal(r.calls.length,1)
 clock=1000
 assert.equal((await lookup(r,4)).address,'9.9.9.9')
 assert.equal((await lookup(r,4)).address,'8.8.4.4')
 assert.equal(r.calls.length,3)
})
test('dual-stack and absent IPv6 cache are independent',async()=>{
 let clock=0
 const no6=answer(28)
 delete no6.Answer
 no6.Authority=[{name,type:6,TTL:60,data:'ns.test. admin.test. 1 2 3 4 5'}]
 const r=mock([answer(1,'8.8.8.8',600),no6,answer(28,'2606:4700:4700::1111')],{now:()=>clock})
 assert.deepEqual(await lookup(r,{all:true}),[{address:'8.8.8.8',family:4}])
 await assert.rejects(r.resolve(name,6),{code:'ENODATA'})
 assert.equal(r.calls.length,2)
 clock=5000
 assert.deepEqual((await r.resolve()).map(x=>x.family),[4,6])
 assert.equal(r.calls.length,3)
})
test('bad responses and non-public addresses trigger encrypted fallback',async()=>{
 for(const bad of [new Error('TLS failure'),429,503,'{','x'.repeat(65537),{...answer(),TC:true},
  {...answer(),Status:3},{...answer(),Question:[{name:'other.test',type:1}]},
  answer(1,'127.0.0.1'),answer(1,'169.254.169.254'),answer(1,'10.0.0.1'),answer(1,'invalid'),
  answer(1,'8.8.4.4',-1),answer(28,'::1')]){
  const r=mock([bad,answer()])
  await lookup(r,4)
  assert.equal(r.calls.length,2)
 }
 for(const ip of ['::1','::ffff:127.0.0.1','fe80::1','fd00::1','2001:db8::1']){
  await assert.rejects(mock([answer(28,ip),500]).resolve(name,6),{code:'EAI_AGAIN'})
 }
})
test('timeouts abort requests, fallback works, full failure can be retried',async()=>{
 const r=mock(['timeout',answer(),'timeout','timeout',answer()],{timeoutMs:25})
 await lookup(r,4)
 assert(r.calls[0].signal.aborted)
 await assert.rejects(lookup(r,6),{code:'ETIMEDOUT'})
 assert.equal(r.calls.length,4)
 await assert.rejects(mock([500,503]).resolve(name,4),{code:'EAI_AGAIN'})
 const retry=mock([503,503,answer()])
 await assert.rejects(lookup(retry,4))
 await lookup(retry,4)
 assert.equal(retry.calls.length,3)
})

if(process.argv.includes('--live'))test('live Cloudflare and Google fallback for Nyaa, DNS only',async()=>{
 for(const failFirst of [false,true]){
  const calls=[]
  const r=createNyaaResolver({get(o,cb){
   calls.push(o.servername)
   if(failFirst&&o.servername==='cloudflare-dns.com')throw Error('Simulated outage')
   return https.get(o,cb)
  }})
  const result=await lookup(r,{family:4,all:true})
  assert(result.length)
  assert.deepEqual(calls,failFirst?['cloudflare-dns.com','dns.google']:['cloudflare-dns.com'])
  console.log(calls.at(-1),result)
  assert.deepEqual(await r.resolve(name,4),result)
  assert.equal(calls.length,failFirst?2:1)
 }
})
