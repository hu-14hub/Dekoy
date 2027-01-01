// The guest keeps the old unprefixed keys. Each Windows sign-in gets its own random cache.
const ProfileCache=(()=>{
 const pointer='dekoy:active-scope',stamp='dekoy:backup-revision'
 let scope=''
 try{
  const s=localStorage.getItem(pointer)
  if(location.origin==='http://127.0.0.1:4180'&&/^[0-9a-f]{32}$/.test(s))scope=s
 }catch{}
 const generation='dekoy:history-generation'
 const viewing=k=>/^(?:wanoRecent|dekoy:(?:activity|progress:\d+))$/.test(k)
 function scoped(id,live=false){
  const prefix=id?'dekoy:user:'+id+':':''
  const initial=live?localStorage.getItem(prefix+generation):null
  const keys=()=>Object.keys(localStorage).filter(k=>k.startsWith(prefix)&&!(!prefix&&k.startsWith('dekoy:user:'))).map(k=>k.slice(prefix.length))
  return new Proxy({},{
   ownKeys:keys,getOwnPropertyDescriptor:()=>({enumerable:true,configurable:true}),
   get(_,method){
    if(method==='getItem')return k=>localStorage.getItem(prefix+k)
    if(method==='setItem')return (k,v)=>{
     // Ignore delayed player and pagehide activity writes from the previous session.
     if(live&&viewing(k)&&initial!==localStorage.getItem(prefix+generation))return
     localStorage.setItem(prefix+k,v)
    }
    if(method==='removeItem')return k=>localStorage.removeItem(prefix+k)
   }
  })
 }
 const store=scoped(scope,true)
 const currentGeneration=Number(store.getItem(generation))||0
 function clearViewing(next){
  for(const k of Object.keys(store))if(viewing(k))store.removeItem(k)
  store.setItem(generation,String(next))
 }
 function activate(next,data,revision){
  if(!next){
   localStorage.removeItem(pointer)
   if(scope)for(const k of Object.keys(store))store.removeItem(k)
  }else{
   if(!/^[0-9a-f]{32}$/.test(next))throw Error('Invalid scope')
   if(next===scope&&(data?.historyGeneration||0)<Number(store.getItem(generation)))throw Error('Older history')
   const target=scoped(next),previous=Object.keys(target).map(k=>[k,target.getItem(k)])
   try{
    // A same-account refresh owns only the portable library. Keep device caches,
    // reminder receipts and preferences absent from an older snapshot.
    for(const [k] of previous){
     if(next===scope&&!/^(?:wanoList|wanoRecent|dekoy:(?:profile|activity|progress:\d+|card:.+|autoplay|playback-source|smart-providers))$/.test(k))continue
     target.removeItem(k)
    }
    if(data)LibraryTransfer.merge(data,target,true)
    target.setItem(stamp,String(revision))
    localStorage.setItem(pointer,next)
   }catch(e){
    for(const k of Object.keys(target))target.removeItem(k)
    for(const [k,v] of previous)target.setItem(k,v)
    throw e
   }
  }
  location.reload()
 }
 window.addEventListener('storage',event=>{
  if(event.key===pointer||event.key===(scope?'dekoy:user:'+scope+':':'')+generation)location.reload()
  if(scope)event.stopImmediatePropagation()
 })
 return {scope,store,activate,stamp,generation,currentGeneration,clearViewing,restoreTarget:()=>scoped(scope)}
})()
