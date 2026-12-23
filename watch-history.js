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
  return {...entry(i,h.latest),episode:h.latest,arc:h.arc===true,fresh:h.newEpisode===h.latest}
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
  if(n===history(i).latest)ContinueRow.paint(i)
 }
 function save(ep,position,duration,done=false){
  const {i,episode,arc}=ep,h=history(i)
  const before=h.latest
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
   for(const key of Object.keys(localStorage)){
    if(!key.startsWith(prefix))continue
    const i=MediaModel.key(Number(key.slice(prefix.length)))
    if(JSON.parse(localStorage.getItem(key))?.waiting&&Anime.restore(i))track(i,history(i))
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
 return {entry,latest,bar,save,paint,checkReleases}
})()

// Episode stills and actions share the episode browser's numbering and playback history.
const ContinueRow=(()=>{
 const loads=new Map()
 let popup,trigger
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
   card.context={i,aniId:catalog[i].aniId,arc:p.arc,index,numbers,episode:p.episode}
   paint(i)
   const frame=card.querySelector('.image')
   const img=frame.querySelector('img')
   const sources=[...new Set([ep.still?.replace('/original_untouched/','/medium_landscape/'),ep.still,ep.alternate,img?.getAttribute('src'),...JSON.parse(img?.dataset.backup||'[]')].filter(Boolean))]
   if(!sources.length||sources[0]===img?.getAttribute('src'))return
   const still=new Image()
   still.alt=''
   still.decoding='async'
   still.dataset.backup=JSON.stringify(sources.slice(1))
   still.onerror=()=>nextArtwork(still)
   still.onload=()=>frame.classList.add('ready')
   frame.classList.remove('failed')
   if(img){
    img.onload=img.onerror=null
    img.replaceWith(still)
   }
   else frame.prepend(still)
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
  if(trigger&&!trigger.isConnected)close()
  WatchHistory.checkReleases()
  observer.disconnect()
  for(const card of root.querySelectorAll('.continuing')){
   paint(Number(card.dataset.id))
   if(!card.context)observer.observe(card)
  }
 }
 function close(focus=false){
  popup?.remove()
  trigger?.setAttribute('aria-expanded','false')
  if(focus)trigger?.focus({preventScroll:true})
  popup=trigger=null
 }
 function menu(btn){
  if(btn===trigger)return close(true)
  close()
  trigger=btn
  const card=btn.closest('.card'),i=Number(card.dataset.id)
  const p=WatchHistory.latest(i)
  const options=[['info','Go to details',()=>showEpisodes(i,WatchHistory.latest(i)?.arc)]]
  if(p)options.push(['check','Mark as watched',async()=>{
   if(LocalPlayer.playing(catalog[i].aniId)!=null)return notify('Stop playback before marking as watched')
   if(!card.context)await hydrate(card)
   if(!card.isConnected||WatchHistory.latest(i)?.episode!==p.episode)return
   if(!card.context)return notify('Episode data unavailable. Try again later.')
   if(LocalPlayer.playing(catalog[i].aniId)!=null)return notify('Stop playback before marking as watched')
   WatchHistory.save(card.context,0,p.duration||0,true)
   notify('Marked as watched')
   restore()
  }])
  const index=recent.indexOf(i)
  function restore(){
   const buttons=document.querySelectorAll('[data-continue]')
   ;(buttons[Math.min(index,buttons.length-1)]||$('#feature .ts-button')||$('#brand')).focus({preventScroll:true})
  }
  options.push(['trash','Remove',()=>{finish(i);restore()}])
  popup=document.createElement('div')
  popup.className='resume-menu'
  popup.setAttribute('role','menu')
  popup.setAttribute('aria-label',catalog[i].name)
  for(const [glyph,text,run] of options){
   const action=document.createElement('button')
   action.setAttribute('role','menuitem')
   action.innerHTML=icon(glyph)+text
   action.onclick=()=>{close(true);run()}
   popup.append(action)
  }
  document.body.append(popup)
  btn.setAttribute('aria-expanded','true')
  const rect=card.getBoundingClientRect()
  popup.style.left=Math.max(8,Math.min(rect.left+rect.width*.68,innerWidth-popup.offsetWidth-18))+'px'
  popup.style.top=Math.max(8,Math.min(rect.top+rect.height*.5,innerHeight-popup.offsetHeight-12))+'px'
  popup.firstChild.focus({preventScroll:true})
  popup.onkeydown=e=>{
   if(e.key==='Tab'){close(true);return}
   if(e.key==='Escape'){e.preventDefault();close(true);return}
   const items=[...popup.children]
   const step={ArrowDown:1,ArrowUp:-1}[e.key]
   if(step){
    e.preventDefault()
    items[(items.indexOf(e.target)+step+items.length)%items.length].focus()
   }
  }
 }
 function outside(e){
  if(popup&&!popup.contains(e.target)&&!trigger.contains(e.target))close()
 }
 document.addEventListener('pointerdown',outside)
 document.addEventListener('focusin',outside)
 window.addEventListener('resize',()=>close())
 document.addEventListener('scroll',()=>{if(popup)close(true)},true)
 return {mount,paint,menu}
})()
