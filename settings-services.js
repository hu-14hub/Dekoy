const Artwork=(()=>{
 let worker
 const registration=location.protocol==='file:'?null:navigator.serviceWorker?.register('artwork-worker.js').then(()=>navigator.serviceWorker.ready).catch(()=>null)
 async function command(action,v=Preferences.values){
  worker??=(await registration)?.active
  if(!worker)return null
  return new Promise(resolve=>{
   const channel=new MessageChannel()
   const timeout=setTimeout(()=>{channel.port1.close();resolve(null)},6000)
   channel.port1.onmessage=e=>{clearTimeout(timeout);channel.port1.close();resolve(e.data)}
   worker.postMessage({action,limit:parseInt(v.limit),enabled:v.images},[channel.port2])
  })
 }
 function configure(v){return command('configure',v)}
 function metadata(){return Object.keys(sessionStorage).filter(k=>k.startsWith('ani:v1:'))}
 async function display(box){
  const bytes=await command('usage')
  if(!box.isConnected)return
  const meta=metadata().reduce((n,k)=>n+sessionStorage.getItem(k).length*2,0)
  const size=n=>n>=1e9?(n/1e9).toFixed(2)+' GB':n>=1e6?(n/1e6).toFixed(2)+' MB':Math.ceil(n/1000)+' KB'
  const limit=Preferences.values.limit
  const percent=n=>Math.min(100,n/1e7/parseInt(limit))
  box.innerHTML='<span class="big">'+size(bytes+meta)+'</span> of '+limit+
   '<div class="meter"><i style="background:#a691ff;width:'+percent(bytes)+'%"></i><i style="background:#64ced4;width:'+percent(meta)+'%"></i></div>'+
   '<div class="key"><i style="background:#a691ff"></i>Artwork<b>'+(bytes===null?'Unavailable':size(bytes))+'</b></div>'+
   '<div class="key"><i style="background:#64ced4"></i>Metadata<b>'+size(meta)+'</b></div><button class="act">Clear cache</button>'
  box.querySelector('button').onclick=async e=>{
   e.target.disabled=true
   for(const k of metadata())sessionStorage.removeItem(k)
   Anime.clearCache()
   await command('clear')
   display(box)
  }
 }
 const v=Preferences.values
 if(v.clean)command('clear')
 configure(v)
 addEventListener('pagehide',()=>{if(v.clean){worker?.postMessage({action:'clear'});for(const k of metadata())sessionStorage.removeItem(k)}})
 return {configure,display}
})()

// Release alerts run while DEKOY is open. Use the same paced AniList client as Profile.
const Reminders=(()=>{
 const v=Preferences.values
 let timer,events=[],generation=0,cursor=0
 const key='dekoy:seen-alerts'
 let seen=[]
 try{const data=JSON.parse(ProfileCache.store.getItem(key));if(Array.isArray(data))seen=data.slice(-500)}catch{}
 let audio
 function enableSound(){
  if(!v.sound)return
  try{audio??=new AudioContext();audio.resume().catch(()=>{})}catch{}
 }
 document.addEventListener('click',enableSound)
 function show(id,message){
  if(seen.includes(id)||LocalPlayer.busy()||document.hidden)return
  seen=[...seen.slice(-499),id]
  try{ProfileCache.store.setItem(key,JSON.stringify(seen))}catch{}
  notify(message)
  if(v.sound&&audio){
   const tone=audio.createOscillator(),gain=audio.createGain()
   gain.gain.value=.08
   gain.gain.exponentialRampToValueAtTime(.0001,audio.currentTime+.25)
   tone.frequency.value=690
   tone.connect(gain).connect(audio.destination)
   tone.start();tone.stop(audio.currentTime+.26)
  }
 }
 function tick(now=Date.now()){
  const lead={'At release':0,'15 min before':900,'1 hour before':3600}[v.when]
  for(const e of events){
   if(e.sequel){
    if(v.season)show('season:'+e.sequel,'New season announced · '+e.name)
    continue
   }
   const t=e.airingAt-now/1000
   if(!v.alerts||t>lead||t< -900)continue
   const i=saved.find(i=>catalog[i].aniId===e.mediaId)
   if(i!==undefined)show(e.mediaId+':'+e.episode,catalog[i].name+' · Episode '+e.episode+(t<=0?' is out now':' airs in '+Math.ceil(t/60)+' min'))
  }
 }
 async function refresh(){
  const run=++generation
  clearTimeout(timer)
  events=[]
  if(!saved.length||(!v.alerts&&!v.season))return
  const ids=[...saved],now=Math.floor(Date.now()/1000),entries=[]
  timer=setTimeout(refresh,10*60000)
  if(v.alerts)for(let n=0;n<ids.length&&run===generation;n+=40){
   try{entries.push(...await Anime.calendar(ids.slice(n,n+40).map(i=>catalog[i].aniId),now-900,now+4800))}catch{}
  }
  if(run!==generation)return
  events=entries
  tick()
  if(v.season){
   for(let n=0;n<Math.min(4,ids.length)&&run===generation;n++){
    const i=ids[cursor++%ids.length]
    try{
     const {item}=await Anime.details(i)
     for(const rel of item.relations||[]){
      const c=catalog[rel.id]
      if(rel.kind==='SEQUEL'&&c?.status==='NOT_YET_RELEASED'&&c.type==='Series')entries.push({sequel:c.aniId,name:c.name})
     }
    }catch{}
   }
   if(run===generation)tick()
  }
 }
 addEventListener('DOMContentLoaded',refresh)
 setInterval(()=>tick(),15000)
 return {refresh,enableSound}
})()
