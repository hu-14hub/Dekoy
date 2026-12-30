const esc=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
const human=s=>s?.replaceAll('_',' ').toLowerCase().replace(/\b\w/g,l=>l.toUpperCase())
const scoreText=c=>c.score?c.score+'%':''
function cardInfo(i){
 const c=catalog[i]
 const kind=c.status==='NOT_YET_RELEASED'?'Upcoming':c.type
 const score=Number.isFinite(c.score)&&c.score>0&&c.score<=100?c.score:null
 return '<span>'+esc([c.year,kind].filter(Boolean).join(' · '))+'</span>'+
  (score?'<span class="card-score" aria-label="AniList score '+score+' percent">★ '+score+'%</span>':'')
}
function imageFallback(img,i){
 const next=[ids.includes(i)&&'art/'+banners[i]+'.jpg',catalog[i].cover]
 const index=Number(img.dataset.attempt||0)
 for(let j=index;j<next.length;j++){
  if(next[j]&&next[j]!==img.getAttribute('src')){
   img.dataset.attempt=j+1
   img.src=next[j]
   return
  }
 }
 img.parentNode.classList.add('failed')
 img.hidden=true
}
function localHome(){return row('Popular Series',[1,4,6,5,2,3,0])+row('Anime Movies',movies)}
function warning(error,retry){
 return `<div class="statusline" role="status">${loadError(AniError.describe(error),retry)}</div>`
}
const cachedNote='<div class="statusline">Showing cached AniList results.</div>'
async function discover(){
 const target=$('#discover')
 try{
  const {groups,featured,stale}=await Anime.home()
  if(!target.isConnected)return
  const labels=['Trending Anime','Popular Anime','Top Rated','This Season','Upcoming Anime','Popular Series','Anime Movies']
  target.innerHTML=(stale?cachedNote:'')+groups.map((list,n)=>row(labels[n],list)).join('')
  if(prefs.top==='Trending'){
   const trending=target.querySelector('.collection')
   if(trending)$('#personal').before(trending)
  }
  setFeatures(featured)
  collections()
  const seed=recent[0]??saved[0]
  if(seed!==undefined){
   Anime.details(seed).then(()=>{if(target.isConnected)collections()}).catch(()=>{})
  }
 }catch(error){
  if(target.isConnected){
   if(!features.length)setFeatures([])
   target.innerHTML=localHome()+warning(error,'discover()')
  }
 }
}
function advanced(){
 const names={TV:'TV Series',TV_SHORT:'TV Short',ONA:'ONA',OVA:'OVA',POPULARITY_DESC:'Most popular',SCORE_DESC:'Highest rated',TRENDING_DESC:'Trending',START_DATE_DESC:'Newest',START_DATE:'Oldest',TITLE_ROMAJI:'Title A–Z'}
 function select(id,label,values){
  return `<label>${label}<select id="${id}" onchange="browse()"><option value="">${id==='sort'?'Accuracy':'Any'}</option>${values.map(v=>`<option value="${v}">${names[v]||human(v)}</option>`).join('')}</select></label>`
 }
 const years=Array.from({length:new Date().getFullYear()-1914},(_,n)=>String(new Date().getFullYear()+2-n))
 return `<div class="advanced" id="browse-filters" role="search" aria-label="Browse anime">
  <div>
   <label>Title<span class="query">${icon('search')}<input type="search" placeholder="Any" aria-label="Search by title or genre"></span></label>
   ${select('genre','Genre',MediaModel.genres)}${select('year','Year',years)}${select('season','Season',['WINTER','SPRING','SUMMER','FALL'])}
  </div>
  <div>
   ${select('format','Format',['SERIES',...MediaModel.kinds])}${select('status','Status',MediaModel.statuses)}
   ${select('sort','Sort',[...MediaModel.sorts,'START_DATE'])}
   <span class="catalog-actions">
    <button title="Larger posters" aria-label="Larger posters" aria-pressed="false" onclick="this.ariaPressed=String(this.closest('.browse-page').classList.toggle('large'))">
     <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z"/></svg>
    </button>
    <button title="Clear filters" aria-label="Clear filters" onclick="clearBrowse()">
     <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7"/></svg>
    </button>
   </span>
  </div></div>`
}
function clearBrowse(){
 for(const field of document.querySelectorAll('#browse-filters :is(input,select)'))field.value=''
 browse()
}
function browseInfo(i){
 const c=catalog[i]
 const type=c.format==='TV_SHORT'?'TV Short':c.format&&c.format!=='TV'&&c.format!=='MOVIE'?c.format:c.type==='Movie'?'Movie':'TV Series'
 return `<span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 5h18v16H3zM3 10h18M8 2v6M16 2v6"/></svg>${esc(c.year||'TBA')}</span><span>${esc(type)}${icon(c.type==='Movie'?'film':'series')}</span>`
}
function markBrowseCards(){
 for(const card of document.querySelectorAll('.browse-page .card')){
  const i=Number(card.dataset.id)
  const state=WatchHistory.latest(i)?'Watching':saved.includes(i)?'Saved':''
  card.dataset.state=state
  card.querySelector('.card-open').title=catalog[i].name+(state?' · '+state:'')
 }
}
function optionsForPage(){
 const q=$('#browse-filters input')?.value.trim()
 const genre=MediaModel.genres.find(g=>g.toLowerCase()===q?.toLowerCase())
 const search=genre&&!$('#genre')?.value?undefined:q||undefined
 const format=$('#format')?.value
 return {
  search,genre:$('#genre').value||genre,
  formats:format==='SERIES'?['TV','TV_SHORT','ONA','OVA','SPECIAL']:format?[format]:undefined,
  year:Number($('#year')?.value)||undefined,season:$('#season')?.value||undefined,
  status:$('#status')?.value||undefined,sort:[$('#sort')?.value||(search?'SEARCH_MATCH':'POPULARITY_DESC')]
 }
}
let searchTimer,generation=0
function cancelBrowse(){clearTimeout(searchTimer);generation++}
function displayList(list,more=false,n=1,message=''){
 const empty=page===3
 $('.results').innerHTML=message+(list.length||more?`<div class="grid">${cards(list)}</div>`:
 `<div class="empty">${empty?navIcon('list'):icon('search')}<h2>${empty?'Your list is empty':'No matches found'}</h2>
 <p>${empty?'Use the bookmark on any title to save it here.':'Try another title or change the filters.'}</p>
 <button class="ts-button" onclick="${empty?'go(4)':'clearBrowse()'}">${empty?navIcon('search')+'Browse anime':'Clear filters'}</button></div>`)+
 (more?`<button class="more" onclick="browse(false,${n+1})">Load more</button>`:'')
 if(page===4)markBrowseCards()
}
function offlineMatches(o){
 const found=Object.values(catalog).filter(c=>
  (!o.search||[c.name,...Object.values(c.title||{}),...c.genres].join(' ').toLowerCase().includes(o.search.toLowerCase()))&&
  (!o.formats||o.formats.includes(c.format||(c.type==='Series'?'TV':'MOVIE')))&&
  (!o.genre||c.genres.includes(o.genre))&&(!o.year||c.year===o.year)&&
  (!o.status||c.status===o.status)&&(!o.season||c.season===o.season)
 )
 const compare={
  TITLE_ROMAJI:(a,b)=>(a.title?.romaji||a.name).localeCompare(b.title?.romaji||b.name),
  SCORE_DESC:(a,b)=>(b.score||0)-(a.score||0),
  POPULARITY_DESC:(a,b)=>(b.popularity||0)-(a.popularity||0),
  TRENDING_DESC:(a,b)=>(b.trending||0)-(a.trending||0),
  START_DATE_DESC:(a,b)=>(b.year||0)-(a.year||0),
  START_DATE:(a,b)=>(a.year||0)-(b.year||0),
  SEARCH_MATCH:(a,b)=>Number(b.name.toLowerCase().startsWith(o.search.toLowerCase()))-Number(a.name.toLowerCase().startsWith(o.search.toLowerCase()))
 }[o.sort[0]]
 if(compare)found.sort(compare)
 return found.map(c=>c.id)
}
function browse(debounce=false,n=1){
 cancelBrowse()
 const token=generation,opts=optionsForPage()
 const prior=n===1?[]:Array.from(document.querySelectorAll('.results .card'),el=>Number(el.dataset.id))
 const more=$('.more')
 if(n===1)$('.results').innerHTML='<div class="statusline">Searching AniList…</div>'
 else if(more){more.disabled=true;more.textContent='Loading…'}
 searchTimer=setTimeout(async()=>{
  if(token!==generation)return
  try{
   const result=await Anime.search(opts,n)
   if(token!==generation)return
   if(prior.length&&more){
    const items=[...new Set(result.list)].filter(i=>!prior.includes(i))
    const grid=$('.results .grid')
    grid.insertAdjacentHTML('beforeend',cards(items))
    markBrowseCards()
    if(result.more){
     more.disabled=false
     more.textContent='Load more'
     more.onclick=()=>browse(false,n+1)
    }else more.remove()
    grid.children[prior.length]?.querySelector('.card-open').focus()
   }else displayList([...new Set(result.list)],result.more,n,result.stale?cachedNote:'')
  }catch(error){
   if(token!==generation)return
   displayList(prior.length?prior:offlineMatches(opts),false,n,
    warning(error,`browse(false,${n})`)+(prior.length?'':'<div class="statusline">Searching available titles on this device.</div>'))
  }
 },debounce?420:0)
}
function aboutIcon(name){
 const paths={
  story:'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  remove:'M3 10a9 9 0 1 1 2 8M3 4v6h6M9 13h6',
  production:'M3 10h18v9q0 2-2 2H5q-2 0-2-2ZM3 10 2 5l18-3 1 5ZM6 5l3 4m3-5 3 4',
  titles:'M3 5h12M9 3v2M5 8q2 5 8 8M13 5q-1 8-10 13M12 21l5-12 5 12m-8-4h6',
  details:'M4 4h16q2 0 2 2v11q0 2-2 2H4q-2 0-2-2V6q0-2 2-2ZM8 22h8',
  chevron:'M6 9l6 6 6-6'
 }
 return `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${paths[name]}"/></svg>`
}

