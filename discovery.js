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
 updateRails()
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
async function loadFacts(i){
 const box=modal.querySelector('#facts')
 const root=box.closest('.title-preview')
 const status=root.querySelector('.detail-status')
 const similar=root.querySelector('.suggestions')
 const cast=root.querySelector('.cast')
 status.textContent='Loading AniList details…'
 try{
  const {item:c,stale}=await Anime.details(i)
  if(!box.isConnected||!modal.open)return
  syncTrailer(i)
  const synopsis=c.description||desc[i]||'No synopsis available.'
  root.querySelector('.synopsis').textContent=synopsis
  root.querySelector('.full-story').textContent=synopsis.replace(/\n\s*\n/g,'\n\n')
  const heading=root.querySelector('#dialog-title')
  heading.setAttribute('aria-label',c.name)
  if(!heading.querySelector('img'))heading.textContent=c.name
  root.querySelector('.title-story h3').textContent='About '+c.name
  seriesInfo(root,i)
  const release=c.release?.length===10?new Date(c.release+'T12:00:00').toLocaleDateString('en-US',{dateStyle:'long'}):c.release
  const values=[
   ['Original title',c.title.native],['Studio',c.studios.join(', ')],['Director',c.directors?.join(', ')],
   ['Format',c.type],['Released',release],['Status',human(c.status)],
   ['English',c.title.english],['Romaji',c.title.romaji],['Episodes',c.episodes],
   ['Duration',runtimeText(c.duration)],['Genres',c.genres.join(', ')],
   ['Season',[human(c.season),c.year].filter(Boolean).join(' ')],['Score',scoreText(c)],
   ['Popularity',c.popularity?.toLocaleString()],['AniList ID',c.aniId]
  ]
  box.innerHTML=`<dl>${values.filter(([,v])=>v).map(([k,v])=>`<dt>${k}</dt><dd>${esc(String(v))}</dd>`).join('')}</dl>
   ${c.tags.length?`<details><summary>Tags (${c.tags.length})</summary>${esc(c.tags.join(' · '))}</details>`:''}`
  if(c.cover||c.poster||ids.includes(i)){
   const cover=document.createElement('img')
   cover.alt=c.name+' cover'
   cover.src=ids.includes(i)?localPoster(i):c.cover||c.poster
   cover.onerror=()=>cover.remove()
   root.querySelector('#about').prepend(cover)
  }
  cast.innerHTML=c.characters.map(person=>`<div>${person.image?`<img loading="lazy" alt="" src="${esc(person.image)}" onerror="this.hidden=true">`:''}${esc(person.name)}</div>`).join('')||'No characters listed.'
  similar.innerHTML=cards(c.recommendations)||'<span>No recommendations yet.</span>'
  status.innerHTML=stale?cachedNote:''
 }catch(error){
  if(!box.isConnected)return
  const c=catalog[i]
  similar.innerHTML=cards(ids.filter(n=>n!==i&&catalog[n].genres.some(g=>c.genres.includes(g))))
  status.innerHTML=warning(error,`loadFacts(${i})`)
 }
 paging(similar)
}
