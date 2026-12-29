function seriesInfo(root,i){
 const c=catalog[i],format=c.format==='TV'?'TV Series':c.format==='MOVIE'?'Movie':c.format||c.type
 root.querySelector('.season').textContent=[human(c.season),c.year].filter(Boolean).join(' ')
 root.querySelector('.original').textContent=[c.title?.romaji,c.title?.native].find(t=>t&&t!==c.name)||''
 const badges=[c.type==='Movie'?runtimeText(c.duration):c.episodes&&c.episodes+' Episodes',format,human(c.status)]
 root.querySelector('.badges').innerHTML=badges.filter(Boolean).map(t=>'<span>'+esc(String(t))+'</span>').join('')+
  (c.score?'<b>'+esc(String(c.score))+'%</b>':'')
 const relations=root.querySelector('.relations')
 const items=(c.relations||[]).filter(r=>r.id!=null&&catalog[r.id]&&r.id!==i)
 relations.hidden=!items.length
 relations.innerHTML='<h3>Relations</h3><div class="related">'+items.map(r=>
  `<button class="relation" onclick="details(${r.id})">${cardArt(r.id,false)}
   <span><b>${esc(human(r.kind)||'Related')}</b><strong>${esc(catalog[r.id].name)}</strong>
   <small>${esc(catalog[r.id].format==='TV'?'TV Series':catalog[r.id].format||catalog[r.id].type)}</small></span></button>`
 ).join('')+'</div>'
}