function renderAbout(root,c,synopsis){
 const group=(icon,label,rows)=>{
  const values=rows.filter(([,value])=>value)
  if(!values.length)return ''
  return `<section><h3>${aboutIcon(icon)}${label}</h3><dl>${values.map(([key,value])=>
   `<dt>${key}</dt><dd${key==='Score'?' class="rating"':''}>${esc(String(value))}</dd>`
  ).join('')}</dl></section>`
 }
 const release=c.release?.length===10?new Date(c.release+'T12:00:00').toLocaleDateString('en-US',{dateStyle:'long'}):c.release
 const movie=c.type==='Movie'||c.format==='MOVIE'
 const duration=runtimeText(c.duration)
 const story=aboutSynopsis(synopsis||'').trim()||'No synopsis available.'
 root.querySelector('.full-story').innerHTML=story.split('\n\n').map(text=>`<p>${esc(text)}</p>`).join('')
 root.querySelector('#about .genres').innerHTML=(c.genres||[]).map(g=>`<span>${esc(g)}</span>`).join('')
 root.querySelector('#about .credits').innerHTML=group('production','Production',[
  ['Director',c.directors?.join(', ')],['Studios',c.studios?.join(', ')]
 ])+group('titles','Titles',[
  ['Original',c.title?.native],['English',c.title?.english],['Romaji',c.title?.romaji]
 ])
 root.querySelector('#facts').innerHTML=group('details',movie?'Movie details':'Series details',[
  ['Format',titleFormat(c)],['Episodes',c.episodes],
  ['Duration',duration&&!movie&&c.episodes!==1?duration+' per episode':duration],
  ['Released',release],['Season',[human(c.season),c.year].filter(Boolean).join(' ')],
  ['Status',human(c.status)],['Score',scoreText(c)],
  ['Popularity',c.popularity?.toLocaleString()],['AniList ID',c.aniId]
 ])+(c.tags?.length?`<details><summary>Tags <span>${c.tags.length}</span>${aboutIcon('chevron')}</summary>${esc(c.tags.join(' · '))}</details>`:'')
}

