class AniClient {
 constructor(){
  this.cache=new AniCache()
  this.starts=[]
  this.until=0
  this.queue=Promise.resolve()
 }
 request(operation,variables){
  const key=(operation==='search'?operation:operation+':v2')+JSON.stringify(variables)
  return this.cache.run(key,operation==='detail'?3600000:600000,()=>{
   const task=this.queue.then(()=>this.send(AniQueries[operation],variables))
   this.queue=task.catch(()=>{})
   return task
  })
 }
 async send(query,variables){
  try{this.until=Math.max(this.until,Number(sessionStorage.getItem('ani:until'))||0)}catch{}
  const delay=500-(Date.now()-(this.starts.at(-1)||0))
  if(delay>0)await new Promise(resolve=>setTimeout(resolve,delay))
  this.starts=this.starts.filter(t=>Date.now()-t<60000)
  if(this.starts.length>=28)this.until=Math.max(this.until,this.starts[0]+60000)
  if(Date.now()<this.until)throw new AniError('Cooling down',429,this.until)
  this.starts.push(Date.now())
  const response=await fetch('https://graphql.anilist.co',{
   method:'POST',credentials:'omit',signal:AbortSignal.timeout(10000),
   headers:{'Content-Type':'application/json',Accept:'application/json'},
   body:JSON.stringify({query,variables})
  })
  if(response.status===429||response.headers.get('X-RateLimit-Remaining')==='0'){
   this.until=AniError.reset(response.headers)
   try{sessionStorage.setItem('ani:until',String(this.until))}catch{}
  }
  if(!response.ok)throw new AniError(response.statusText,response.status,this.until)
  const {errors,data}=await response.json()
  if(errors?.length||!data)throw new AniError(errors?.[0]?.message||'Invalid response',errors?.[0]?.status)
  return data
 }
}
