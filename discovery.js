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
 return `<div class="statusline" role="status">${esc(AniError.describe(error))} <button onclick="${retry}">Retry</button></div>`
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
 function select(id,label,values){
  return `<select id="${id}" aria-label="${label}"><option value="">${label}</option>${values.map(v=>`<option value="${v}">${({TV:'TV',TV_SHORT:'TV Short',OVA:'OVA',ONA:'ONA',SCORE_DESC:'Highest rated',POPULARITY_DESC:'Most popular',TRENDING_DESC:'Trending',START_DATE_DESC:'Newest',TITLE_ROMAJI:'Title A–Z'})[v]||human(v)}</option>`).join('')}</select>`
 }
 return `<div class="browse-tools">
  <div class="categories" role="group" aria-label="Category">
   ${[['','All'],['SERIES','Series'],['MOVIE','Movies']].map(([value,name])=>
    `<button data-format="${value}" onclick="$('#format').value=this.dataset.format;browse()">${name}</button>`).join('')}
  </div>
  <button class="filter-toggle" aria-expanded="false" aria-controls="browse-filters"
   onclick="this.setAttribute('aria-expanded',String(!$('#browse-filters').toggleAttribute('hidden')))">${icon('filters')}Filters</button>
  <div class="sort-shell" onchange="browse()">${icon('sort')}${select('sort','Sort by',MediaModel.sorts)}</div>
 </div>
 <div class="advanced" id="browse-filters" hidden onchange="browse()">
 ${select('genre','Genre',MediaModel.genres)}${select('format','Format',['SERIES',...MediaModel.kinds])}
 ${select('season','Season',['WINTER','SPRING','SUMMER','FALL'])}
 ${select('year','Year',Array.from({length:new Date().getFullYear()-1914},(_,n)=>String(new Date().getFullYear()+2-n)))}
 ${select('status','Status',MediaModel.statuses)}
 <button onclick="go(4)">Reset</button></div>`
}
function optionsForPage(){
 const q=$('input')?.value.trim()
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
 $('.results').innerHTML=message+(list.length?`<div class="grid">${cards(list)}</div>`:
 `<div class="empty">${icon(empty?'list':'search')}<h2>${empty?'Your list is empty':'No matches found'}</h2>
 <p>${empty?'Select + on a title to keep it here.':'Try another title or change the filters.'}</p>
 <button class="ts-button" onclick="go(4)">${empty?'Browse':'Clear filters'}</button></div>`)+
 (more?`<button class="more" onclick="browse(false,${n+1})">Load more</button>`:'')
}
function offlineMatches(o){
 return Object.values(catalog).filter(c=>
  (!o.search||[c.name,...Object.values(c.title||{}),...c.genres].join(' ').toLowerCase().includes(o.search.toLowerCase()))&&
  (!o.formats||o.formats.includes(c.format||(c.type==='Series'?'TV':'MOVIE')))&&
  (!o.genre||c.genres.includes(o.genre))&&(!o.year||c.year===o.year)&&
  (!o.status||c.status===o.status)&&(!o.season||c.season===o.season)
 ).map(c=>c.id)
}
function browse(debounce=false,n=1){
 cancelBrowse()
 const token=generation,opts=optionsForPage()
 const sort=$('#sort')
 sort.options[0].textContent=opts.search?'Relevance':'Most popular'
 sort.options[0].hidden=!opts.search
 const format=$('#format').value
 for(const button of document.querySelectorAll('.categories [data-format]')){
  button.setAttribute('aria-pressed',button.dataset.format===format)
 }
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
 const box=$('#facts')
 box.textContent='Loading AniList details…'
 try{
  const {item:c,stale}=await Anime.details(i)
  if(!box.isConnected)return
  syncTrailer(i)
  $('.synopsis').textContent=c.description||desc[i]||'No synopsis available.'
  $('.full-story').textContent=$('.synopsis').textContent.replace(/\n\s*\n/g,'\n\n')
  const heading=$('#dialog-title')
  heading.setAttribute('aria-label',c.name)
  if(!heading.querySelector('img'))heading.textContent=c.name
  modal.querySelector('.meta').outerHTML=previewMeta(i)
  const values=[
   ['AniList ID',c.aniId],['English',c.title.english],['Romaji',c.title.romaji],['Native',c.title.native],
   ['Score',scoreText(c)],['Popularity',c.popularity?.toLocaleString()],['Release',c.release],
   ['Season',[human(c.season),c.year].filter(Boolean).join(' ')],['Status',human(c.status)],
   ['Episodes',c.episodes],['Duration',c.duration&&c.duration+' min'],['Studios',c.studios.join(', ')],
   ['Genres',c.genres.join(', ')]
  ]
  const section=(label,content)=>content?`<h3>${label}</h3>${content}`:''
  const characters=c.characters.map(person=>`<div>${person.image?`<img loading="lazy" alt="" src="${esc(person.image)}" onerror="this.hidden=true">`:''}${esc(person.name)}</div>`).join('')
  box.innerHTML=(stale?cachedNote:'')+`<div class="overview">
   ${c.cover?`<img src="${esc(c.cover)}" alt="${esc(c.name)} cover" onerror="this.hidden=true">`:''}
   <dl>${values.map(([k,v])=>`<dt>${k}</dt><dd>${esc(v??'')||'—'}</dd>`).join('')}</dl></div>
   ${c.tags.length?`<details><summary>Tags (${c.tags.length})</summary>${esc(c.tags.join(' · '))}</details>`:''}
   ${section('Characters',characters&&`<div class="cast">${characters}</div>`)}
   ${section('Recommendations',c.recommendations.length?`<div class="suggestions">${cards(c.recommendations)}</div>`:'')}`
 }catch(error){
  if(box.isConnected)box.innerHTML=warning(error,`loadFacts(${i})`)
 }
}
