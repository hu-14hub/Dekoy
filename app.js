const $=s=>document.querySelector(s), main=$('main'), modal=$('dialog')
const paths={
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
  const value=JSON.parse(localStorage.getItem(key)||'[]')
  if(!Array.isArray(value))throw Error()
  return [...new Set(value.filter(Anime.restore))]
 }catch{limited=true;return []}
}
let saved=read('wanoList'),recent=read('wanoRecent')
function notify(message){
 if(modal.open&&modal.querySelector('.feedback')){
  modal.querySelector('.feedback').textContent=message
  return
 }
 const el=$('#notice')
 el.textContent=message
 el.classList.add('visible')
 clearTimeout(timer)
 timer=setTimeout(()=>el.classList.remove('visible'),2800)
}
function persist(key,value,message){
 try{localStorage.setItem(key,JSON.stringify(value))}
 catch{limited=true;message='Storage unavailable. Changes last until you reload.'}
 if(message)notify(message)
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
 persist('wanoList',saved,added?'Added to My List':'Removed from My List')
 document.querySelectorAll('.save'+i).forEach(btn=>{
  btn.innerHTML=icon(added?'check':'plus')
  btn.ariaLabel=added?'Remove from My List':'Add to My List'
  if(btn.classList.contains('card-save'))btn.title=btn.ariaLabel
  else btn.dataset.tip=btn.ariaLabel
 })
 const active=document.activeElement
 const card=active.closest('.card')
 const index=card?[...card.parentNode.children].indexOf(card):-1
 const section=card?.closest('.collection')?.querySelector('h2')?.textContent
 if(page===3)grid()
 if(!page)collections()
 if(card&&!active.isConnected){
  const root=page===3?$('.results'):[...document.querySelectorAll('#personal .collection')].find(el=>el.querySelector('h2').textContent===section)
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
function actions(i,detail=false){
 const has=saved.includes(i)
 const resume=!detail&&recent.includes(i)&&catalog[i].url&&!WatchHistory.latest(i)
 const saveButton=round(has?'check':'plus',has?'Remove from My List':'Add to My List',`save(${i})`,'save'+i)
 const playButton=`<button class="ts-button" onclick="${resume?'continueTitle':'showEpisodes'}(${i}${!detail&&isWano(i)?',true':''})">${icon('play')} ${resume?'Continue':'Watch Now'}</button>`
 if(detail)return `<div class="actions">${playButton}
  <button class="trailer-action" onclick="playTrailer(${i})" hidden>${icon('trailer')} Play Trailer</button>
  ${saveButton}${externalAction(i)}</div>`
 const trailer=catalog[i].trailer&&trailerSource(catalog[i].trailer)
 const preview=trailer?round('trailer','Play Trailer',`details(${i});playTrailer(${i})`,'hero-trailer'):''
 return `<div class="actions">${saveButton}${playButton}${preview}</div>`
}
function runtimeText(duration){
 return duration>=60?Math.floor(duration/60)+'h'+(duration%60?' '+duration%60+'m':''):duration>0?duration+' min':''
}
function metadata(i){
 const {year,genres,type,duration}=catalog[i]
 const fields=[year,runtimeText(duration)].filter(Boolean)
 const genreStart=fields.length
 fields.push(...genres.slice(0,2).filter(Boolean))
 if(!fields.length)fields.push(type)
 return '<div class="meta">'+fields.map((value,index)=>'<span'+(index===genreStart?' class="first-genre"':'')+'>'+esc(String(value))+'</span>').join('')+'</div>'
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
 const [title,...rest]=esc(heroName).split(': ')
 const subtitle=rest.join(': ')
 const previous=panel.querySelector('.scene:last-of-type')
 panel.innerHTML=`<div class="scene scene${i}">${media(i,true,features!==offlineFeatures)}</div>
 <article><h1 aria-label="${esc(heroName)}" class="${arc?'wano':heroName.length>35?'long-title':''}">${arc?'ONE PIECE':title}${subtitle?` <span>${subtitle}</span>`:''}</h1>${metadata(i)}${actions(i)}</article>`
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
 applyLogo(i,panel.querySelector('h1'))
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
 if(actionIndex>=0)panel.querySelectorAll('button')[actionIndex].focus({preventScroll:true})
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
function continueCard(i){
 const c=catalog[i],p=WatchHistory.latest(i),title=esc(c.name)
 const action=p?'showEpisodes('+i+','+p.arc+')':'continueTitle('+i+')'
 return `<div class="card continuing" data-id="${i}" data-episode="${p?.episode??''}">
  <button class="resume-art" data-continue="${i}" onclick="${action}">
   <span class="pic">${cardArt(i,true)}
    <span class="resume-copy">
     <span class="resume-play">${icon('play')}</span>
     <strong>${title}</strong>
     <span class="resume-meta"><span class="resume-number"></span><span class="resume-status"></span></span>
     <span class="resume-title"></span>
    </span>
    <span class="watch-line"></span>
   </span>
  </button>
  <button class="resume-remove" aria-label="Remove ${title} from Continue Watching" onclick="ContinueRow.remove(${i})">${icon('close')}</button>
 </div>`
}
function cards(list,continuing=false,wide=false){
 if(continuing)return list.map(continueCard).join("")
 return list.map(i=>{
  const c=catalog[i]
  const title=esc(c.name),has=saved.includes(i)
  const label=has?'Remove from My List':'Add to My List'
  const genres=esc(c.genres.slice(0,2).join(' · '))
  const art=`<span class="pic">${cardArt(i,wide)}
   ${!wide&&genres?`<span class="preview">${genres}</span>`:''}</span>`
  const info=cardInfo(i)
  return `<div class="card ${wide?'landscape':'poster'}" data-id="${i}">
   <button class="card-open" data-id="${i}" onclick="details(${i})" title="${title}">
    ${art}
    <span class="card-copy"><strong>${title}</strong><span class="sub">${info}</span>
     ${wide&&genres?`<span class="card-genres">${genres}</span>`:''}
    </span>
   </button>
   <button class="card-save save${i}" aria-label="${label}" title="${label}" onclick="save(${i})">${icon(has?'check':'plus')}</button>
  </div>`
 }).join('')
}
function row(label,list,continuing=false){
 if(!list.length)return ''
 return `<section class="collection"><div class="heading"><h2><button aria-expanded="false" onclick="expandRow(this)">${label}</button></h2>
 <div class="row-actions">
 <div class="paging">${round('left','Scroll left','shiftRail(this,-1)')}${round('right','Scroll right','shiftRail(this,1)')}</div>
 <button class="see-all" aria-label="See All ${label}" aria-expanded="false" onclick="expandRow(this)"><span>See All</span>${icon('right')}</button></div></div>
 <div class="rail${continuing?' resume-grid':''}" onscroll="paging(this)" onwheel="scrollCards(event)">${cards(list,continuing)}</div></section>`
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
function updateRails(){document.querySelectorAll('.rail').forEach(paging)}
function shiftRail(btn,dir){
 const rail=btn.closest('section').querySelector('.rail')
 rail.scrollBy({left:dir*rail.clientWidth*.8})
}
function expandRow(btn){
 const rail=btn.closest('section').lastElementChild
 const expanded=rail.classList.toggle('grid')
 const heading=rail.previousElementSibling.querySelector('h2 button')
 const toggle=rail.previousElementSibling.querySelector('.see-all')
 const label=expanded?'Show Less':'See All'
 heading.setAttribute('aria-expanded',expanded)
 toggle.setAttribute('aria-expanded',expanded)
 toggle.setAttribute('aria-label',label+' '+heading.textContent)
 toggle.firstElementChild.textContent=label
 paging(rail)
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
 document.querySelectorAll('nav [data-route]').forEach(btn=>btn.setAttribute('aria-current',btn.dataset.route===routes[page]?'page':'false'))
 alignNav()
 if(page===5)Dashboard.render()
 else if(!page)home()
 else{
  main.innerHTML=`<section class="library${page===4?' browse-page':''}"><h1>${tabs[page]}</h1>
  ${page===4?`<label>${icon('search')}<input type="search" placeholder="Search anime by title or genre" aria-label="Search by title or genre"></label>`:''}
  ${page===4?advanced():''}
  <div class="results" aria-live="polite"></div></section>`
  if(preset)$('#format').value=preset
  grid()
  if(page===4){$('input').focus();$('input').oninput=()=>browse(true)}
 }
 scrollTo(0,0)
}
function show(html){
 if(!modal.open)opener=document.activeElement
 modal.innerHTML=round('close','Close','modal.close()','close')+html
 modal.querySelector('article').insertAdjacentHTML('beforeend','<div class="feedback" role="status"></div>')
 if(!modal.open)modal.showModal()
}
function previewMeta(i){
 const c=catalog[i]
 const time=c.type==='Movie'?runtimeText(c.duration):c.episodes?c.episodes+' episodes':c.type
 const parts=[c.year||c.release?.slice(0,4),time,...c.genres.slice(0,2)].filter(Boolean)
 return '<div class="meta">'+(c.score?'<span><b>★</b> '+esc(String(c.score))+'%</span>':'')+
  parts.map(part=>'<span>'+esc(String(part))+'</span>').join('')+'</div>'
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
function details(i){
 const c=catalog[i],text=esc(c.description||desc[i]||'')
 show(`<article class="title-preview">
 <div class="title-hero">
  ${media(i,true)}
  <div class="title-mark">${$('#brand svg').outerHTML}</div>
  <div class="title-copy">
   <h2 id="dialog-title">${esc(c.name)}</h2>
   ${previewMeta(i)}
   <p class="synopsis">${text}</p>
  </div>
  <div class="preview-controls">${actions(i,true)}</div>
 </div>
 <section class="title-info">
  <div class="detail-heading">
   <div role="tablist" aria-label="Title information">
    <button role="tab" id="tab-similar" aria-controls="similar">More Like This</button>
    <button role="tab" id="tab-cast" aria-controls="characters">Characters</button>
    <button role="tab" id="tab-about" aria-controls="about">About</button>
   </div>
   <div class="paging" hidden>${round('left','Scroll left','shiftRail(this,-1)')}${round('right','Scroll right','shiftRail(this,1)')}</div>
  </div>
  <div role="tabpanel" id="similar" aria-labelledby="tab-similar" class="suggestions rail" onscroll="paging(this)" onwheel="scrollCards(event)"></div>
  <div role="tabpanel" id="characters" aria-labelledby="tab-cast" class="cast" tabindex="0" hidden></div>
  <div role="tabpanel" id="about" aria-labelledby="tab-about" tabindex="0" hidden>
   <div class="title-story">
    <h3>About ${esc(c.name)}</h3><p class="full-story">${text}</p>
    ${recent.includes(i)?`<button class="remove" onclick="finish(${i})">Remove from Continue Watching</button>`:''}
   </div>
   <div id="facts"></div>
  </div>
  <div class="detail-status" role="status"></div>
 </section></article>`)
 const root=modal.querySelector('.title-preview')
 setupDetailTabs(root)
 applyLogo(i,root.querySelector('#dialog-title'))
 syncTrailer(i)
 loadFacts(i)
}
function finish(i){
 recent=recent.filter(n=>n!==i)
 modal.close()
 persist('wanoRecent',recent,'Removed from Continue Watching')
 refreshPersonal(i)
}
function refreshPersonal(i){
 if(!page){
  collections()
  if(features[slide]===i)$('#feature .actions').outerHTML=actions(i)
 }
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
 show(`<article class="profile"><h2 id="dialog-title">Settings</h2><p>${saved.length} saved · ${recent.length} recently opened</p>
 <p>${limited?'Storage is limited. Changes may be lost on reload.':'Your list and recent titles stay on this device.'} Dekoy saves episode progress on this device. External services manage their own playback history.</p>
 <button class="ts-button" onclick="modal.close();go(3)">${icon('list')} My List</button></article>`)
 LibraryTransfer.mount(modal.querySelector('.profile'))
 LocalPlayer.mount(modal.querySelector(".profile"))
}
modal.onclose=()=>{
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
window.onhashchange=render
window.onresize=()=>{alignNav();updateRails()}
render()
document.fonts.ready.then(alignNav)
if(limited)notify('Some saved data could not be loaded.')
