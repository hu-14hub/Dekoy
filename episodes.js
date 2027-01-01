function titleFormat(c){
 return c.format==='TV'?'TV Series':c.format==='MOVIE'?'Movie':c.format||c.type
}

function seriesInfo(root,i){
 const c=catalog[i],format=titleFormat(c)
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

function aboutSynopsis(text){
 return text.replace(/\s*\(Source:\s*[^\n]*\)\s*$/i,'').replace(/\n\s*\n/g,'\n\n')
}

function showEpisodes(i,arc=false,resumeEpisode){
 const open=()=>openEpisodePage(i,arc,resumeEpisode)
 if(modal.open&&modal.querySelector('.episode-list'))return open()
 return swoosh(false,1,open)
}
async function openEpisodePage(i,arc,resumeEpisode){
 const item=catalog[i]
 const title=arc?names[0]:i===0?'One Piece':item.name
 const description=item.description||desc[i]||''
 show(`<article class="title-preview episode-list">
  <div class="back-art">${media(i,true)}</div>
  <div class="series-top">
   ${cardArt(i,false)}
   <div><div class="season"></div><h2 id="dialog-title" aria-label="${esc(title)}">${esc(title)}</h2>
   <div class="original"></div><div class="badges"></div><p class="synopsis">${esc(description)}</p></div>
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
   </div>
   <div role="tabpanel" id="similar" aria-labelledby="tab-similar" class="suggestions" hidden></div>
   <div role="tabpanel" id="episode-options" aria-labelledby="tab-episodes"></div>
   <div role="tabpanel" id="characters" aria-labelledby="tab-cast" class="cast" tabindex="0" hidden></div>
   <div role="tabpanel" id="about" aria-labelledby="tab-about" tabindex="0" hidden>
    <div class="title-story">
     <h3>${aboutIcon('story')}Synopsis</h3>
     <div class="full-story"></div>
     <div class="genres"></div>
     ${recent.includes(i)?`<button class="remove" onclick="finish(${i})">${aboutIcon('remove')}Remove from Continue Watching</button>`:''}
    </div>
    <div class="credits"></div>
    <div id="facts"></div>
   </div>
   <div class="detail-status" role="status"></div>
  </section>
 </article>`)
 const root=modal.querySelector('.episode-list')
 modal.scrollTop=0
 setupDetailTabs(root)
 seriesInfo(root,i)
 syncTrailer(i)
 renderAbout(root,item,description)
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
 const canClassify=!movie&&numbers[0]>0&&!episodes[0].streamOnly
 let hasLabels=false
 rail.innerHTML=episodes.map((ep,n)=>{
  const label=canClassify&&!ep.conflict&&EpisodeSource.classification(c.aniId,numbers[n])
  if(label)hasLabels=true
  const date=ep.date&&new Date(ep.date+'T12:00:00').toLocaleDateString('en-US',{dateStyle:'medium'})
  const name=ep.name&&ep.name!==number(n)?(movie?'':numbers[n]+'. ')+ep.name:number(n)
  return `<button class="episode" data-watch="${i}-${numbers[n]}" aria-pressed="false" tabindex="-1">
   <span class="thumb"><img loading="lazy" alt="">${ep.minutes?`<small>${Number(ep.minutes)}m</small>`:''}<b class="watch-state"></b></span>
   <span class="ep-text"><strong>${esc(name)}</strong><span class="episode-plot">${esc(ep.summary||'')}</span>
    <small><span>${esc(date||'')}${ep.rating?`<span class="episode-rating">${date?'　·　':''}★ ${esc(ep.rating)}</span>`:''}</span>
     ${label?`<span class="episode-kind" data-kind="${label}">${label}</span>`:''}</small></span></button>`
 }).join('')+`<footer>${episodes.some(e=>e.maze)||arc?'TVmaze · CC BY-SA 4.0 · ':''}AniList${!instant?' · AniZip':''}${hasLabels?' · Episode labels adapted from FillerLists and its sources (fillerlists.com/data, CC BY-SA 4.0)':''}</footer>`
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
 let selected,updateNav
 function choose(n,focus=false){
  if(!buttons[n])return
  if(selected!==n){
   if(selected!=null){
    buttons[selected].tabIndex=-1
    buttons[selected].ariaPressed='false'
   }
   selected=n
   updateNav?.()
   buttons[n].tabIndex=0
   buttons[n].ariaPressed='true'
   playback(numbers[n],number(n))
   if(!row){
    pending.textContent='Play'
    pending.ariaLabel='Play '+displayNumber(n)
   }
  }
  if(focus)buttons[n].focus()
 }
 buttons.forEach((btn,n)=>{
  if(WatchHistory.entry(i,numbers[n]))WatchHistory.paint(i,numbers[n])
  btn.onclick=()=>{
   if(LocalPlayer.busy())return
   choose(n)
   if(row)playback.play()
   else pending.click()
   controls.scrollIntoView({block:'nearest',behavior:prefs.motion||matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})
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
 if(!movie&&buttons.length>50){
  const available=new Set(numbers)
  updateNav=episodeNavigator(root,rail,title,numbers,buttons,()=>{
   const number=LocalPlayer.playing(c.aniId)??WatchHistory.latest(i)?.episode
   return available.has(number)?number:numbers[selected??0]
  })
 }
 rail.onkeydown=e=>{
  if(LocalPlayer.busy())return
  const cols=getComputedStyle(rail).gridTemplateColumns.split(' ').length
  const from=e.target.matches('.episode')?buttons.indexOf(e.target):selected
  const next={ArrowLeft:from-1,ArrowRight:from+1,ArrowUp:from-cols,ArrowDown:from+cols,Home:0,End:buttons.length-1}[e.key]
  if(next!==undefined){e.preventDefault();choose(next,true)}
 }
 const saved=WatchHistory.latest(i)
 choose(Math.max(0,numbers.indexOf(LocalPlayer.playing(c.aniId)??saved?.episode)))
 // Never auto-start a fallback episode when the saved one is unavailable.
 if(row&&resumeEpisode!=null&&saved?.episode===resumeEpisode&&saved.arc===arc&&
    numbers[selected]===resumeEpisode&&!LocalPlayer.busy())playback.play()
}

function episodeNavigator(root,rail,title,numbers,buttons,current){
 const bar=document.createElement('div')
 bar.className='episode-nav'
 bar.setAttribute('role','navigation')
 bar.setAttribute('aria-label','Episode navigation')
 bar.innerHTML=`<strong>${esc(title)}</strong><span>Episodes</span>
  <select aria-label="Episode range"></select>
  <button type="button">${bookmarkIcon()}<span></span></button>
  <form>${icon('search')}<input type="number" required placeholder="Episode #" aria-label="Episode number" aria-keyshortcuts="/">
   <button>Go</button></form>`
 rail.before(bar)
 const range=bar.querySelector('select'),back=bar.querySelector('button'),label=back.querySelector('span')
 const input=bar.querySelector('input')
 const size=50
 for(let n=0;n<numbers.length;n+=size){
  const end=Math.min(n+size,numbers.length)-1
  range.add(new Option(n===end?String(numbers[n]):numbers[n]+' – '+numbers[end],n))
 }
 function update(){
  if(rail.hidden)return
  const text='Current · Ep '+current()
  if(label.textContent!==text)label.textContent=text
  // Find the first visible row without measuring the whole episode list.
  const edge=bar.getBoundingClientRect().bottom
  let lo=0,hi=buttons.length-1
  while(lo<hi){
   const mid=(lo+hi)>>1
   if(buttons[mid].getBoundingClientRect().bottom<=edge)lo=mid+1
   else hi=mid
  }
  const index=root.scrollTop+root.clientHeight>=root.scrollHeight-1?range.length-1:Math.floor(lo/size)
  if(range.selectedIndex!==index)range.selectedIndex=index
 }
 function jump(index){
  const card=buttons[index]
  card.focus({preventScroll:true})
  card.scrollIntoView({block:'start',behavior:'instant'})
  update()
 }
 range.onchange=()=>jump(Number(range.value))
 back.onclick=()=>jump(numbers.indexOf(current()))
 input.oninput=()=>input.setCustomValidity('')
 bar.querySelector('form').onsubmit=e=>{
  e.preventDefault()
  const index=numbers.indexOf(input.valueAsNumber)
  if(index<0){
   input.setCustomValidity('This episode is not in the list.')
   input.reportValidity()
   return
  }
  input.value=''
  jump(index)
 }
 root.addEventListener('scroll',update)
 root.addEventListener('episode-progress',update)
 update()
 return update
}
