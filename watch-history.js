// Episode history belongs to this browser profile. Never retain source IDs, paths or URLs.
const WatchHistory=(()=>{
 const prefix='dekoy:progress:'
 const cache=new Map()
 function history(i){
  if(!cache.has(i)){
   let data
   try{data=JSON.parse(localStorage.getItem(prefix+catalog[i].aniId))}catch{}
   cache.set(i,data?.episodes&&typeof data.episodes==='object'?data:{episodes:{}})
  }
  return cache.get(i)
 }
 function entry(i,n){
  const item=history(i).episodes[n]
  return Number.isFinite(item?.position)&&item.position>=0&&Number.isFinite(item.duration)&&item.duration>=0?item:null
 }
 function latest(i){
  const h=history(i)
  if(!Number.isSafeInteger(h.latest))return
  return {...entry(i,h.latest),episode:h.latest,arc:h.arc===true}
 }
 function description(i){
  const item=latest(i)
  if(!item)return ''
  const label=catalog[i].type==='Movie'?'Movie':'Episode '+item.episode
  return label+(item.position&&item.duration?' · '+Math.max(1,Math.ceil((item.duration-item.position)/60))+' min left':' · Up next')
 }
 function bar(item){
  return item?.done?100:item?.duration?Math.min(100,100*item.position/item.duration):0
 }
 function paint(i,n){
  const item=entry(i,n)
  const tile=document.querySelector('[data-watch="'+i+'-'+n+'"]')
  if(tile){
   tile.style.setProperty('--played',bar(item)+'%')
   tile.querySelector('.watch-state').textContent=item?.done?'Watched':item?.position?'In progress':''
  }
  const card=document.querySelector('[data-continue="'+i+'"]')
  if(card){
   card.style.setProperty('--played',bar(latest(i))+'%')
   card.querySelector('.sub').textContent=description(i)
  }
 }
 function save(ep,position,duration,done=false){
  const {i,episode,arc}=ep,h=history(i)
  const before=h.latest
  h.episodes[episode]={position:done?0:position,duration,done}
  h.arc=arc
  h.latest=done?ep.numbers[ep.index+1]:episode
  persist(prefix+ep.aniId,h)
  if(h.latest!==undefined&&recent[0]!==i){
   Anime.remember(i)
   recent=[i,...recent.filter(k=>k!==i)]
   persist('wanoRecent',recent)
   refreshPersonal(i)
  }else if(h.latest===undefined&&recent.includes(i)){
   recent=recent.filter(k=>k!==i)
   persist('wanoRecent',recent)
   refreshPersonal(i)
  }else if(before!==h.latest)refreshPersonal(i)
  paint(i,episode)
 }
 window.addEventListener('storage',event=>{
  if(event.key==='wanoRecent'){
   recent=read('wanoRecent')
   if(!page)collections()
  }else if(event.key?.startsWith(prefix)){
   for(const i of cache.keys())if(prefix+catalog[i].aniId===event.key){
    cache.delete(i)
    const h=history(i)
    for(const n of Object.keys(h.episodes))paint(i,n)
    break
   }
  }
 })
 return {entry,latest,description,bar,save,paint}
})()
