// Episode history belongs to this browser profile. Never retain source IDs, paths or URLs.
const WatchHistory=(()=>{
 const prefix='dekoy:progress:'
 const cache=new Map()
 function history(i){
  if(!cache.has(i)){
   let data
   try{data=JSON.parse(ProfileCache.store.getItem(prefix+catalog[i].aniId))}catch{}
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
  return {...entry(i,h.latest),episode:h.latest,arc:h.arc===true,fresh:h.newEpisode===h.latest}
 }
 function bar(item){
  return item?.done?100:item?.duration?Math.min(100,100*item.position/item.duration):0
 }
 function paint(i,n){
  const item=entry(i,n)
  const tile=document.querySelector('[data-watch="'+i+'-'+n+'"]')
  if(tile){
   tile.classList.toggle('done',Boolean(item?.done))
   tile.style.setProperty('--played',bar(item)+'%')
   tile.querySelector('.watch-state').textContent=item?.done?'Watched':item?.position?'In progress':''
  }
  if(n===history(i).latest)ContinueRow.paint(i)
 }
 function save(ep,position,duration,done=false){
  const {i,episode,arc}=ep,h=history(i)
  if(duration>0&&position/duration*100>=Preferences.values.watched.replace('%',''))done=true
  const before=h.latest
  h.updated=Date.now()
  h.episodes[episode]={position:done?0:position,duration,done}
  h.arc=arc
  h.latest=done?ep.numbers.slice(ep.index+1).find(n=>!entry(i,n)?.done):episode
  delete h.newEpisode
  delete h.waiting
  if(done&&h.latest===undefined&&!arc&&catalog[i].type!=='Movie'&&catalog[i].status==='RELEASING'){
   h.waiting=ep.numbers.at(-1)+1
   h.checkAfter=Date.now()+30*60000
   Anime.remember(i)
  }
  track(i,h)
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
  if(before!==h.latest)document.querySelector('.episode-list')?.dispatchEvent(new Event('episode-progress'))
 }
 // Only recheck unfinished broadcasts after the last available episode.
 const pending=new Set()
 function track(i,h){
  if(h.waiting)pending.add(i)
  else pending.delete(i)
 }
 async function checkReleases(){
  if(document.hidden||page!==0)return
  for(const i of pending){
   const h=history(i)
   if(!h.waiting||h.checkAfter>Date.now())continue
   h.checkAfter=Date.now()+30*60000
   try{
    const {item}=await Anime.details(i)
    if(history(i)!==h||!h.waiting)continue
    const aired=item.nextEpisode?item.nextEpisode-1:item.status==='FINISHED'?item.episodes:null
    if(aired>=h.waiting){
     h.latest=h.waiting
     h.newEpisode=h.latest
     delete h.waiting
     pending.delete(i)
     persist(prefix+item.aniId,h)
     recent=[i,...recent.filter(k=>k!==i)]
     persist('wanoRecent',recent)
     refreshPersonal(i)
    }else if(item.status==='FINISHED'&&aired){
     delete h.waiting
     pending.delete(i)
     persist(prefix+item.aniId,h)
    }
   }catch{/* Keep the subscription for the next check. */}
  }
 }
 window.addEventListener('load',()=>{
  try{
   for(const key of Object.keys(ProfileCache.store)){
    if(!key.startsWith(prefix))continue
    const i=MediaModel.key(Number(key.slice(prefix.length)))
    if(JSON.parse(ProfileCache.store.getItem(key))?.waiting&&Anime.restore(i))track(i,history(i))
   }
  }catch{}
  checkReleases()
 })
 document.addEventListener('visibilitychange',checkReleases)
 setInterval(checkReleases,30*60000)
 window.addEventListener('storage',event=>{
  if(event.key==='wanoRecent'){
   recent=read('wanoRecent')
   if(!page)collections()
  }else if(event.key?.startsWith(prefix)){
   const id=MediaModel.key(Number(event.key.slice(prefix.length)))
   if(!Anime.restore(id))return
   const before=cache.get(id)?.latest
   cache.delete(id)
   const h=history(id)
   track(id,h)
   if(before!==h.latest&&recent.includes(id))refreshPersonal(id)
   if(h.latest!=null)ContinueRow.paint(id)
   for(const tile of document.querySelectorAll('[data-watch^="'+id+'-"]'))paint(id,Number(tile.dataset.watch.split('-').pop()))
  }
 })
 function completion(i,h=history(i)){
  const c=catalog[i],range=h.arc&&episodeRanges[c.aniId]
  const first=range?range.first:1
  const total=range?range.last-range.first+1:c.type==='Movie'?1:Number(c.episodes)||0
  // A missing next episode can also mean the viewer skipped to the finale.
  let complete=Number.isSafeInteger(total)&&total>0&&!h.waiting&&c.status!=='RELEASING'
  for(let n=first;complete&&n<first+total;n++)complete=!!h.episodes?.[n]?.done
  return {total,complete}
 }
 return {entry,latest,bar,save,paint,checkReleases,completion,completed:i=>completion(i).complete}
})()

// Episode stills and actions share the episode browser's numbering and playback history.
const ContinueRow=(()=>{
 const loads=new Map()
 function load(i,arc){
  const key=i+':'+arc
  for(const [k,v] of loads)if(v.until<=Date.now())loads.delete(k)
  const cached=loads.get(key)
  if(cached?.until>Date.now()&&cached.next===catalog[i].nextEpisode)return cached.promise
  const promise=(async()=>{
   let c=catalog[i]
   if(!arc&&!c.streams&&(!EpisodeSource.hasLocal(c.aniId)||episodeRanges[c.aniId]||c.status==='RELEASING')&&c.type!=='Movie'){
    try{c=(await Anime.details(i)).item}catch{}
   }
   const rows=await EpisodeSource.load(c,arc)
   const first=arc?episodeRanges[c.aniId].first:1
   return {rows,numbers:rows.map((row,n)=>row.num??first+n)}
  })()
  loads.set(key,{promise,next:catalog[i].nextEpisode,until:Date.now()+300000})
  promise.catch(()=>loads.delete(key))
  return promise
 }
 function paint(i){
  const card=document.querySelector('.continuing[data-id="'+i+'"]')
  if(!card)return
  const p=WatchHistory.latest(i),c=catalog[i],ep=card.episode
  const remaining=p?.position&&p.duration?Math.max(1,Math.ceil((p.duration-p.position)/60)):0
  const age=Date.now()-Date.parse(ep?.date)
  const fresh=p&&!p.position&&(p.fresh||age>=0&&age<7*86400000)
  const badge=card.querySelector('.resume-status')
  badge.textContent=remaining?remaining+' min left':!p||p.position?'Continue':fresh?'New Episode':'Next Up'
  badge.classList.toggle('new',!!fresh)
  const line=card.querySelector('.watch-line')
  line.hidden=!remaining
  card.style.setProperty('--played',WatchHistory.bar(p)+'%')
  const season=Number(ep?.season)||Number(c.name.match(/season\s+(\d+)/i)?.[1])
  const number=c.type==='Movie'?'Movie':!p?'':season>0?'S'+season+' E'+p.episode:'Episode '+p.episode
  card.querySelector('.resume-number').textContent=number
  const name=ep?.name&&ep.name!==c.name?ep.name:!p&&c.provider?'Continue on '+c.provider:''
  card.querySelector('.resume-title').textContent=name
  card.querySelector('.resume-art').title=[c.name,number,name].filter(Boolean).join(' · ')
 }
 async function hydrate(card){
  const i=Number(card.dataset.id),p=WatchHistory.latest(i)
  if(!p)return
  try{
   const {rows,numbers}=await load(i,p.arc)
   if(!card.isConnected)return
   const index=numbers.indexOf(p.episode)
   if(index<0)return
   const ep=rows[index]
   card.episode=ep
   paint(i)
   // Keep portrait artwork when the episode metadata arrives.
   still.src=sources[0]
  }catch{/* Keep the series artwork and the saved episode number. */}
 }
 const observer=new IntersectionObserver(entries=>{
  for(const entry of entries)if(entry.isIntersecting){
   observer.unobserve(entry.target)
   hydrate(entry.target)
  }
 },{rootMargin:'500px'})
 function mount(root){
  WatchHistory.checkReleases()
  observer.disconnect()
  for(const card of root.querySelectorAll('.continuing')){
   paint(Number(card.dataset.id))
   if(!card.episode)observer.observe(card)
  }
 }
 function remove(i){
  const index=recent.indexOf(i)
  if(index<0)return
  const offset=$('.resume-grid')?.scrollLeft||0
  finish(i)
  const rail=$('.resume-grid')
  if(rail)rail.scrollTo({left:offset,behavior:'instant'})
  const cards=document.querySelectorAll('[data-continue]')
  const next=cards[Math.min(index,cards.length-1)]
  const focus=next||$('#personal .heading button')||$('#discover .heading button')||$('#brand')
  focus.focus({preventScroll:true})
  if(next)next.scrollIntoView({block:'nearest',inline:'nearest'})
 }
 return {mount,paint,remove}
})()
