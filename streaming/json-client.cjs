const {setTimeout:delay}=require('node:timers/promises')

class ProviderError extends Error {
 constructor(message,status=502,retryAt=0){
  super(message)
  this.status=status
  this.retryAt=retryAt
 }
}
function cooldown(header,now){
 if(header && /^\d+$/.test(header))return now+Math.max(1,Number(header))*1000
 const date=Date.parse(header)
 return date>now?date:now+60000
}

// One queue per provider, including retries, across all episodes and callers.
function createProviderClient({base,name,accept,headers,parse,decode,format,spacing=450,timeoutMs=8000,attempts=2,backoff=750,
 defaultTTL=60,maxTTL=300,
 queue={next:0,until:0,tail:Promise.resolve()}},
 {request=fetch,now=Date.now,sleep=delay}={}){
 const cache=new Map(),pending=new Map()
 let bytes=0
 function forget(key){
  bytes-=cache.get(key)?.size||0
  cache.delete(key)
 }
 async function read(path,signal){
  for(let attempt=0;attempt<attempts;attempt++){
   signal.throwIfAborted()
   if(queue.until>now())throw new ProviderError(name+' is cooling down.',429,queue.until)
   if(queue.next>now())await sleep(queue.next-now(),undefined,{signal})
   signal.throwIfAborted()
   queue.next=now()+spacing
   const timeout=AbortSignal.timeout(timeoutMs)
   let response
   try{
    response=await request(base+path,{headers:{Accept:accept,...headers},redirect:'error',
     signal:AbortSignal.any([signal,timeout])})
    if(response.ok){
     if(!response.body)throw new ProviderError('Missing '+name+' response.')
     const chunks=[]
     let size=0
     for await(const chunk of response.body){
      size+=chunk.length
      if(size>4*1024*1024)throw new ProviderError('Oversized '+name+' response.')
      chunks.push(chunk)
     }
     let data
     try{
      const bytes=Buffer.concat(chunks)
      data=decode?await decode(bytes,signal):parse(bytes.toString())
      size=Math.max(size,typeof data==='string'?Buffer.byteLength(data):0)
     }
     catch{throw new ProviderError('Invalid '+name+' '+format+'.')}
     return {data,headers:response.headers,size}
    }
    const status=response.status
    if(status===429||status===503&&response.headers.has('retry-after')){
     queue.until=cooldown(response.headers.get('retry-after'),now())
    }
    await response.body?.cancel()
    if(status<500&&status!==408||queue.until>now()||attempt===attempts-1)
     throw new ProviderError(name+' HTTP '+status,status,queue.until>now()?queue.until:0)
   }catch(error){
    signal.throwIfAborted()
    if(error instanceof ProviderError)throw error
    if(attempt===attempts-1)throw new ProviderError(name+' unavailable.',timeout.aborted?504:502)
   }
   await sleep(backoff*2**attempt,undefined,{signal})
  }
 }

 async function get(path,validate,signal){
  signal?.throwIfAborted()
  const hit=cache.get(path)
  if(hit?.expires>now()){
   cache.delete(path)
   cache.set(path,hit)
   return structuredClone(hit.value)
  }
  forget(path)
  let job=pending.get(path)
  if(!job){
   if(pending.size>=24)throw new ProviderError('Discovery queue full.',503)
   const controller=new AbortController()
   job={controller,users:0}
   job.result=queue.tail.then(async()=>{
    const {data,headers,size}=await read(path,controller.signal)
    controller.signal.throwIfAborted()
    const value=validate(data)
    const control=headers.get('cache-control')||''
    const age=Math.max(0,Number(headers.get('age'))||0)
    const ttl=Math.min(maxTTL,Number(control.match(/\bmax-age=(\d+)/i)?.[1]??defaultTTL))-age
    if(ttl>0&&!/no-store|no-cache/i.test(control)){
     cache.set(path,{value,size,expires:now()+ttl*1000})
     bytes+=size
     while(cache.size>128||bytes>8*1024*1024)forget(cache.keys().next().value)
    }
    return value
   }).finally(()=>{if(pending.get(path)===job)pending.delete(path)})
   queue.tail=job.result.catch(()=>{})
   pending.set(path,job)
  }
  job.users++
  // A cancelled view must not interrupt another caller sharing the same read.
  let cancel
  try{
   const result=signal?await Promise.race([job.result,new Promise((_,reject)=>{
    cancel=()=>reject(signal.reason)
    signal.addEventListener('abort',cancel,{once:true})
   })]):await job.result
   return structuredClone(result)
  }finally{
   if(cancel)signal.removeEventListener('abort',cancel)
   if(!--job.users&&pending.get(path)===job){
    pending.delete(path)
    job.controller.abort()
   }
  }
 }
 return {get}
}
function createJsonClient(options,deps){
 return createProviderClient({...options,accept:'application/json',format:'JSON',parse:JSON.parse},deps)
}
module.exports={createProviderClient,createJsonClient,ProviderError}
