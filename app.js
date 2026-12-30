const $=s=>document.querySelector(s), main=$('main'), modal=$('dialog')
const paths={
 retry:'M3 10a9 9 0 1 1 1 7M3 4v6h6',
 alert:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v6m0 3v.2',
 warning:'M12 3L2 21h20zM12 10v4m0 3v.1',
 saved:'M5 3h14v18l-7-5-7 5zM9 9l2 2 4-4',
 filters:'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
 sort:'M3 5h11M3 10h8M3 15h5M18 5v15m-4-4 4 4 4-4',
 pause:'M8 5v14M16 5v14',
 trailer:'M3 9h18v10q0 2-2 2H5q-2 0-2-2ZM3 9L2 5l18-3 1 4ZM8 4l3 3M14 3l3 3M10 12l5 3-5 3Z',
 home:'M3 10L12 3l9 7v10H15v-7H9v7H3Z',
 series:'M3 5h18v13H3ZM9 21h6',
 film:'M3 8h18v12H3ZM3 8L2 4l18-3 1 4ZM8 3l3 3M14 2l3 3',
 list:'M5 3h14v18l-7-5-7 5Z',
 external:'M14 4h6v6M20 4l-10 10M10 5H4v15h15v-6',
 
 search:'M17 17l5 5M19 10.8a8.2 8.2 0 1 1-16.4 0 8.2 8.2 0 1 1 16.4 0',
 play:'M5 4Q5 1 8 3L21 11Q23 12 21 13L8 21Q5 23 5 20Z',
 plus:'M12 3v18M3 12h18',check:'M3 12l6 6L21 5',close:'M5 5l14 14M19 5L5 19',
 info:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v6M12 7v.4',
 left:'M15 5l-7 7 7 7', right:'M9 5l7 7-7 7'}
const icon=k=>`<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="${k==='play'?'currentColor':'none'}" stroke="currentColor" stroke-width="1.85" stroke-linejoin="round" stroke-linecap="round"><path d="${paths[k]}"/></svg>`