function renderCast(panel,people){
 if(!people?.length){
  panel.textContent='No characters listed.'
  return
 }
 const mic='<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round"><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4m-3 0h6"/></svg>'
 panel.innerHTML=people.map(({name,native,image,voices})=>`
  <button type="button" class="portrait">
   <span class="cast-initial" aria-hidden="true">${esc([...name][0]||'?')}</span>
   ${image?`<img class="cast-glow" alt="" loading="lazy" src="${esc(image)}">
    <img class="cast-face" alt="" loading="lazy" src="${esc(image)}">`:''}
   <span class="cast-copy">
    <strong>${esc(name)}</strong>
    ${native&&native!==name?`<small lang="ja">${esc(native)}</small>`:''}
    ${voices?.length?`<span class="cast-voice"><span>${mic}Japanese voice</span>${voices.map(esc).join('<br>')}</span>`:''}
   </span>
  </button>`).join('')
 const cards=[...panel.children]
 function select(index){
  cards.forEach((card,n)=>{
   card.setAttribute('aria-pressed',String(index===n))
   card.tabIndex=index===n?0:-1
  })
 }
 panel.tabIndex=-1
 cards.forEach((card,n)=>{
  for(const img of card.querySelectorAll('img')){
   img.onerror=()=>img.remove()
   if(img.complete&&!img.naturalWidth)img.remove()
  }
  card.onclick=()=>select(n)
  card.onkeydown=e=>{
   const next={ArrowLeft:(n+cards.length-1)%cards.length,ArrowRight:(n+1)%cards.length,Home:0,End:cards.length-1}[e.key]
   if(next===undefined)return
   e.preventDefault()
   select(next)
   cards[next].focus()
  }
 })
 select(people.length>1?1:0)
}

