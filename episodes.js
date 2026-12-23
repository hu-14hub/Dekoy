async function showEpisodes(i,arc=false){
 let c=catalog[i]
 const title=arc?names[0]:i===0?'One Piece':c.name
 let failed=false
 const instant=arc||EpisodeSource.hasLocal(c.aniId)&&!episodeRanges[c.aniId]||c.type==='Movie'&&c.description
 let loading
 if(!instant||(EpisodeSource.hasLocal(c.aniId)&&typeof episodeData==='undefined')){
  show(`<article class="ep-message"><h2 id="dialog-title">${esc(title)}</h2><p role="status">Loading episodes…</p></article>`)
  loading=modal.querySelector('.ep-message')
  applyLogo(i,loading.querySelector('h2'))
  if(!instant&&!c.streams){
   try{c=(await Anime.details(i)).item}catch{failed=true}
   if(!modal.open||!loading.isConnected)return
  }
 }
 const episodes=await EpisodeSource.load(c,arc)
 if(loading&&(!modal.open||!loading.isConnected))return
 const count=episodes.length
 if(!count){
  const message=c.status==='NOT_YET_RELEASED'?'This title hasn’t premiered yet.':'Episode information is unavailable.'
  show(`<article class="ep-message"><h2 id="dialog-title">${esc(title)}</h2><p>${message}</p>
   ${failed?`<button class="ts-button" onclick="showEpisodes(${i})">Retry</button>`:''}</article>`)
  applyLogo(i,modal.querySelector('#dialog-title'))
  modal.querySelector('.close').focus()
  return
 }
 const first=arc?episodeRanges[c.aniId].first:1
 const episodeNumber=n=>episodes[n].num??first+n

 const local=ids.includes(i)?'art/'+c.aniId+'.jpg':c.banner||c.cover||c.image
 const number=n=>c.type==='Movie'?'Movie':'Episode '+episodeNumber(n)
 const options=Array.from({length:Math.ceil(count/25)},(_,n)=>
  `<option value="${25*n}">${episodeNumber(n*25)}–${episodeNumber(Math.min(count-1,n*25+24))}</option>`).join('')
 const list=episodes.map((ep,n)=>`<li>
  <button type="button" data-watch="${i}-${episodeNumber(n)}" aria-pressed="false" tabindex="-1">
   <img loading="lazy" alt="">
   <span class="ep-num">${number(n)}</span>${ep.rating?`<span class="ep-rating">★ ${ep.rating}</span>`:''}
   ${ep.name&&ep.name!==number(n)?`<strong>${esc(ep.name)}</strong>`:''}
   ${ep.minutes?`<small>${ep.minutes} min</small>`:''}
     <span class="watch-state"></span><span class="watch-line"></span></button></li>`).join('')
 show(`<article class="episode-list">
  <div class="ep-art" ></div>
  <div class="ep-copy">
   <h2 id="dialog-title" aria-label="${esc(title)}">${esc(title)}</h2>
   <div aria-live="polite" aria-atomic="true"><div class="ep-meta"></div><h3></h3><p></p></div>
  </div>
  <div class="ep-heading"><h3>${c.type==='Movie'?'Feature film':'Episodes'}</h3>
   ${count>25?`<select aria-label="Jump to episode range">${options}</select>`:''}
   ${count>1?'<div class="ep-nav"></div>':''}
  </div>
  <ol aria-label="${esc(title)}">${list}</ol>
  <footer>${episodes.some(e=>e.maze)||arc?'TVmaze · CC BY-SA 4.0 · ':''}AniList${!instant?' · AniZip':''}</footer>
 </article>`)
 const root=modal.querySelector('.episode-list')
 if(local)root.querySelector('.ep-art').style.backgroundImage='url('+JSON.stringify(local)+')'
 const rail=root.querySelector('ol'),buttons=[...rail.querySelectorAll('button')]
 rail.onwheel=scrollCards
 const select=root.querySelector('select'),nav=root.querySelector('.ep-nav')
 const label=root.querySelector('h2')
 if(arc)label.innerHTML='ONE PIECE <span>Land of Wano</span>'
 if(!arc&&i===0)label.textContent='One Piece'
 applyLogo(i,label)
 const numbers=episodes.map((_,n)=>episodeNumber(n))
 const playback=LocalPlayer.episodes(root,c.aniId,{
  i,arc,numbers,choose:n=>chooseEpisode(n,true),
  displayNumber:n=>EpisodeSource.displayNumber(c,episodes[n],numbers[n])
 })
 let selected=0
 function chooseEpisode(n,focus=false){
  if(n<0||n>=buttons.length)return
  buttons[selected].tabIndex=-1
  buttons[selected].setAttribute('aria-pressed','false')
  selected=n
  const ep=episodes[n],button=buttons[n]
  playback(episodeNumber(n),number(n))
  button.tabIndex=0
  button.setAttribute('aria-pressed','true')
  const art=root.querySelector('.ep-art')
  const img=new Image()
  img.alt=''
  img.onload=()=>{if(selected===n&&root.isConnected)art.replaceChildren(img)}
  img.onerror=()=>{
   if(selected!==n)return
   art.replaceChildren()
   if(ep.alternate&&img.src!==ep.alternate){img.onerror=null;img.src=ep.alternate}
  }
  if(ep.still)img.src=ep.still
  else art.replaceChildren()
  root.querySelector('.ep-meta').textContent=[number(n),ep.date&&new Date(ep.date+'T12:00:00').toLocaleDateString('en-US',{dateStyle:'medium'}),ep.minutes&&ep.minutes+' min'].filter(Boolean).join('   ·   ')
  root.querySelector('.ep-copy h3').textContent=ep.name||''
  root.querySelector('p').textContent=ep.summary||'Episode synopsis unavailable.'
  root.querySelector('p').scrollTop=0
  if(select)select.value=String(Math.floor(n/25)*25)
  if(nav){
   nav.firstElementChild.disabled=n===0
   nav.lastElementChild.disabled=n===count-1
  }
  if(focus){
   button.focus({preventScroll:true})
   button.scrollIntoView({block:'nearest',inline:'nearest'})
  }
 }
 if(nav){
  nav.innerHTML=round('left','Previous episode','')+round('right','Next episode','')
  nav.firstElementChild.onclick=()=>chooseEpisode(selected-1,true)
  nav.lastElementChild.onclick=()=>chooseEpisode(selected+1,true)
 }
 if(select)select.onchange=()=>{
  const index=Number(select.value)
  chooseEpisode(index,true)
  // The browser can restore focus to the picker after dispatching change.
  requestAnimationFrame(()=>{
   if(document.activeElement===select&&selected===index)buttons[index].focus({preventScroll:true})
  })
 }
 buttons.forEach((btn,n)=>{
  if(WatchHistory.entry(i,episodeNumber(n)))WatchHistory.paint(i,episodeNumber(n))
  if(playback.stream)btn.title='Play with Smart stream (P2P). Peers can see your IP and receive pieces.'
  btn.onclick=()=>{
   if(LocalPlayer.busy())return
   chooseEpisode(n,true)
   playback.stream?.()
  }
  const img=btn.querySelector('img')
  const ep=episodes[n]
  const candidates=[...new Set([ep.still?.replace('/original_untouched/','/medium_landscape/'),ep.still,ep.alternate].filter(Boolean))]
  function nextImage(){
   const src=candidates.shift()
   if(src)img.src=src
   else {img.hidden=true;btn.classList.add('no-still')}
  }
  img.onload=()=>{img.hidden=false}
  img.onerror=nextImage
  nextImage()
 })
 root.onkeydown=e=>{
  if(e.target.closest('select,.episode-playback'))return
  const next={ArrowLeft:selected-1,ArrowRight:selected+1,Home:0,End:count-1}[e.key]
  if(next!==undefined){e.preventDefault();chooseEpisode(next,true)}
 }
 const initial=Math.max(0,numbers.indexOf(LocalPlayer.playing(c.aniId)??WatchHistory.latest(i)?.episode))
 chooseEpisode(initial,true)
 modal.scrollTop=0
 if(rail.getBoundingClientRect().bottom>innerHeight)rail.scrollIntoView({block:'end'})
}
