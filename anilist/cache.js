class AniCache {
 constructor(){this.memory=new Map();this.pending=new Map()}
 get(key){
  if(this.memory.has(key))return this.memory.get(key)
  try{
   const hit=JSON.parse(sessionStorage.getItem('ani:v1:'+key))
   if(hit?.data && Date.now()-hit.time<86400000)return hit
  }catch{}
 }
 set(key,data){
  const item={time:Date.now(),data}
  this.memory.set(key,item)
  if(this.memory.size>40)this.memory.delete(this.memory.keys().next().value)
  try{
   const keys=Object.keys(sessionStorage).filter(k=>k.startsWith('ani:v1:'))
   if(keys.length>=24)sessionStorage.removeItem(keys[0])
   sessionStorage.setItem('ani:v1:'+key,JSON.stringify(item))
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