const routes={0:'home',4:'browse',3:'my-list',5:'profile'}
const navIcons={
 home:'<path fill="currentColor" stroke="none" fill-rule="evenodd" d="M2.3 10.7Q2.3 9 3.7 7.9L10 2.9Q12 1.35 14 2.9L20.3 7.9Q21.7 9 21.7 10.7L21 18.3Q20.7 21.5 17.5 21.5H6.5Q3.3 21.5 3 18.3ZM10 10.2Q9.4 9.9 9.4 10.7V17Q9.4 17.8 10.1 17.4L15.5 14.3Q16.2 13.85 15.5 13.4Z"/>',
 search:'<circle cx="12" cy="12" r="9.4"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M17.8 6.2 14 14 6.2 17.8 10 10ZM13.3 12a1.3 1.3 0 1 0-2.6 0 1.3 1.3 0 1 0 2.6 0"/>',
 list:'<path d="M8 2.5h8M5 6h14"/><rect x="2.6" y="9.5" width="18.8" height="11.8" rx="3"/><path d="M9.5 15.4h5M12 12.9v5"/>',
 profile:'<circle cx="12" cy="7" r="4.2"/><path d="M4 20.7v-1.4c0-3.5 3.3-5.2 8-5.2s8 1.7 8 5.2v1.4Z"/>'
}
const navIcon=key=>`<svg aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" fill="none">${navIcons[key]}</svg>`
const navigation=[[0,'home'],[4,'search'],[3,'list'],[5,'profile']]
let features=[]
const isWano=i=>i===0&&features===offlineFeatures
let page,slide=0,timer,opener,limited=false
function read(key){
 try{
  const value=JSON.parse(ProfileCache.store.getItem(key)||'[]')
  if(!Array.isArray(value))throw Error()
  return [...new Set(value.filter(Anime.restore))]
 }catch{limited=true;return []}
}
let saved=read('wanoList'),recent=read('wanoRecent')
function loadError(message,retry=''){
 return `<div class="load-error">${icon('alert')}<span>${esc(message)}</span><button type="button" class="retry" onclick="${esc(retry)}">${icon('retry')}Retry</button></div>`
}
function notify(message,symbol='info'){
 const feedback=modal.open&&modal.querySelector('.feedback')
 const el=feedback||$('#notice')
 el.dataset.symbol=symbol
 el.innerHTML=icon(symbol)
 el.append(document.createTextNode(message))
 if(feedback){
  el.getAnimations().forEach(animation=>{if(animation.animationName==='hide-feedback')animation.currentTime=0})
  return
 }
 el.classList.add('visible')
 clearTimeout(timer)
 timer=setTimeout(()=>el.classList.remove('visible'),2800)
}
function persist(key,value,message,symbol){
 try{ProfileCache.store.setItem(key,JSON.stringify(value));ProfileMirror.schedule()}
 catch{limited=true;symbol='warning';message='Storage unavailable. Changes last until you reload.'}
 if(message)notify(message,symbol)
}
function round(symbol,label,handler,extra=''){
 return `<button class="round ${extra}" aria-label="${label}" data-tip="${label}" onclick="${handler}">${icon(symbol)}</button>`
}
function media(i,priority=false,live=false){
 const item=catalog[i]
 return `<div class="image" style="--position:${item.position}%"><img alt="" src="${esc(priority&&!live&&ids.includes(i)?'art/'+item.aniId+'.jpg':item.image)}" ${priority?'fetchpriority="high"':'loading="lazy"'} onload="this.parentNode.classList.add('ready')" onerror="imageFallback(this,${i})"><span>Artwork unavailable</span></div>`
}
function save(i){
 Anime.remember(i)
 const added=!saved.includes(i)
 saved=added?[i,...saved]:saved.filter(n=>n!==i)
 persist('wanoList',saved,added?'Added to My List':'Removed from My List',added?'saved':'list')
 document.querySelectorAll('.save'+i).forEach(btn=>{
  btn.setAttribute('aria-pressed',String(added))
  btn.ariaLabel=added?'Remove from My List':'Add to My List'
  if(btn.classList.contains('card-save'))btn.title=btn.ariaLabel
  else btn.dataset.tip=btn.ariaLabel
 })
 const active=document.activeElement
 const card=active.closest('.card')
 const index=card?[...card.parentNode.children].indexOf(card):-1
 const section=card?.closest('.collection')?.querySelector('h2')?.textContent
 if(page===3)grid()
 if(page===4)markBrowseCards()
 if(!page)collections()
 if(card&&!active.isConnected){
  const root=page===3||page===4?$('.results'):[...document.querySelectorAll('#personal .collection')].find(el=>el.querySelector('h2').textContent===section)
  const items=root?.querySelectorAll('.card')
  const next=items?.[Math.min(index,items.length-1)]
  ;(root?.querySelector('.card[data-id="'+i+'"] .card-save')||next?.querySelector('.card-open')||$('.empty button')||$('#hero .ts-button'))?.focus({preventScroll:true})
 }
}
const animeURL=id=>'https://anilist.co/anime/'+id
function externalAction(i){
 const c=catalog[i]
 if(c.url)return round('external','Watch on '+c.provider,'watch('+i+')','provider-action')
 return `<a class="round provider-action" aria-label="View on AniList" data-tip="View on AniList" href="${animeURL(c.aniId)}" target="_blank" rel="noopener noreferrer">${icon('external')}</a>`
}
function bookmarkIcon(){
 return '<svg class="bookmark-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v15.6q0 1-1 .45L12 17l-6 4.05q-1 .55-1-.45Z"/><path class="saved-tick" d="m9 10 2 2 4-4"/></svg>'
}
function detailIcons(i,home=false){
 const has=saved.includes(i)
 const label=has?'Remove from My List':'Add to My List'
 const showTrailer=!home||trailerSource(catalog[i].trailer)
 const trailer=showTrailer?`<button class="${home?'hero-trailer':'trailer-action'}" aria-label="Play Trailer" title="Play Trailer"
  onclick="${home?'details('+i+');':''}playTrailer(${i})"${home?'':' hidden'}><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="3.5"/><path fill="currentColor" stroke="none" d="M10 8.7Q10 8.2 10.6 8.5l5.1 3.1q.7.4 0 .8l-5.1 3.1q-.6.3-.6-.2Z"/></svg></button>`:''
 return `<div class="detail-icons">
  <button class="save${i} detail-bookmark" aria-pressed="${has}" aria-label="${label}" data-tip="${label}" onclick="save(${i})">${bookmarkIcon()}</button>
  ${trailer}
 </div>`
}
function actions(i){
 const progress=WatchHistory.latest(i)
 const external=recent.includes(i)&&catalog[i].url&&!progress
 const resume=progress?.position&&!progress.done
 const playLabel=external?'Continue':progress?.done?'Rewatch Now':resume?'Resume':'Watch Now'
 const action=resume?`resumeSavedEpisode(${i})`:`${external?'continueTitle':'showEpisodes'}(${i}${isWano(i)?',true':''})`
 const playButton=`<button class="ts-button" onclick="${action}">${icon('play')} ${playLabel}</button>`
 return `<div class="actions">${playButton}${detailIcons(i,true)}</div>`
}
function runtimeText(duration){
 return duration>=60?Math.floor(duration/60)+'h'+(duration%60?' '+duration%60+'m':''):duration>0?duration+' min':''
}
function metadata(i){
 const {year,season,episodes,format,type,duration,genres,description}=catalog[i]
 const kind=format==='TV'?'TV Series':type
 const length=type==='Movie'?runtimeText(duration):episodes?episodes+' Episode'+(episodes===1?'':'s'):runtimeText(duration)
 const line=fields=>fields.some(Boolean)?'<div class="meta">'+fields.filter(Boolean).map(value=>'<span>'+esc(value)+'</span>').join('')+'</div>':''
 return line([kind,length,[human(season),year].filter(Boolean).join(' ')])+
  (description?'<p>'+esc(description)+'</p>':'')+line(genres.slice(0,2))
}
// The fill animation is also the slide clock, so pause and resume never drift.
let rotation,heroVisible=false,paused=matchMedia('(prefers-reduced-motion: reduce)').matches
function syncRotation(){
 if(!rotation)return
 const hold=paused||!heroVisible||document.hidden||modal.open||$('#feature').contains(document.activeElement)
 $('#feature').setAttribute('aria-live',hold?'polite':'off')
 if(hold)rotation.pause()
 else rotation.play()
}
const heroObserver=new IntersectionObserver(entries=>{
 for(const entry of entries)if(entry.target===$('#hero')){
  heroVisible=entry.isIntersecting
  syncRotation()
 }
})
document.addEventListener('visibilitychange',syncRotation)
new MutationObserver(syncRotation).observe(modal,{attributes:true,attributeFilter:['open']})
function toggleRotation(btn){
 paused=!paused
 btn.innerHTML=icon(paused?'play':'pause')
 btn.dataset.tip=paused?'Resume carousel':'Pause carousel'
 btn.setAttribute('aria-label',btn.dataset.tip)
 syncRotation()
}
function startRotation(){
 rotation?.cancel()
 rotation=null
 if(features.length<2)return
 const fill=$('#hero .dots [aria-pressed=true] span')
 rotation=fill.animate([{transform:'scaleX(0)'},{transform:'scaleX(1)'}],{duration:8000,fill:'both'})
 rotation.onfinish=()=>{
  if(rotation?.playState==='finished')feature(slide+1)
 }
 syncRotation()
}
function setFeatures(list){
 const lineup=list.length?list:offlineFeatures
 const dots=$('#hero .dots')
 if($('#feature h1')&&lineup.length===features.length&&
    lineup.every((id,j)=>id===features[j])&&
    (lineup===offlineFeatures)===(features===offlineFeatures))return
 const focused=dots.contains(document.activeElement)
 const current=features[slide]
 features=lineup
 slide=Math.max(0,features.indexOf(current))
 dots.innerHTML=features.map((i,j)=>`<button aria-label="Feature ${esc(isWano(i)?names[0]:catalog[i].name)}, ${j+1} of ${features.length}" aria-controls="feature" onclick="feature(${j})"><span></span></button>`).join('')
 dots.hidden=$('#hero .arrows').hidden=features.length<2
 $('#feature').removeAttribute('aria-busy')
 feature(slide,true)
 if(focused)dots.children[slide].focus({preventScroll:true})
}
function feature(n,refresh=false){
 if(!features.length)return
 const panel=$('#feature')
 const next=(n+features.length)%features.length
 if(!refresh&&next===slide&&panel.childElementCount)return
 const actionIndex=[...panel.querySelectorAll('button')].indexOf(document.activeElement)
 slide=next
 const i=features[slide]
 const arc=isWano(i)
 const heroName=arc?names[0]:catalog[i].name
 const previous=panel.querySelector('.scene:last-of-type')
 panel.innerHTML=`<div class="scene scene${i}">${media(i,true,features!==offlineFeatures)}</div>
 <article><h1 aria-label="${esc(heroName)}" class="${heroName.length>35?'long-title':''}">${esc(heroName)}</h1>${metadata(i)}${actions(i)}</article>`
 // Use the image that actually loaded, including local fallback artwork.
 const artwork=panel.querySelector('.scene img')
 artwork.addEventListener('load',()=>{
  if(artwork.isConnected&&!artwork.closest('[aria-hidden="true"]')){
   main.style.setProperty('--backdrop','url('+JSON.stringify(artwork.currentSrc)+')')
  }
 },{once:true})
 artwork.addEventListener('error',()=>{
  if(artwork.hidden&&artwork.isConnected&&!artwork.closest('[aria-hidden="true"]'))main.style.removeProperty('--backdrop')
 })

 if(previous){
  previous.setAttribute('aria-hidden','true')
  panel.prepend(previous)
  setTimeout(()=>previous.remove(),420)
 }
 document.querySelectorAll('.dots button').forEach((btn,j)=>{
  btn.setAttribute('aria-pressed',slide===j)
  btn.tabIndex=slide===j?0:-1
 })
 startRotation()
 if(actionIndex>=0)(panel.querySelectorAll('button')[actionIndex]||panel.querySelector('button')).focus({preventScroll:true})
}
function home(){
 main.innerHTML=`<div id="hero" role="region" aria-label="Featured anime">
 <div id="feature" aria-live="off" aria-busy="true"><article><p role="status">Loading featured anime…</p></article></div>
 <div class="arrows" hidden>
 ${round('left','Previous','feature(slide-1)')}
 <div class="dots" role="group" aria-label="Choose a feature" aria-keyshortcuts="ArrowLeft ArrowRight Home End" hidden></div>
 ${round('right','Next','feature(slide+1)')}
 ${round(paused?'play':'pause',paused?'Resume carousel':'Pause carousel','toggleRotation(this)','rotation')}
 </div></div>
 <div id="personal"></div><div id="discover"></div>`
 heroObserver.observe($('#hero'))
 $('#feature').onfocusin=syncRotation
 $('#feature').onfocusout=()=>queueMicrotask(syncRotation)
 if(features.length)setFeatures(features)
 collections()
 discover()
 let start
 $('#hero').ontouchstart=e=>start=e.touches[0]
 $('#hero').ontouchend=e=>{
  const end=e.changedTouches[0],dx=start.clientX-end.clientX
  if(Math.abs(dx)>60&&Math.abs(dx)>Math.abs(start.clientY-end.clientY)*2)feature(slide+Math.sign(dx))
 }
}
function cardArt(i,wide){
 const c=catalog[i]
 const local=ids.includes(i)
 const sources=wide?[c.banner,local&&'art/'+c.aniId+'.jpg']:
  [c.poster,local&&localPoster(i),c.cover]
 const urls=[...new Set(sources.filter(Boolean))]
 return `<span class="image${urls.length?'':' failed'}" style="--position:${wide?c.position:50}%">
  ${urls.length?`<img src="${esc(urls.shift())}" alt="" loading="lazy" decoding="async"
    data-backup="${esc(JSON.stringify(urls))}" onload="this.parentNode.classList.add('ready')" onerror="nextArtwork(this)">`:''}
  <span aria-hidden="true">${icon(wide?'series':'film')}Artwork unavailable</span></span>`
}
function nextArtwork(img){
 const remaining=JSON.parse(img.dataset.backup)
 if(remaining.length){
  img.src=remaining.shift()
  img.dataset.backup=JSON.stringify(remaining)
 }else{
  img.hidden=true
  img.parentNode.classList.add('failed')
 }
}
function cardBookmark(i){
 const has=saved.includes(i)
 const label=has?'Remove from My List':'Add to My List'
 return `<button class="card-save save${i}" aria-pressed="${has}" aria-label="${label}" title="${label}" onclick="save(${i})">
    ${bookmarkIcon()}
   </button>`
}
function continueCard(i){
 const c=catalog[i],p=WatchHistory.latest(i),title=esc(c.name)
 return `<div class="card continuing" data-id="${i}" data-episode="${p?.episode??''}">
  <button class="resume-art" data-continue="${i}" onclick="resumeSavedEpisode(${i})">
   <span class="pic">${cardArt(i,false)}<span class="watch-line"></span></span>
   <span class="card-copy">
    <strong>${title}</strong>
    <span class="resume-meta"><span class="resume-number"></span><span class="resume-status"></span></span>
    <span class="resume-title"></span>
   </span>
  </button>
  <button class="resume-remove" aria-label="Remove ${title} from Continue Watching" onclick="ContinueRow.remove(${i})">${icon('close')}</button>
 </div>`
}
function cards(list,continuing=false,wide=false){
 if(continuing)return list.map(continueCard).join("")
 return list.map(i=>{
  const c=catalog[i]
  const title=esc(c.name)
  const genres=esc(c.genres.slice(0,2).join(' · '))
  const art=`<span class="pic">${cardArt(i,wide)}
   ${!wide&&genres?`<span class="preview">${genres}</span>`:''}</span>`
  const info=page===4&&!wide?browseInfo(i):cardInfo(i)
  return `<div class="card ${wide?'landscape':'poster'}" data-id="${i}">
   <button class="card-open" data-id="${i}" onclick="details(${i})" title="${title}">
    ${art}
    <span class="card-copy"><strong>${title}</strong><span class="sub">${info}</span>
     ${wide&&genres?`<span class="card-genres">${genres}</span>`:''}
    </span>
   </button>
   ${cardBookmark(i)}
  </div>`
 }).join('')
}
function row(label,list,continuing=false){
 if(!list.length)return ''
 return `<section class="collection"><div class="heading"><h2><button aria-expanded="false" onclick="expandRow(this)">${label}</button></h2>
 <button class="see-all" aria-label="View More ${label}" aria-expanded="false" onclick="expandRow(this)">View More</button></div>
 <div class="rail${continuing?' resume-grid':''}" onwheel="scrollCards(event)">${cards(list,continuing)}</div></section>`
}
// Accumulate quick wheel steps against the destination while smooth scrolling catches up.
const wheelTargets=new WeakMap()
function scrollCards(event){
 const rail=event.currentTarget
 if(event.defaultPrevented||!event.cancelable||event.ctrlKey||event.metaKey||event.shiftKey||
    event.altKey||Math.abs(event.deltaY)<=Math.abs(event.deltaX)||
    rail.classList.contains('grid')||rail.children.length<2)return
 const direction=Math.sign(event.deltaY)
 const max=rail.scrollWidth-rail.clientWidth
 const left=rail.scrollLeft
 // Leave outward wheel events native so the surrounding page or dialog can scroll.
 if(direction>0?left>=max-1:left<=1){
  wheelTargets.delete(rail)
  return
 }
 event.preventDefault()
 const step=rail.children[1].offsetLeft-rail.children[0].offsetLeft
 const last=wheelTargets.get(rail)
 const base=last&&event.timeStamp-last.time<250&&last.direction===direction?last.target:left
 const target=Math.max(0,Math.min(max,base+direction*step))
 wheelTargets.set(rail,{target,direction,time:event.timeStamp})
 rail.scrollTo({left:target,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})
}
function paging(rail){
 const controls=rail.previousElementSibling.querySelector('.paging')
 const max=rail.scrollWidth-rail.clientWidth
 controls.hidden=max<2
 controls.firstElementChild.disabled=rail.scrollLeft<2
 controls.lastElementChild.disabled=rail.scrollLeft>=max-2
}
function updateRails(){document.querySelectorAll('.suggestions.rail').forEach(paging)}
function shiftRail(btn,dir){
 const rail=btn.closest('section').querySelector('.rail')
 rail.scrollBy({left:dir*rail.clientWidth*.8})
}
function expandRow(btn){
 const rail=btn.closest('section').lastElementChild
 const expanded=rail.classList.toggle('grid')
 const heading=rail.previousElementSibling.querySelector('h2 button')
 const toggle=rail.previousElementSibling.querySelector('.see-all')
 const label=expanded?'Show Less':'View More'
 heading.setAttribute('aria-expanded',expanded)
 toggle.setAttribute('aria-expanded',expanded)
 toggle.setAttribute('aria-label',label+' '+heading.textContent)
 toggle.textContent=label
}
function collections(){
 const seeds=[...new Set([...recent,...saved])]
 const score=i=>seeds.reduce((sum,j)=>sum+catalog[i].genres.filter(g=>catalog[j].genres.includes(g)).length,0)
 const suggested=seeds.flatMap(i=>catalog[i].recommendations||[])
 const picks=[...new Set([...suggested.filter(i=>!seeds.includes(i)),...ids.filter(i=>!seeds.includes(i)&&score(i)).sort((a,b)=>score(b)-score(a))])].slice(0,10)
 const personal=$('#personal')
 // Keep unchanged rails mounted so focus, expansion and horizontal scroll survive saves.
 const existing=new Map([...personal.children].map(el=>[el.dataset.row,el]))
 let previous=null
 for(const [label,list,continuing] of [['Continue Watching',recent,true],['Picked for You',picks]]){
  let section=existing.get(label)
  if(!list.length){section?.remove();continue}
  const markup=row(label,list,continuing)
  if(section?.markup!==markup){
   const prior=section?.querySelector('.rail')
   const template=document.createElement('template')
   template.innerHTML=markup
   const fresh=template.content.firstElementChild
   fresh.dataset.row=label
   fresh.markup=markup
   if(section)section.replaceWith(fresh)
   else if(previous)previous.after(fresh)
   else personal.prepend(fresh)
   if(prior?.classList.contains('grid'))expandRow(fresh.querySelector('h2 button'))
   section=fresh
  }
  previous=section
 }
 ContinueRow.mount(personal)
 updateRails()
}
function grid(){
 if(page===3)displayList(saved)
 else browse()
}
function go(n){
 if(location.hash==='#'+routes[n])render()
 else location.hash=routes[n]
}
function alignNav(){
 const active=$('nav [aria-current=page]')
 if(!active)return
 const nav=$('nav')
 nav.style.setProperty('--active-x',active.offsetLeft+active.offsetWidth/2+'px')
}
function render(){
 heroObserver.disconnect()
 heroVisible=false
 rotation?.cancel()
 rotation=null
 cancelBrowse()
 if(modal.open)modal.close()
 const route=location.hash.slice(1)
 // Old category links open Browse with the matching format selected.
 const preset=route==='series'?'SERIES':route==='movies'?'MOVIE':''
 page=preset||route==='search'?4:navigation.find(([id])=>routes[id]===route)?.[0]??0
 document.title=tabs[page]+' · Wano'
 markNavigation(false)
 alignNav()
 if(page===5)Dashboard.render()
 else if(!page)home()
 else{
  main.innerHTML=`<section class="library ${page===4?'browse-page':'saved-page'}" aria-label="${tabs[page]}">${page===4?advanced():''}
  <div class="results" aria-live="polite"></div></section>`
  if(preset)$('#format').value=preset
  grid()
  if(page===4){$('input').focus();$('input').oninput=()=>browse(true)}
 }
 scrollTo(0,0)
}
// A modal makes its siblings inert. Keep the same, working navigation inside
// full-page dialogs and return it before focus is restored on close.
const sidebar=$('header')
function markNavigation(settings){
 for(const button of sidebar.querySelectorAll('[data-route]')){
  button.setAttribute('aria-current',!settings&&button.dataset.route===routes[page]?'page':'false')
 }
 const gear=sidebar.querySelector('#db-settings')
 gear.setAttribute('aria-current',settings?'page':'false')
 gear.title=settings?'Close settings':'Settings'
}
function restoreSidebar(){
 if(sidebar.parentNode!==modal)return
 main.before(sidebar)
 markNavigation(false)
}
modal.addEventListener('beforetoggle',event=>{
 if(event.newState==='closed')restoreSidebar()
})
function show(html){
 if(!modal.open)opener=document.activeElement
 restoreSidebar()
 modal.innerHTML=round('close','Close','modal.close()','close')+html
 modal.querySelector('article').insertAdjacentHTML('beforeend','<div class="feedback" role="status"></div>')
 const settings=modal.querySelector('.studio')
 if(settings||modal.querySelector('.episode-list')){
  markNavigation(Boolean(settings))
  modal.append(sidebar)
 }
 if(!modal.open)modal.showModal()
}
function setupDetailTabs(root){
 const tabs=[...root.querySelectorAll('[role=tab]')]
 function select(tab){
  for(const item of tabs){
   const active=tab===item
   item.tabIndex=active?0:-1
   item.setAttribute('aria-selected',String(active))
   root.querySelector('#'+item.getAttribute('aria-controls')).hidden=!active
  }
  paging(root.querySelector('.suggestions'))
 }
 tabs.forEach((tab,n)=>{
  tab.onclick=()=>select(tab)
  tab.onkeydown=e=>{
   const next={ArrowRight:(n+1)%tabs.length,ArrowLeft:(n+tabs.length-1)%tabs.length,Home:0,End:tabs.length-1}[e.key]
   if(next===undefined)return
   e.preventDefault()
   tabs[next].focus()
   select(tabs[next])
  }
 })
 select(tabs[0])
}
function details(i){return showEpisodes(i)}
function finish(i){
 recent=recent.filter(n=>n!==i)
 modal.close()
 persist('wanoRecent',recent,'Removed from Continue Watching')
 refreshPersonal(i)
}
function refreshPersonal(i){
 if(page===4)markBrowseCards()
 if(!page){
  collections()
  if(features[slide]===i)$('#feature .actions').outerHTML=actions(i)
 }
}
function resumeSavedEpisode(i){
 const saved=WatchHistory.latest(i)
 if(!saved)return continueTitle(i)
 return showEpisodes(i,saved.arc,saved.episode)
}
function continueTitle(i,arc=false){
 if(catalog[i].url&&!LocalPlayer.hasDefault())return watch(i)
 return showEpisodes(i,arc)
}
function watch(i){
 const {url,provider}=catalog[i]
 show(`<div class="cover">${media(i,true)}</div><article><h2 id="dialog-title">${esc(catalog[i].name)}</h2>
 <p>Opens on ${provider} in a new tab. Availability depends on your region and subscription.</p>
 <a class="ts-button" href="${url}" target="_blank" rel="noopener noreferrer" onclick="record(${i})">${icon('play')} Watch on ${provider} ${icon('external')}</a></article>`)
 applyLogo(i,modal.querySelector('#dialog-title'))
 modal.querySelector('a').focus()
}
function record(i){
 Anime.remember(i)
 recent=[i,...recent.filter(n=>n!==i)]
 modal.close()
 persist('wanoRecent',recent)
 refreshPersonal(i)
}
function profileSettings(){
 if(modal.open&&modal.querySelector('.studio'))return modal.close()
 const links=[
  ['settings-account','Account','M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4 21a8 7 0 0 1 16 0'],
  ['settings-backup','Library backup','M4 15v5h16v-5M12 3v13M6 10l6 6 6-6'],
  ['settings-stream','Smart Stream','M4 9v6M8 5v14M12 2v20M16 6v12M20 9v6'],
  ['settings-subtitles','Subtitle providers','M4 4h16q2 0 2 2v12q0 2-2 2H4q-2 0-2-2V6q0-2 2-2M10 10a2.5 3 0 1 0 0 4M18 10a2.5 3 0 1 0 0 4'],
 ]
 show(`<article class="profile studio">
  <div class="studio-side">
   <h2 id="dialog-title">Settings</h2>
   <label>${icon('search')}<input type="search" aria-label="Search settings" placeholder="Search settings"></label>
   <div role="navigation" aria-label="Settings sections">
    ${links.map(([id,name,path])=>`<button aria-controls="${id}"><svg aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" fill="none"><path d="${path}"/></svg>${name}</button>`).join('')}
   </div>
   <small><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><path d="M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3"/></svg>${limited?'Storage is limited':'Saved on this device'}</small>
  </div>
  <div class="studio-body">
   <p role="status" hidden>No matching settings. Try “source” or “subtitles”.</p>
   <section aria-label="Playback" data-find="playback video autoplay sync arabic source"></section>
   <section id="settings-account" data-find="account login register cloud sign in"></section>
   <section id="settings-backup" data-find="backup library export import profile restore"></section>
   <section id="settings-stream" data-find="torrent p2p"><div class="studio-heading"><h3>Smart Stream</h3><button data-all>Enable all</button></div>
    <p>Choose which providers DEKOY checks for each episode.</p>
    <div class="provider-options-grid"></div>
    <p class="studio-note">${icon('info')}<small>Smart Stream uses P2P. Other peers can see your IP address and receive pieces of the video.</small></p>
   </section>
   <section id="settings-subtitles" data-find="arabic captions api keys opensubtitles animetosho subdl subsource wyzie"><h3>Subtitle providers</h3></section>
  </div>
 </article>`)
 const root=modal.querySelector('.studio')
 const body=root.querySelector('.studio-body')
 const sections=[...body.querySelectorAll('[data-find]')]
 const buttons=[...root.querySelectorAll('[role=navigation] button')]
 const search=root.querySelector('input')
 const targets=buttons.map(b=>root.querySelector('#'+b.getAttribute('aria-controls')))
 LocalPlayer.mount(root)
 LibraryTransfer.mount(root.querySelector("#settings-backup"))
 AccountUI.mount(root.querySelector("#settings-account"))
 let requested
 modal.scrollTop=0
 function update(){
  const shown=sections.filter(s=>!s.hidden)
  const top=root.getBoundingClientRect().top
  let current=shown.findLast(s=>s.getBoundingClientRect().top-top<root.clientHeight*.25)||shown[0]
  if(root.scrollTop>0&&root.scrollTop+root.clientHeight>=root.scrollHeight-1)current=shown.at(-1)
  // Both destinations can share the same scroll limit in a tall window.
  if(requested){
   const limit=Math.max(0,root.scrollHeight-root.clientHeight)
   const y=requested.getBoundingClientRect().top-top+root.scrollTop
   const offset=parseFloat(getComputedStyle(requested).scrollMarginTop)||0
   if(Math.abs(root.scrollTop-Math.min(limit,Math.max(0,y-offset)))<2)current=requested
  }
  buttons.forEach((b,n)=>b.setAttribute('aria-current',String(targets[n]===current)))
 }
 function filter(){
  requested=null
  const q=search.value.trim().toLowerCase()
  for(const s of sections)s.hidden=!(s.dataset.find+' '+s.textContent.toLowerCase()).includes(q)
  body.firstElementChild.hidden=sections.some(s=>!s.hidden)
  root.scrollTop=0
  update()
 }
 search.oninput=filter
 buttons.forEach((button,n)=>button.onclick=()=>{
  if(search.value){search.value='';filter()}
  requested=targets[n]
  requested.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion:reduce)').matches?'instant':'smooth'})
  update()
 })
 root.onscroll=update
 update()
 root.tabIndex=-1
 root.focus({preventScroll:true})
}
modal.onclose=()=>{
 if(!modal.open){
  restoreSidebar()
  modal.replaceChildren()
 }
 if(page===5&&!modal.open)Dashboard.render()
 if(opener&&!opener.isConnected){
  const replacement=opener.dataset.id?$('.card[data-id="'+opener.dataset.id+'"]'):$('#hero .ts-button')
  ;(replacement?.querySelector('.card-open')||replacement||$('.card-open')||$('.empty button')||$('#brand')).focus({preventScroll:true})
 }
}
modal.onclick=e=>{
 const r=modal.getBoundingClientRect()
 if(e.target===modal&&(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom))modal.close()
}
document.addEventListener('keydown',e=>{
 if(modal.open&&e.key==='/'&&!e.ctrlKey&&!e.altKey&&!e.metaKey&&!e.target.matches('input,textarea,select')){
  const field=modal.querySelector('.episode-nav input')
  if(field?.offsetWidth){
   e.preventDefault()
   field.focus()
   field.select()
  }
 }
 if((modal.open&&!e.target.closest('.suggestions .card'))||e.altKey||e.ctrlKey||e.metaKey||e.target.matches('input,select'))return
 if(!modal.open&&e.key==='/'){e.preventDefault();go(4)}
 if(features.length&&e.target.closest('#hero')&&['Home','End'].includes(e.key)){
  e.preventDefault()
  feature(e.key==='Home'?0:features.length-1)
  if(e.target.closest('.dots'))$('.dots [aria-pressed=true]').focus({preventScroll:true})
  return
 }
 const dir={ArrowRight:1,ArrowLeft:-1}[e.key]
 const card=e.target.closest('.card')
 if(card){
  const parent=card.parentElement
  const vertical=parent.matches('.grid')&&({ArrowUp:-1,ArrowDown:1}[e.key])
  if(!dir&&!vertical)return
  e.preventDefault()
  const step=dir||vertical*getComputedStyle(parent).gridTemplateColumns.split(' ').length
  const next=parent.children[[...parent.children].indexOf(card)+step]
  const control=e.target.matches('.resume-remove')?'.resume-remove':e.target.matches('.card-save')?'.card-save':e.target.matches('.resume-art')?'.resume-art':'.card-open'
  next?.querySelector(control)?.focus()
 }else if(dir&&!page&&features.length&&(e.target.closest('#hero')||(e.target===document.body&&scrollY<$('#hero').offsetHeight))){
  e.preventDefault()
  feature(slide+dir)
  if(e.target.closest('.dots'))$('.dots [aria-pressed=true]').focus({preventScroll:true})
 }
})
$('nav').innerHTML=navigation.map(([i,glyph])=>
 `<button data-route="${routes[i]}" aria-label="${tabs[i]}" onclick="go(${i})">${navIcon(glyph)}</button>`
).join('')
// Match the joined corners to the opening direction, including dynamically mounted selects.
function positionPicker(event){
 const field=event.target
 if(!(field instanceof HTMLSelectElement)||field.multiple||field.matches(':open'))return
 const rect=field.getBoundingClientRect()
 field.classList.toggle('picker-above',innerHeight-rect.bottom<innerHeight*.45&&rect.top>innerHeight-rect.bottom)
}
if(CSS.supports('selector(select:open)')&&CSS.supports('appearance:base-select')){
 for(const name of ['pointerdown','focusin','keydown'])document.addEventListener(name,positionPicker,true)
}

window.onhashchange=render
window.onresize=()=>{alignNav();updateRails()}
render()
document.fonts.ready.then(alignNav)
if(limited)notify('Some saved data could not be loaded.','warning')

// One launch per document. Home renders underneath and remains interactive.
function playOpening(){
 const layer=document.getElementById('dekoy-opening')
 const motion=matchMedia('(prefers-reduced-motion: reduce)')
 if(page||motion.matches)return layer.remove()
 const logo=layer.querySelector('svg'),parts=logo.querySelectorAll('path')
 const target=document.querySelector('#brand svg')
 const listeners=new AbortController()
 let frame,start,destination,assembled=false
 function finish(){
  cancelAnimationFrame(frame)
  listeners.abort()
  layer.remove()
 }
 for(const event of ['pointerdown','keydown','wheel','hashchange','pagehide']){
  window.addEventListener(event,finish,{capture:true,passive:true,signal:listeners.signal})
 }
 motion.addEventListener('change',finish,{signal:listeners.signal})
 window.addEventListener('resize',()=>{destination=null},{signal:listeners.signal})
 function draw(now){
  start??=now
  const t=now-start
  if(t>=1800)return finish()
  function ease(from,to){
   const x=Math.max(0,Math.min(1,(t-from)/(to-from)))
   return x*x*(3-2*x)
  }
  const dock=ease(1020,1720)
  if(dock){
   destination??=target.getBoundingClientRect()
   const {x,y,width,height}=destination
   const dx=x+width/2-innerWidth/2,dy=y+height/2-innerHeight/2
   const scale=1+(width/logo.clientWidth-1)*dock
   logo.style.transform='translate('+dx*dock+'px,'+dy*dock+'px) scale('+scale+')'
  }
  layer.style.setProperty('--cover',1-ease(1120,1770))
  logo.style.opacity=1-ease(1710,1780)
  layer.firstElementChild.style.opacity=ease(0,400)*(1-ease(870,1350))
  const play=parts[4]
  play.style.opacity=ease(0,190)
  play.style.fill='color-mix(in srgb,#51c0ff,white '+100*dock+'%)'
  play.style.transform='translateY('+(-6.3*(1-ease(145,550)))+'px)'
  if(!assembled){
   assembled=t>=710
   parts.forEach((part,i)=>{
    if(i===4)return
    const k=ease([220,330,330,420][i],[530,670,670,710][i])
    part.style.clipPath=i===0||i===3?'inset(0 '+50*(1-k)+'% 0)':'inset(0 0 '+100*(1-k)+'% 0)'
   })
  }
  frame=requestAnimationFrame(draw)
 }
 frame=requestAnimationFrame(draw)
}
playOpening()
