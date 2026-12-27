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
   ${ep.name&&ep.name!==number(n)?`<span class="ep-accessible-title">${esc(ep.name)}</span>`: ''}
   ${ep.minutes?`<small>${ep.minutes} min</small>`:''}
     <span class="watch-state"></span><span class="watch-line"></span></button></li>`).join('')
 show(`<article class="episode-list">
  <div class="ep-top">
   <h2 id="dialog-title" aria-label="${esc(title)}">${esc(title)}</h2>
   ${count>1?`<button class="ep-toggle" aria-expanded="false" aria-controls="episode-options">
    <svg aria-hidden="true" width="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6">
     <rect x="2" y="2" width="6" height="6" rx="1.5"/><rect x="12" y="2" width="6" height="6" rx="1.5"/>
     <rect x="2" y="12" width="6" height="6" rx="1.5"/><rect x="12" y="12" width="6" height="6" rx="1.5"/>
    </svg><span>All episodes</span><b>${count}</b></button>`:''}
  </div>
  <div class="ep-heading" hidden>
   <h3>All episodes</h3>
   ${count>25?`<select aria-label="Jump to episode range">${options}</select>`:''}
  </div>
  <ol id="episode-options" aria-label="${esc(title)}">${list}</ol>
  <div class="ep-copy">
   <div aria-live="polite" aria-atomic="true"><div class="ep-meta"></div><h3></h3><p></p></div>
  </div>
  <footer>${episodes.some(e=>e.maze)||arc?'TVmaze · CC BY-SA 4.0 · ':''}AniList${!instant?' · AniZip':''}</footer>
 </article>`)
 const root=modal.querySelector('.episode-list')
 const top=root.querySelector('.ep-top')
 top.append(modal.querySelector('.close'))
 const rail=root.querySelector('ol'),buttons=[...rail.querySelectorAll('button')]
 const select=root.querySelector('select'),toggle=root.querySelector('.ep-toggle')
 const heading=root.querySelector('.ep-heading')
 const art=document.createElement('span')
 art.className='ep-art'
 const arrows=['left','right'].map(dir=>{
  const arrow=document.createElement('span')
  arrow.className='ep-arrow'
  arrow.innerHTML=icon(dir)
  return arrow
 })
 const background=url=>url?'url('+JSON.stringify(url)+')':'none'
 root.style.setProperty('--fallback',background(local))
 const label=root.querySelector('h2')
 if(arc)label.innerHTML='ONE PIECE <span>Land of Wano</span>'
 if(!arc&&i===0)label.textContent='One Piece'
 applyLogo(i,label)
 const numbers=episodes.map((_,n)=>episodeNumber(n))
 const playback=LocalPlayer.episodes(root,c.aniId,{
  i,arc,numbers,episodeName:n=>episodes[n]?.name,choose:n=>chooseEpisode(n,true),
  displayNumber:n=>EpisodeSource.displayNumber(c,episodes[n],numbers[n])
 })
 const streamNotice=()=>playback.external?.()?'Select for Re:ANIME browser playback':'Play with Smart stream (P2P). Peers can see your IP and receive pieces.'
 root.querySelector('.episode-playback select')?.addEventListener('change',()=>{
  for(const [n,btn] of buttons.entries())btn.title=expanded||selected===n?streamNotice():number(n)
 })
 let selected=0,expanded=false
 const copy=root.querySelector('.ep-copy [aria-live]')
 const reduced=matchMedia('(prefers-reduced-motion: reduce)')
 let cleanup
 function stopMotion(){
  cleanup?.()
  root.classList.remove('ep-moving')
 }
 function startMotion(next){
  stopMotion()
  if(expanded||reduced.matches||Math.abs(next-selected)!==1||!root.querySelector('.ep-current'))return
  root.classList.add('ep-moving')
  const leaving=buttons[2*selected-next]?.parentElement
  const backdrop=document.createElement('div')
  backdrop.className='ep-previous'
  backdrop.style.backgroundImage=root.style.getPropertyValue('--still')
  root.prepend(backdrop)
  const previous=copy.cloneNode(true)
  previous.removeAttribute('aria-live')
  previous.setAttribute('aria-hidden','true')
  previous.className='ep-previous-copy'
  copy.after(previous)
  previous.querySelector('p').scrollTop=copy.querySelector('p').scrollTop
  const animate=(el,frames,duration,delay=0)=>el.animate(frames,{
   duration,delay,easing:'cubic-bezier(.22,.78,.22,1)',fill:'both'
  })
  const fade=animate(backdrop,[{opacity:.8},{opacity:0}],520)
  animate(previous,[{opacity:1},{opacity:0,transform:'translateY(-9px)'}],155)
  const enter=animate(copy,[{opacity:0,transform:'translateY(13px)'},{opacity:1,transform:'none'}],320,135)
  cleanup=()=>{
   fade.onfinish=null
   enter.cancel()
   previous.remove()
   backdrop.remove()
   leaving?.classList.remove('ep-leave-left','ep-leave-right')
   cleanup=null
  }
  fade.onfinish=stopMotion
  return leaving
 }
 function showGrid(open){
  if(open&&LocalPlayer.busy())return
  stopMotion()
  expanded=open
  if(playback.stream)for(const index of [selected-1,selected+1]){
   if(buttons[index])buttons[index].title=open?streamNotice():number(index)
  }
  root.classList.toggle('ep-expanded',open)
  heading.hidden=!open
  toggle.setAttribute('aria-expanded',open)
  toggle.querySelector('span').textContent=open?'Back':'All episodes'
  modal.scrollTop=0
  buttons[selected].focus({preventScroll:true})
  if(open)buttons[selected].scrollIntoView({block:'center'})
 }
 if(toggle)toggle.onclick=()=>showGrid(!expanded)
 function chooseEpisode(n,focus=false){
  if(n<0||n>=buttons.length)return
  const leaving=startMotion(n)
  buttons[selected].tabIndex=-1
  buttons[selected].setAttribute('aria-pressed','false')
  for(const index of [selected-1,selected,selected+1]){
   if(buttons[index])buttons[index].parentElement.className=''
  }
  if(leaving)leaving.className=n>selected?'ep-leave-left':'ep-leave-right'
  selected=n
  const ep=episodes[n],button=buttons[n]
  playback(episodeNumber(n),number(n))
  button.tabIndex=0
  button.setAttribute('aria-pressed','true')
  button.parentElement.className='ep-current'
  if(playback.stream)button.title=streamNotice()
  button.append(art)
  arrows.forEach(arrow=>arrow.remove())
  for(const [k,index] of [n-1,n+1].entries()){
   const adjacent=buttons[index]
   if(!adjacent)continue
   adjacent.parentElement.className=k?'ep-after':'ep-before'
   adjacent.append(arrows[k])
   if(playback.stream)adjacent.title=expanded?streamNotice():number(index)
  }
  art.replaceChildren()
  root.style.setProperty('--still',background(ep.still||ep.alternate||local))
  const img=new Image()
  img.alt=''
  img.onload=()=>{
   if(selected!==n||!root.isConnected)return
   art.replaceChildren(img)
   root.style.setProperty('--still',background(img.src))
  }
  img.onerror=()=>{
   if(selected!==n||!root.isConnected)return
   if(ep.alternate&&img.src!==ep.alternate)img.src=ep.alternate
   else root.style.setProperty('--still',background(local))
  }
  if(ep.still||ep.alternate)img.src=ep.still||ep.alternate
  root.querySelector('.ep-meta').textContent=[number(n),ep.date&&new Date(ep.date+'T12:00:00').toLocaleDateString('en-US',{dateStyle:'medium'}),ep.minutes&&ep.minutes+' min',ep.rating&&'★ '+ep.rating].filter(Boolean).join(' · ')
  root.querySelector('.ep-copy h3').textContent=ep.name||''
  root.querySelector('p').textContent=ep.summary||'Episode synopsis unavailable.'
  root.querySelector('p').scrollTop=0
  if(select)select.value=String(Math.floor(n/25)*25)
  if(focus){
   button.focus({preventScroll:true})
   if(expanded)button.scrollIntoView({block:'nearest'})
  }
 }
 // One step per wheel gesture. Let the dialog scroll at the limits.
 let lastStep=-Infinity
 rail.onwheel=e=>{
  if(expanded||e.ctrlKey||e.altKey||e.metaKey)return
  const delta=Math.abs(e.deltaX)>Math.abs(e.deltaY)?e.deltaX:e.deltaY
  const next=selected+Math.sign(delta)
  if(!delta||!buttons[next])return
  e.preventDefault()
  if(e.timeStamp-lastStep<260||LocalPlayer.busy())return
  lastStep=e.timeStamp
  chooseEpisode(next,true)
 }
 let start
 rail.ontouchstart=e=>{start=e.touches.length===1?e.touches[0]:null}
 rail.ontouchend=e=>{
  if(!start||expanded||LocalPlayer.busy())return
  const end=e.changedTouches[0],dx=start.clientX-end.clientX
  if(Math.abs(dx)>50&&Math.abs(dx)>Math.abs(start.clientY-end.clientY)*2)chooseEpisode(selected+Math.sign(dx),true)
  start=null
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
  if(playback.stream)btn.title=streamNotice()
  btn.onclick=()=>{
   if(LocalPlayer.busy())return
   const play=expanded||selected===n
   if(expanded)showGrid(false)
   if(play&&selected===n&&playback.external?.()){
    root.querySelector('[data-play]').click()
    return
   }
   chooseEpisode(n,true)
   if(play)playback.stream?.()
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
  if(expanded&&e.key==='Escape'){
   e.preventDefault()
   showGrid(false)
   return
  }
  if(expanded&&['ArrowUp','ArrowDown'].includes(e.key)){
   e.preventDefault()
   const columns=getComputedStyle(rail).gridTemplateColumns.split(' ').length
   chooseEpisode(selected+(e.key==='ArrowUp'?-columns:columns),true)
   return
  }
  const next={ArrowLeft:selected-1,ArrowRight:selected+1,Home:0,End:count-1}[e.key]
  if(next!==undefined){e.preventDefault();chooseEpisode(next,true)}
 }
 const initial=Math.max(0,numbers.indexOf(LocalPlayer.playing(c.aniId)??WatchHistory.latest(i)?.episode))
 chooseEpisode(initial,true)
 modal.scrollTop=0

}
