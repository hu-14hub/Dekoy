class AniCache {
 constructor(){this.memory=new Map();this.pending=new Map();this.bytes=0}
 get(key){
  if(this.memory.has(key))return this.memory.get(key)
  try{
   const hit=JSON.parse(sessionStorage.getItem('ani:v1:'+key))
   if(hit?.data && Date.now()-hit.time<86400000)return hit
  }catch{}
 }
 set(key,data){
  const item={time:Date.now(),data}
  // Episode records vary from a single movie to thousands of episodes.
  // Bound retained entries by estimated UTF-16 size as well as count.
  let json
  try{json=JSON.stringify(item)}catch{return}
  this.bytes-=this.memory.get(key)?.size||0
  this.memory.delete(key)
  const size=2*(key.length+json.length)
  if(size<=4*1024*1024){
   this.memory.set(key,{...item,size})
   this.bytes+=size
  }
  while(this.memory.size>40||this.bytes>4*1024*1024){
   const oldest=this.memory.keys().next().value
   this.bytes-=this.memory.get(oldest).size
   this.memory.delete(oldest)
  }
  try{
   const keys=Object.keys(sessionStorage).filter(k=>k.startsWith('ani:v1:'))
   if(keys.length>=24)sessionStorage.removeItem(keys[0])
   sessionStorage.setItem('ani:v1:'+key,json)
  }catch{}
 }
 run(key,ttl,fetchData){
  const hit=this.get(key)
  if(hit&&Date.now()-hit.time<ttl)return Promise.resolve({data:hit.data})
  if(!this.pending.has(key)){
   const task=fetchData().then(data=>{
    this.set(key,data)
    return {data}
   }).catch(error=>{
    if(hit&&Date.now()-hit.time<86400000&&(!error.status||error.status===429||error.status>=500))
     return {data:hit.data,stale:true}
    throw error
   }).finally(()=>this.pending.delete(key))
   this.pending.set(key,task)
  }
  return this.pending.get(key)
 }
}