function renderRecommendations(root,current,list){
 const panel=root.querySelector('#similar')
 const titles=[...new Set(list)].filter(i=>catalog[i]).slice(0,8)
 panel.replaceChildren()
 panel.onkeydown=null
 if(!titles.length){
  panel.textContent='No recommendations yet.'
  return
 }
 const star='<svg aria-hidden="true" viewBox="0 0 24 24"><path d="m12 2 3 6.5 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1Z"/></svg>'
 const stage=document.createElement('div')
 stage.className='similar-stage'
 stage.innerHTML=titles.map(i=>{
  const c=catalog[i]
  const shared=c.genres.filter(g=>current.genres.includes(g)).slice(0,3)
  const info=[c.score?`<b>${star}${esc(scoreText(c))}</b>`:'',esc(c.year),esc(titleFormat(c))].filter(Boolean)
  return `<div class="card" data-id="${i}">
   <button class="card-open" data-id="${i}" title="${esc(c.name)}">
    ${cardArt(i,false)}${cardArt(i,true,true)}
    <span class="similar-copy">
     <strong>${esc(c.name)}</strong>
     <span class="similar-meta">${info.join('<i aria-hidden="true"></i>')}
      ${shared.length?`<span>${esc(shared.join(' · '))}</span>`:''}
     </span>
    </span>
   </button>${cardBookmark(i)}
  </div>`
 }).join('')
 panel.append(stage)
 const cards=[...stage.children]
 const controls=document.createElement('div')
 controls.className='similar-controls'
 controls.innerHTML=`<button aria-label="Previous recommendation">${icon('left')}</button>
  <div>${titles.map(i=>`<button aria-label="Show ${esc(catalog[i].name)}"></button>`).join('')}</div>
  <button aria-label="Next recommendation">${icon('right')}</button>`
 if(cards.length>1)panel.append(controls)
 const dots=controls.querySelectorAll(':scope > div > button')
 let selected=0
 function choose(index){
  const count=cards.length
  selected=(index+count)%count
  cards.forEach((card,n)=>{
   // Use the shortest route around the ring. Hide the opposite card in an eight-title set.
   let offset=(n-selected+count)%count
   if(offset>count/2)offset-=count
   const distance=Math.abs(offset),active=distance===0
   const wrap=Math.abs(offset-Number(card.dataset.offset))>count/2
   card.dataset.offset=offset
   card.dataset.distance=distance
   card.style.setProperty('--side',Math.sign(offset))
   card.style.zIndex=count-distance
   card.classList.toggle('jump',wrap)
   card.inert=distance>3
   const open=card.querySelector('.card-open')
   open.tabIndex=active?0:-1
   open.setAttribute('aria-label',(active?'Open ':'Show ')+catalog[titles[n]].name)
   card.querySelector('.card-save').hidden=!active
   dots[n].setAttribute('aria-current',String(active))
   dots[n].tabIndex=active?0:-1
  })
 }
 cards.forEach((card,n)=>{
  card.querySelector('.card-open').onclick=()=>n===selected?details(titles[n]):choose(n)
  dots[n].onclick=()=>choose(n)
 })
 controls.firstElementChild.onclick=()=>choose(selected-1)
 controls.lastElementChild.onclick=()=>choose(selected+1)
 panel.onkeydown=e=>{
  if(e.altKey||e.ctrlKey||e.metaKey)return
  const next={ArrowLeft:selected-1,ArrowRight:selected+1,Home:0,End:cards.length-1}[e.key]
  if(next===undefined)return
  e.preventDefault()
  choose(next)
  if(e.target.closest('.similar-controls div'))dots[selected].focus()
  else if(stage.contains(e.target))cards[selected].querySelector('.card-open').focus()
 }
 let start
 stage.addEventListener('touchstart',e=>{start=e.touches.length===1?e.touches[0]:null},{passive:true})
 stage.addEventListener('touchend',e=>{
  if(!start)return
  const end=e.changedTouches[0],dx=end.clientX-start.clientX
  if(Math.abs(dx)>45&&Math.abs(dx)>Math.abs(end.clientY-start.clientY)){
   if(e.cancelable)e.preventDefault()
   choose(selected+(dx<0?1:-1))
  }
  start=null
 })
 choose(0)
}

async function loadFacts(i){
 const box=modal.querySelector('#facts')
 const root=box.closest('.title-preview')
 const status=root.querySelector('.detail-status')
 const cast=root.querySelector('.cast')
 status.textContent='Loading AniList details…'
 try{
  const {item:c,stale}=await Anime.details(i)
  if(!box.isConnected||!modal.open)return
  syncTrailer(i)
  const synopsis=c.description||desc[i]||'No synopsis available.'
  root.querySelector('.synopsis').textContent=synopsis
  renderAbout(root,c,synopsis)
  const heading=root.querySelector('#dialog-title')
  heading.setAttribute('aria-label',c.name)
  if(!heading.querySelector('img'))heading.textContent=c.name
  seriesInfo(root,i)
  renderCast(cast,c.characters)
  renderRecommendations(root,c,c.recommendations)
  status.innerHTML=stale?cachedNote:''
 }catch(error){
  if(!box.isConnected)return
  const c=catalog[i]
  renderRecommendations(root,c,ids.filter(n=>n!==i&&catalog[n].genres.some(g=>c.genres.includes(g))))
  status.innerHTML=warning(error,`loadFacts(${i})`)
 }
}