async function showEpisodes(i,arc=false){
 const item=catalog[i]
 const title=arc?names[0]:i===0?'One Piece':item.name
 const text=esc(item.description||desc[i]||'')
 show(`<article class="title-preview episode-list">
  <div class="back-art">${media(i,true)}</div>
  <div class="series-top">
   ${cardArt(i,false)}
   <div><div class="season"></div><h2 id="dialog-title" aria-label="${esc(title)}">${esc(title)}</h2>
   <div class="original"></div><div class="badges"></div><p class="synopsis">${text}</p></div>
  </div>
  <div class="ep-copy preview-controls">
   <button class="ts-button pending" disabled>Loading episodes…</button>
   ${detailIcons(i)}
  </div>
  <section class="relations" hidden></section>
  <section class="title-info">
   <div class="detail-heading">
    <div role="tablist" aria-label="Title information">
     <button role="tab" id="tab-episodes" aria-controls="episode-options">Episodes</button>
     <button role="tab" id="tab-cast" aria-controls="characters">Characters</button>
     <button role="tab" id="tab-about" aria-controls="about">About</button>
     <button role="tab" id="tab-similar" aria-controls="similar">More Like This</button>
    </div>
    <div class="paging" hidden>${round('left','Scroll left','shiftRail(this,-1)')}${round('right','Scroll right','shiftRail(this,1)')}</div>
   </div>
   <div role="tabpanel" id="similar" aria-labelledby="tab-similar" class="suggestions rail" onscroll="paging(this)" onwheel="scrollCards(event)" hidden></div>
   <div role="tabpanel" id="episode-options" aria-labelledby="tab-episodes"></div>
   <div role="tabpanel" id="characters" aria-labelledby="tab-cast" class="cast" tabindex="0" hidden></div>
   <div role="tabpanel" id="about" aria-labelledby="tab-about" tabindex="0" hidden>
    <div class="title-story"><h3>About ${esc(title)}</h3><p class="full-story">${text}</p>
     ${externalAction(i)}
     ${recent.includes(i)?`<button class="remove" onclick="finish(${i})">Remove from Continue Watching</button>`:''}
    </div><div id="facts"></div>
   </div>
   <div class="detail-status" role="status"></div>
  </section>
 </article>`)
 const root=modal.querySelector('.episode-list')
 modal.scrollTop=0
 setupDetailTabs(root)
 seriesInfo(root,i)
 syncTrailer(i)
 const facts=loadFacts(i)
 const instant=arc||EpisodeSource.hasLocal(item.aniId)&&!episodeRanges[item.aniId]||item.type==='Movie'&&item.description
 if(!instant&&!item.streams)await facts
 if(!root.isConnected||!modal.open)return
 const c=catalog[i]
 const episodes=await EpisodeSource.load(c,arc).catch(()=>[])
 if(!root.isConnected||!modal.open)return
 const rail=root.querySelector('#episode-options'),controls=root.querySelector('.ep-copy')
 const pending=controls.querySelector('.pending')
 if(!episodes.length){
  pending.remove()
  if(c.status==='NOT_YET_RELEASED')rail.textContent='This title hasn’t premiered yet.'
  else rail.innerHTML=loadError('Episode information unavailable.',`showEpisodes(${i},${Boolean(arc)})`)
  return
 }
 const first=arc?episodeRanges[c.aniId].first:1
 const numbers=episodes.map((ep,n)=>ep.num??first+n)
 const movie=c.type==='Movie'
 const number=n=>movie?'Movie':'Episode '+numbers[n]
 const displayNumber=n=>EpisodeSource.displayNumber(c,episodes[n],numbers[n])
 rail.innerHTML=episodes.map((ep,n)=>{
  const date=ep.date&&new Date(ep.date+'T12:00:00').toLocaleDateString('en-US',{dateStyle:'medium'})
  const name=ep.name&&ep.name!==number(n)?(movie?'':numbers[n]+'. ')+ep.name:number(n)
  return `<button class="episode" data-watch="${i}-${numbers[n]}" aria-pressed="false" tabindex="-1">
   <span class="thumb"><img loading="lazy" alt="">${ep.minutes?`<small>${Number(ep.minutes)}m</small>`:''}<b class="watch-state"></b></span>
   <span class="ep-text"><strong>${esc(name)}</strong><span>${esc(ep.summary||'')}</span>
    <small>${esc([date,ep.rating&&'★ '+ep.rating].filter(Boolean).join('　·　'))}</small></span></button>`
 }).join('')+`<footer>${episodes.some(e=>e.maze)||arc?'TVmaze · CC BY-SA 4.0 · ':''}AniList${!instant?' · AniZip':''}</footer>`
 const buttons=[...rail.querySelectorAll('.episode')]
 const playback=LocalPlayer.episodes(root,c.aniId,{
  i,arc,numbers,episodeName:n=>episodes[n]?.name,choose:n=>choose(n),displayNumber
 })
 const row=controls.querySelector('.episode-playback')
 if(row){
  pending.remove()
  row.querySelector('[data-play]').after(...[...controls.children].filter(el=>el!==row))
 }else{
  pending.disabled=false
  pending.onclick=()=>c.url?watch(i):notify('Open DEKOY Desktop to play this title.')
 }
 let selected
 function choose(n,focus=false){
  if(!buttons[n])return
  if(selected!==n){
   if(selected!=null){
    buttons[selected].tabIndex=-1
    buttons[selected].ariaPressed='false'
   }
   selected=n
   buttons[n].tabIndex=0
   buttons[n].ariaPressed='true'
   playback(numbers[n],number(n))
   if(!row)pending.textContent='Play '+displayNumber(n)
  }
  if(focus)buttons[n].focus()
 }
 buttons.forEach((btn,n)=>{
  if(WatchHistory.entry(i,numbers[n]))WatchHistory.paint(i,numbers[n])
  btn.onclick=()=>{
   if(LocalPlayer.busy())return
   choose(n)
   const play=controls.querySelector('[data-play]')||pending
   if(!play.disabled)play.focus({preventScroll:true})
   controls.scrollIntoView({block:'nearest',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})
  }
  const img=btn.querySelector('img'),ep=episodes[n]
  const sources=[...new Set([ep.still?.replace('/original_untouched/','/medium_landscape/'),ep.still,ep.alternate,c.banner,ids.includes(i)&&'art/'+c.aniId+'.jpg',c.cover].filter(Boolean))]
  function nextImage(){
   if(sources.length)img.src=sources.shift()
   else img.remove()
  }
  img.onerror=nextImage
  nextImage()
 })
 // Keep arrow navigation available on first opening the full-page dialog.
 modal.querySelector('.close').onkeydown=e=>{
  if(!rail.hidden&&['ArrowLeft','ArrowRight'].includes(e.key))rail.onkeydown(e)
 }
 rail.onkeydown=e=>{
  if(LocalPlayer.busy())return
  const cols=getComputedStyle(rail).gridTemplateColumns.split(' ').length
  const next={ArrowLeft:selected-1,ArrowRight:selected+1,ArrowUp:selected-cols,ArrowDown:selected+cols,Home:0,End:buttons.length-1}[e.key]
  if(next!==undefined){e.preventDefault();choose(next,true)}
 }
 choose(Math.max(0,numbers.indexOf(LocalPlayer.playing(c.aniId)??WatchHistory.latest(i)?.episode)))
}
