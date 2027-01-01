const ProfileMirror=(()=>{
 const desktop=location.origin==='http://127.0.0.1:4180'
 const {store,scope,stamp}=ProfileCache,binding='dekoy:device-binding'
 let key,revision=0,ready=false,dirty=false,timer,pending,blocked=false,switching=false,poll,checking=false
 let status={enabled:false,scope:'',state:'starting'},label=desktop?'Checking local backup…':'Browser storage only'
 const populated=()=>Object.keys(store).some(k=>/^(?:wanoList|wanoRecent|dekoy:(?:progress:\d+|profile|history-generation|activity|settings:v1|autoplay|playback-source|smart-providers))$/.test(k))
 function display(text){
  if(text)label=text
  const el=document.getElementById('profile-storage')
  if(el){
   el.textContent=label
   el.classList.toggle('ready',label==='Local backup ready'||label==='Backed up on this device')
  }
 }
 function inform(values){
  status={...status,...values}
  window.dispatchEvent(new Event('dekoy-account'))
 }
 async function request(data,account=Boolean(scope)){
  const response=await fetch('/profile',{method:'POST',headers:{'Content-Type':'application/json','X-Dekoy-Profile':key},
   body:JSON.stringify({account,scope,...data}),cache:'no-store',redirect:'error',credentials:'omit',signal:AbortSignal.timeout(account?65000:8000)})
  const r=await response.json()
  if(!response.ok){
   if(response.status===409)blocked=true
   throw Object.assign(Error('Profile request failed'),{kind:r.error||'offline'})
  }
  if(account&&!r.enabled&&data.action!=='status')throw Error('Not configured')
  return r
 }
 function failed(){
  display(blocked?'Another session changed this backup. Export before reloading.':'Local backup unavailable. Keep a manual export.')
 }
 function later(ms){
  if(!scope||switching||status.state==='conflict')return
  clearTimeout(poll);poll=setTimeout(()=>sync(),ms)
 }
 let lastPush=0
 async function flush(){
  if(pending)return pending
  if(!ready||!dirty||blocked||switching)return
  dirty=false
  pending=(async()=>{
   try{
    const data=LibraryTransfer.snapshot()
    const r=await request({action:'save',revision,data})
    revision=r.revision
    store.setItem(stamp,String(revision))
    display('Backed up on this device')
    if(scope&&status.state!=='conflict'){
     inform({state:'pending'})
     later(Math.max(1500,30000-(Date.now()-lastPush)))
    }
   }catch{dirty=true;failed()}
   finally{
    if(dirty&&!blocked){clearTimeout(timer);timer=setTimeout(flush,5000)}
   }
  })()
  try{await pending}finally{pending=null}
 }
 function schedule(){
  if(!desktop||blocked||switching)return
  dirty=true
  if(scope&&ready&&status.state==='synced')inform({state:'pending'})
  if(ready&&!pending){clearTimeout(timer);timer=setTimeout(flush,500)}
 }
 function switchTo(next,data,rev){
  switching=true
  try{ProfileCache.activate(next,data,rev)}catch(e){switching=false;throw e}
 }
 async function sync(choice){
  if(!scope||!ready||blocked||checking||switching||status.state==='conflict'&&!choice)return
  checking=true
  try{
   if(pending)await pending
   await flush()
   if(dirty||pending||switching)return
   const base=revision
   const deferPull=LocalPlayer.busy()||Boolean(document.querySelector('.db-editor,.db-form'))
   const r=await request({action:'sync',revision,choice,expected:status.remote,deferPull})
   if(switching)return
   if(r.state==='waiting'){inform({state:'waiting'});return}
   if(r.state==='conflict'){inform({state:'conflict',remote:r.remote});return}
   if(r.data){
    if(dirty||pending||base!==revision){blocked=true;failed();inform({state:'changed'});return}
    if(LocalPlayer.busy()||document.querySelector('.db-editor,.db-form')){
     inform({state:'waiting'});return
    }
    switchTo(scope,r.data,r.revision)
    return
   }
   if(r.state==='uploaded')lastPush=Date.now()
   inform({state:dirty||pending||base!==revision?'pending':'synced'})
  }catch(e){
   if(e.kind==='expired'||e.kind==='changed'){switchTo('',null,0);return}
   inform({state:'offline'})
  }finally{
   checking=false
   later(status.state==='waiting'?10000:status.state==='pending'?30000:120000)
  }
 }
 async function clearHistory(){
  if(pending)await pending
  if(LocalPlayer.busy())throw Error('Stop playback before clearing watch history.')
  if(blocked)throw Error('Reload DEKOY to refresh this profile before clearing.')
  if(switching||checking||desktop&&!ready)throw Error('Profile sync is busy. Try again in a moment.')
  const data=LibraryTransfer.snapshot(true)
  switching=true
  try{
   // Commit the reset to the durable local mirror before invalidating the renderer.
   // The normal startup sync retries unsent account changes after an offline clear.
   const result=desktop?await request({action:'save',revision,data}):null
   ProfileCache.clearViewing(data.historyGeneration)
   if(result)store.setItem(stamp,String(result.revision))
   location.reload()
  }catch{
   switching=false
   if(dirty)schedule()
   later(10000)
   throw Error('Could not confirm the reset. Reload DEKOY and try again.')
  }
 }
 async function auth(input){
  if(!desktop||!key||switching||LocalPlayer.busy())throw Object.assign(Error(),{kind:'busy'})
  await flush()
  if(dirty||pending||blocked)throw Object.assign(Error(),{kind:'save'})
  const r=await request(input,true)
  if(['waiting','newPassword','confirmGoogle','reset','emailSent','confirm'].includes(r.state)||input.action==='cancelFlow')return r
  if(!scope&&r.scope)await Preferences.preserveGuest()
  if(!r.scope){switchTo('',null,0);return r}
  const local=await request({action:'read',scope:r.scope},true)
  switchTo(r.scope,local.data,local.revision)
  return r
 }
 async function start(){
  try{
   await Preferences.ready()
   key=localStorage.getItem(binding)
   if(!key){
    key=Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('')
    localStorage.setItem(binding,key)
   }
   if(!/^[a-f0-9]{64}$/.test(key))throw Error()
   const session=await request({action:'status'},true)
   if(session.scope!==scope){
    if(!session.scope)return switchTo('',null,0)
    const local=await request({action:'read',scope:session.scope},true)
    return switchTo(session.scope,local.data,local.revision)
   }
   const r=await request({action:'read'})
   revision=r.revision
   // Recover a reset committed just before a crash or a missed storage event.
   if((r.data?.historyGeneration||0)>ProfileCache.currentGeneration){
    if(scope)return switchTo(scope,r.data,revision)
    ProfileCache.clearViewing(r.data.historyGeneration)
    LibraryTransfer.merge(r.data,ProfileCache.restoreTarget(),true)
    store.setItem(stamp,String(revision));location.reload();return
   }
   if(r.data&&!populated()&&!dirty){
    if(scope)return switchTo(scope,r.data,revision)
    LibraryTransfer.merge(r.data);store.setItem(stamp,String(revision));location.reload();return
   }
   ready=true
   inform({...session,state:scope?'pending':'guest'})
   if(r.data&&Number(store.getItem(stamp))!==revision)revision=Number(store.getItem(stamp))||0
   if(populated())schedule()
   else display('Local backup ready')
   if(scope)await sync()
  }catch{failed();inform({state:'offline'})}
 }
 if(desktop){
  Preferences.initialize()
  window.addEventListener('load',start,{once:true})
  window.addEventListener('pagehide',flush)
  window.addEventListener('online',()=>sync())
  document.addEventListener('visibilitychange',()=>{if(document.hidden)flush();else if(Date.now()-lastPush>30000)sync()})
 }
 return {clearHistory,schedule,display,flush,auth,sync,get status(){return status},desktop}
})()
