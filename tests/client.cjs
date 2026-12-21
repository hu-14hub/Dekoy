const assert=require('node:assert/strict'),fs=require('node:fs')
const Client=Function(['queries','cache','errors','client'].map(n=>fs.readFileSync('anilist/'+n+'.js','utf8')).join('\n')+'\nreturn AniClient')()
;(async()=>{
 let calls=0
 const cache=new Client().cache
 for(let i=0;i<6;i++)cache.set(String(i),'x'.repeat(500000))
 assert(cache.bytes<=4*1024*1024&&cache.memory.size===4)
 cache.set('5','short')
 assert(cache.bytes<3100000)
 const client=new Client()
 global.fetch=async()=>{calls++;return Response.json({data:{Media:{id:21}}})}
 const get=()=>client.request('detail',{id:21})
 await Promise.all([get(),get()])
 await get()
 assert.equal(calls,1)
 const hit=Array.from(client.cache.memory.values())[0]
 hit.time-=3700000
 global.fetch=async()=>{calls++;return new Response(null,{status:429,headers:{'Retry-After':'60'}})}
 assert((await get()).stale)
 await assert.rejects(client.request('detail',{id:22}),e=>e.status===429&&e.until>Date.now()+55000)
 assert.equal(calls,2)
 if(global.sessionStorage)sessionStorage.clear()
 global.fetch=async()=>Response.json({errors:[{message:'Bad query'}]})
 await assert.rejects(new Client().request('search',{}),/Bad query/)
 console.log('Cache, request coalescing, stale data, cooldown and query errors passed')
})().catch(e=>{console.error(e);process.exitCode=1})
