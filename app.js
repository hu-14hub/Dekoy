const $=s=>document.querySelector(s), main=$('main'), modal=$('dialog')
const paths={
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
$('#search').innerHTML=icon('search')

const routes=['home','series','movies','my-list','search']
const navIcons=['home','series','film','list']
let page,slide=0,filter='All',timer,opener,limited=false
function read(key){
 try{
  const value=JSON.parse(localStorage.getItem(key)||'[]')
  if(!Array.isArray(value))throw Error()
  return [...new Set(value.filter(i=>ids.includes(i)))]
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
function media(i,priority=false){
 const item=catalog[i]
 return `<div class="image" style="--position:${item.position}%"><img alt="" src="${item.image}" ${priority?'fetchpriority="high"':'loading="lazy"'} onload="this.parentNode.classList.add('ready')" onerror="this.parentNode.classList.add('failed');this.hidden=true"><span>Artwork unavailable</span></div>`
}
function save(i){
 const added=!saved.includes(i)
 saved=added?[i,...saved]:saved.filter(n=>n!==i)
 persist('wanoList',saved,added?'Added to My List':'Removed from My List')
 document.querySelectorAll('.save'+i).forEach(btn=>{
  btn.innerHTML=icon(added?'check':'plus')
  btn.ariaLabel=btn.dataset.tip=added?'Remove from My List':'Add to My List'
 })
 if(page===3)grid()
 if(!page)collections()
}
function actions(i,detail=false){
 const has=saved.includes(i)
 return `<div class="actions"><button class="ts-button" onclick="watch(${i})">${icon('play')} ${recent.includes(i)?'Continue':'Watch Now'}</button>
 ${round(has?'check':'plus',has?'Remove from My List':'Add to My List',`save(${i})`,'save'+i)}
 ${detail?'':round('info','More info',`details(${i})`)}</div>`
}
function metadata(i){
 return `<div class="meta">${catalog[i].genres.map(g=>`<span>${g}</span>`).join('')}<small>${i?catalog[i].type:'Ep. 892'}</small></div>`
}
// Keep decoded title images for the current session. A failed load leaves the
// accessible text heading intact and can be retried on a later visit.
const logoCache=new Map()
function applyLogo(i,heading){
 const {logo}=catalog[i]
 if(!logo)return
 let image=logoCache.get(logo)
 if(!image){
  image=new Image()
  image.alt=''
  image.className='title-logo'
  image.src='logos/'+logo
  logoCache.set(logo,image)
 }
 function display(){
  if(!heading.isConnected)return
  const arc=i===0?heading.querySelector('span'):null
  heading.replaceChildren(image)
  if(arc)heading.append(arc)
  heading.classList.add('with-logo')
 }
 if(image.complete&&image.naturalWidth)display()
 else image.decode().then(display,()=>logoCache.delete(logo))
}
function feature(n){
 const panel=$('#feature')
 const next=(n+features.length)%features.length
 if(next===slide&&panel.childElementCount)return
 const actionIndex=[...panel.querySelectorAll('button')].indexOf(document.activeElement)
 slide=next
 const i=features[slide]
 const [title,subtitle]=names[i].split(': ')
 const previous=panel.querySelector('.scene:last-of-type')
 panel.innerHTML=`<div class="scene scene${i}">${media(i,true)}</div>
 <article><h1 aria-label="${names[i]}" class="${i?'':'wano'}">${i?title:'ONE PIECE'}${subtitle?` <span>${subtitle}</span>`:''}</h1>${metadata(i)}<p>${desc[i]}</p>${actions(i)}</article>`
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
 if(actionIndex>=0)panel.querySelectorAll('button')[actionIndex].focus({preventScroll:true})
}
function home(){
 main.innerHTML=`<div id="hero" role="region" aria-label="Featured anime">
 <div id="feature" aria-live="polite"></div>
 <div class="dots" role="group" aria-label="Choose a feature" aria-keyshortcuts="ArrowLeft ArrowRight Home End">${features.map((f,j)=>`<button aria-label="Feature ${names[f]}, ${j+1} of ${features.length}" aria-controls="feature" onclick="feature(${j})"></button>`).join('')}</div>
 <div class="arrows">${round('left','Previous','feature(slide-1)')}${round('right','Next','feature(slide+1)')}</div></div>
 <div id="personal"></div>${row('Popular Series',[1,4,6,5,2,3,0])}${row('Anime Movies',movies)}`
 feature(slide)
 collections()
 let start
 $('#hero').ontouchstart=e=>start=e.touches[0]
 $('#hero').ontouchend=e=>{
  const end=e.changedTouches[0],dx=start.clientX-end.clientX
  if(Math.abs(dx)>60&&Math.abs(dx)>Math.abs(start.clientY-end.clientY)*2)feature(slide+Math.sign(dx))
 }
}
function cards(list,continuing=false){
 return list.map(i=>`<button class="card" data-id="${i}" onclick="details(${i})">
 <div class="pic">${media(i)}<span class="preview"><span>${catalog[i].type} · ${catalog[i].provider}</span>${icon('info')}</span></div>
 <strong>${names[i]}</strong><div class="sub">${continuing?'Continue on '+catalog[i].provider:genres[i]}</div></button>`).join('')
}
function row(label,list,continuing=false){
 if(!list.length)return ''
 return `<section class="collection"><div class="heading"><h2><button aria-expanded="false" onclick="expandRow(this)">${label} ${icon('right')}</button></h2>
 <div class="paging">${round('left','Scroll left','shiftRail(this,-1)')}${round('right','Scroll right','shiftRail(this,1)')}</div></div>
 <div class="rail" onscroll="paging(this)">${cards(list,continuing)}</div></section>`
}
function paging(rail){
 const controls=rail.previousElementSibling.querySelector('.paging')
 const max=rail.scrollWidth-rail.clientWidth
 controls.hidden=max<2
 const heading=rail.previousElementSibling.querySelector('h2 button')
 const staticRow=max<2&&!rail.classList.contains('grid')
 heading.disabled=staticRow
 controls.firstElementChild.disabled=rail.scrollLeft<2
 controls.lastElementChild.disabled=rail.scrollLeft>=max-2
}
function updateRails(){document.querySelectorAll('.rail').forEach(paging)}
function shiftRail(btn,dir){
 const rail=btn.closest('section').lastElementChild
 rail.scrollBy({left:dir*rail.clientWidth*.8})
}
function expandRow(btn){
 const rail=btn.closest('section').lastElementChild
 btn.setAttribute('aria-expanded',rail.classList.toggle('grid'))
 paging(rail)
}
function collections(){
 const seeds=[...new Set([...recent,...saved])]
 const score=i=>seeds.reduce((sum,j)=>sum+catalog[i].genres.filter(g=>catalog[j].genres.includes(g)).length,0)
 const picks=ids.filter(i=>!seeds.includes(i)&&score(i)).sort((a,b)=>score(b)-score(a)).slice(0,5)
 const personal=$('#personal')
 personal.classList.toggle('paired',Boolean(recent.length&&saved.length&&recent.length<=2&&saved.length<=2))
 personal.innerHTML=row('Continue Watching',recent,true)+row('My List',saved)+row('Picked for You',picks)
 updateRails()
}
function grid(){
 const query=$('input')?.value.trim().toLowerCase().replaceAll("'","’")||''
 const list=(page===3?saved:ids).filter(i=>{
  const item=catalog[i]
  return (page!==1||item.type==='Series')&&(page!==2||item.type==='Movie')&&
   (filter==='All'||item.genres.includes(filter))&&
   (item.name+' '+genres[i]).toLowerCase().includes(query)
 })
 $('.results').innerHTML=list.length?`<div class="grid">${cards(list)}</div>`:
 `<div class="empty">${icon(page===3?'list':'search')}<h2>${page===3?'Your list is empty':'No matches found'}</h2>
 <p>${page===3?'Select + on a title to keep it here.':'Try a different title or genre.'}</p>
 <button class="ts-button" onclick="go(${page===3?1:4})">${page===3?'Browse Series':'Clear search'}</button></div>`
}
function choose(btn){
 filter=btn.textContent
 document.querySelectorAll('.filters button').forEach(b=>b.setAttribute('aria-pressed',b===btn))
 grid()
}
function go(n){
 if(location.hash==='#'+routes[n])render()
 else location.hash=routes[n]
}
function alignNav(){
 const active=$('nav [aria-current=page]')
 if(!active)return
 const nav=$('nav')
 nav.style.setProperty('--active-x',active.offsetLeft+'px')
 nav.style.setProperty('--active-w',active.offsetWidth+'px')
}
function render(){
 if(modal.open)modal.close()
 page=Math.max(0,routes.indexOf(location.hash.slice(1)))
 document.title=tabs[page]+' · Wano'
 filter='All'
 document.querySelectorAll('nav button,#search').forEach((btn,i)=>btn.setAttribute('aria-current',page===i?'page':'false'))
 alignNav()
 if(!page)home()
 else{
  const options=[...new Set(catalog.filter(c=>c.type===(page===1?'Series':'Movie')).flatMap(c=>c.genres))]
  main.innerHTML=`<section class="library"><h1>${tabs[page]}</h1>
  ${page===4?`<label>${icon('search')}<input type="search" placeholder="Search by title or genre" aria-label="Search by title or genre"></label>`:''}
  ${page<3?`<div class="filters">${['All',...options].map(g=>`<button aria-pressed="${g==='All'}" onclick="choose(this)">${g}</button>`).join('')}</div>`:''}
  <div class="results" aria-live="polite"></div></section>`
  grid()
  if(page===4){$('input').focus();$('input').oninput=grid}
 }
 scrollTo(0,0)
}
function show(html){
 if(!modal.open)opener=document.activeElement
 modal.innerHTML=round('close','Close','modal.close()','close')+html
 modal.querySelector('article').insertAdjacentHTML('beforeend','<div class="feedback" role="status"></div>')
 if(!modal.open)modal.showModal()
}
function details(i){
 show(`<div class="cover">${media(i,true)}</div><article><h2 id="dialog-title">${names[i]}</h2>${metadata(i)}<p>${desc[i]}</p>${actions(i,true)}
 ${recent.includes(i)?`<button class="remove" onclick="finish(${i})">Remove from Continue Watching</button>`:''}</article>`)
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
function watch(i){
 const {url,provider}=catalog[i]
 show(`<div class="cover">${media(i,true)}</div><article><h2 id="dialog-title">${names[i]}</h2>
 <p>${i===0?'Episode 892 · The Land of Wano!<br>':''}Opens on ${provider} in a new tab. Availability depends on your region and subscription.</p>
 <a class="ts-button" href="${url}" target="_blank" rel="noopener noreferrer" onclick="record(${i})">${icon('play')} Watch on ${provider} ${icon('external')}</a></article>`)
 modal.querySelector('a').focus()
}
function record(i){
 recent=[i,...recent.filter(n=>n!==i)]
 modal.close()
 persist('wanoRecent',recent)
 refreshPersonal(i)
}
function profile(){
 show(`<article class="profile"><div class="avatar"></div><h2 id="dialog-title">Wano Guest</h2><p>${saved.length} saved · ${recent.length} recently opened</p>
 <p>${limited?'Storage is limited. Changes may be lost on reload.':'Your list and recent titles stay on this device.'} Continue Watching reopens titles on the provider’s site. The provider manages playback progress.</p>
 <button class="ts-button" onclick="modal.close();go(3)">${icon('list')} My List</button></article>`)
}
modal.onclose=()=>{
 if(opener&&!opener.isConnected){
  const replacement=opener.dataset.id?$('.card[data-id="'+opener.dataset.id+'"]'):$('#hero .ts-button')
  ;(replacement||$('.card')||$('.empty button')||$('#brand')).focus({preventScroll:true})
 }
}
modal.onclick=e=>{
 const r=modal.getBoundingClientRect()
 if(e.target===modal&&(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom))modal.close()
}
document.addEventListener('keydown',e=>{
 if(modal.open||e.altKey||e.ctrlKey||e.metaKey||e.target.matches('input'))return
 if(e.key==='/'){e.preventDefault();go(4)}
 if(e.target.closest('#hero')&&['Home','End'].includes(e.key)){
  e.preventDefault()
  feature(e.key==='Home'?0:features.length-1)
  if(e.target.closest('.dots'))$('.dots [aria-pressed=true]').focus({preventScroll:true})
  return
 }
 const dir={ArrowRight:1,ArrowLeft:-1}[e.key]
 if(!dir)return
 if(e.target.matches('.card')){
  const next=dir>0?e.target.nextElementSibling:e.target.previousElementSibling
  next?.focus()
 }else if(!page&&(e.target.closest('#hero')||(e.target===document.body&&scrollY<$('#hero').offsetHeight))){
  e.preventDefault()
  feature(slide+dir)
  if(e.target.closest('.dots'))$('.dots [aria-pressed=true]').focus({preventScroll:true})
 }
})
$('nav').innerHTML=tabs.slice(0,4).map((t,i)=>`<button onclick="go(${i})">${icon(navIcons[i])}${t}</button>`).join('')
window.onhashchange=render
window.onresize=()=>{alignNav();updateRails()}
render()
document.fonts.ready.then(alignNav)
if(limited)notify('Some saved data could not be loaded.')

