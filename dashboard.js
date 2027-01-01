const Dashboard=(()=>{
 const daysKey='dekoy:activity',prefsKey='dekoy:profile'
 function readObject(key){
  try{
   const value=JSON.parse(ProfileCache.store.getItem(key))
   if(value&&typeof value==='object'&&!Array.isArray(value))return value
  }catch{}
  return {}
 }
 const dateKey=d=>[d.getFullYear(),d.getMonth()+1,d.getDate()].join('-')
 function shift(d,n){
  return new Date(d.getFullYear(),d.getMonth(),d.getDate()+n)
 }
 // Count elapsed playback time only while the media clock advances. Ignore seeks and stalls.
 let pending=0,lastDay=''
 function flush(){
  if(!pending)return
  const days=readObject(daysKey)
  days[lastDay]=(Number(days[lastDay])||0)+pending
  pending=0
  persist(daysKey,days)
 }
 window.addEventListener('pagehide',flush)
 function sample(ep,state,now=Date.now()){
  const prev=ep.activitySample
  ep.activitySample=state.state==='playing'&&!ep.seeking?{now,pos:state.position}:null
  if(!ep.activitySample){flush();return}
  if(!prev)return
  const dt=(now-prev.now)/1000,delta=state.position-prev.pos
  if(dt<=0||dt>5||delta<=0||delta>dt*4+0.5)return
  const key=dateKey(new Date(now))
  if(key!==lastDay)flush()
  lastDay=key
  pending+=dt
  if(pending>=10)flush()
 }
 const dayNames=['Mon','Tue','Wed','Thu','Fri','Sat','Sun']
 const duration=s=>s>0&&s<60?'<1 min':Math.floor(s/3600)+'h '+Math.floor(s%3600/60)+'m'
 const sum=list=>list.reduce((a,b)=>a+b,0)
 function activity(today,prefs){
  const days=readObject(daysKey)
  const seconds=d=>Math.max(0,Number(days[dateKey(d)])||0)
  const offset=(today.getDay()+6)%7
  const monday=shift(today,-offset)
  const period=$('#weekly-period')
  function week(){
   const values=dayNames.map((_,i)=>seconds(shift(monday,i-7*period.selectedIndex)))
   const total=sum(values),goal=Number(prefs.goal)||10
   $('#week-total').textContent=duration(total)
   $('#average').textContent='Daily average · '+Math.round(total/60/(period.selectedIndex?7:offset+1))+' min'
   // The overview always tracks this week, even when Statistics shows last week.
   const watched=sum(dayNames.map((_,i)=>seconds(shift(monday,i))))
   const remaining=goal*3600-watched
   $('#db-goal-status').innerHTML=`<div class="db-line"><strong>${duration(watched)}</strong> of ${countLabel(goal,'hour')}<b>${Math.round(watched/36/goal)}%</b></div>
    <meter aria-label="Weekly watch time" max="${goal*3600}" value="${Math.min(watched,goal*3600)}"></meter>
    ${remaining>0?duration(remaining)+' left to reach your goal':'Weekly goal reached'}`
   $('#week-bars').innerHTML=values.map((v,i)=>`<div title="${dayNames[i]} · ${duration(v)}"><span><i style="height:${v/Math.max(1,...values)*100}%"></i></span>${dayNames[i]}</div>`).join('')
  }
  period.onchange=week
  $('#weekly-goal').onclick=()=>{
   show('<article class="db-form db-popup">'+profileBanner('Weekly goal')+'<form><label>Hours per week<input type="number" min="1" max="168" required></label><button class="ts-button">Save goal</button></form></article>')
   const input=modal.querySelector('input')
   input.value=prefs.goal||10
   input.form.onsubmit=e=>{e.preventDefault();prefs.goal=input.valueAsNumber;persist(prefsKey,{...readObject(prefsKey),goal:prefs.goal});week();modal.close()}
  }
  week()
  const node=$('#heat')

  node.innerHTML='<div class=db-line><h2>Viewing activity</h2><select aria-label="Activity period"><option value=26>Last 26 weeks</option><option value=13>Last 13 weeks</option><option value=8>Last 8 weeks</option></select></div><div class=squares></div><div class=db-foot><output></output><div class=db-scale></div></div>'
  const colors=['#212125','var(--heat-low)','var(--heat-mid)','var(--heat-high)','var(--heat-max)']
  $('.db-scale').innerHTML='Less'+colors.map(c=>'<i style="--tint:'+c+'"></i>').join('')+'More'
  const select=$('#heat select'),area=$('.squares'),out=$('.db-foot output')
  select.value=innerWidth<1100?'13':'26'
  const dates=Array.from({length:182},(_,i)=>{
   const date=shift(monday,i-175)
   return {date,m:Math.ceil(seconds(date)/60)}
  })
  function draw(){
   const count=+select.value,range=dates.slice(-7*count)
   area.innerHTML='';area.style.setProperty('--weeks',count)
   const active=range.filter(d=>d.m).length
   const reset=()=>out.innerHTML='<b>'+active+' active day'+(active===1?'':'s')+'</b>　·　'+duration(sum(range.map(d=>seconds(d.date))))+' watched'
   reset()
   range.forEach(({date,m},i)=>{
    const col=Math.floor(i/7),day=i%7
    const b=document.createElement('button'),name=date.toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric'})
    b.disabled=date>today
    b.tabIndex=dateKey(date)===dateKey(today)?0:-1
    b.onkeydown=e=>{
     const step={ArrowRight:7,ArrowLeft:-7,ArrowUp:-1,ArrowDown:1}[e.key]
     if(!step)return
     e.preventDefault()
     const next=area.querySelectorAll('button')[i+step]
     if(next&&!next.disabled)next.focus()
    }
    b.style.gridColumn=col+1;b.style.gridRow=day+1;b.style.setProperty('--tint',colors[m===0?0:m<=30?1:m<=60?2:m<=90?3:4])
    b.setAttribute('aria-label',name+' · '+m+' minutes')
    b.onmouseenter=b.onfocus=b.onclick=()=>out.innerHTML='<b>'+name+'</b>　·　'+(m?m+' minutes watched':'No activity')
    b.addEventListener('focus',()=>{
     area.querySelector('button[tabindex="0"]').tabIndex=-1
     b.tabIndex=0
    })
    b.onblur=reset;area.append(b)
   })
   area.onmouseleave=reset
  }
  select.onchange=draw;draw()

  let streak=0
  const end=seconds(today)?today:shift(today,-1)
  while(seconds(shift(end,-streak)))streak++
  return streak
 }
 function records(){
  const list=[]
  try{
   for(const key of Object.keys(ProfileCache.store)){
    if(!/^dekoy:progress:\d+$/.test(key))continue
    const i=MediaModel.key(+key.split(':')[2])
    if(!Anime.restore(i))continue
    const h=readObject(key)
    const entries=Object.values(h.episodes||{})
    if(!entries.some(e=>e?.done||e?.position>0))continue
    const c=catalog[i],done=entries.filter(e=>e?.done).length
    const {total,complete}=WatchHistory.completion(i,h)
    list.push({i,c,done,total,complete,updated:Number(h.updated)||0})
   }
  }catch{}
  return list.sort((a,b)=>b.updated-a.updated)
 }
 function profileBanner(title,summary=''){
  return `<div class="db-banner"><h2 id="dialog-title">${esc(title)}</h2>${summary?'<span>'+summary+'</span>':''}</div>`
 }
 function countLabel(n,unit){
  return n+' '+unit+(n===1?'':'s')
 }
 function historyList(title,items){
  const summary={
   'Episodes watched':countLabel(sum(items.map(x=>x.done)),'episode')+' · '+items.length+' series',
   'Series finished':items.length+' series',
   'Movies watched':countLabel(items.length,'movie'),
   'Watch history':countLabel(items.length,'title')
  }[title]
  const rows=items.map(({i,c,done,total})=>{
   const status=!done?'In progress':c.type==='Movie'?'Movie · Finished':
    countLabel(done,'episode')+' watched'+(total&&done>=total&&c.status!=='RELEASING'?' · Finished':'')
   return `<button class="db-item" onclick="details(${i})">
    <span class="db-poster">${cardArt(i,false)}</span>
    <span>${esc(c.name)}<small>${status}</small></span>${icon('right')}</button>`
  }).join('')
  const [empty,hint]={
   'Episodes watched':['No episodes watched yet','Episodes you finish will appear here.'],
   'Series finished':['No finished series yet','Finish the last episode of a series and it’ll appear here.'],
   'Movies watched':['No movies watched yet','Movies you finish will appear here.'],
   'Watch history':['No viewing history yet','Start watching a movie or series to see it here.']
  }[title]
  show(`<article class="db-popup">${profileBanner(title,summary)}
   ${rows?`<div class="db-list">${rows}</div>`:`<div class="db-empty">
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4h18v13H3zM8 21h8M8 10l3 3 5-5"/></svg>
    <h3>${empty}</h3><p>${hint}</p>
    <button class="ts-button" onclick="modal.close();go(4)">Browse anime</button></div>`}</article>`)
 }
 function feature(i){
  if(i==null)return '<h2>Continue watching</h2><p>Start an episode to see your progress here.</p><button class="db-play" onclick="go(4)">Browse anime</button>'
  const c=catalog[i],p=WatchHistory.latest(i),remaining=p?.position&&p.duration?Math.ceil((p.duration-p.position)/60):0
  const action=remaining?`resumeSavedEpisode(${i})`:p?`showEpisodes(${i},${p.arc})`:`continueTitle(${i})`
  return `<img alt="" src="${esc(c.banner||c.image||c.poster||c.cover||'')}"><b>◷　Continue watching</b>
   <strong>${esc(c.name)}</strong><span>${c.type==='Movie'?'Movie':p?'Episode '+p.episode:'Series'}${remaining?'　·　'+remaining+' min left':''}</span>
   ${remaining?`<progress value="${WatchHistory.bar(p)}" max="100"></progress>`:''}
   <button class="db-play" onclick="${action}">${icon('play')}${remaining?'Resume':p?'Next up':'Watch'}</button>`
 }
 function genresPanel(items){
  const counts=new Map()
  for(const {c} of items.slice(0,30)){
   const genre=c.genres?.[0]
   if(genre)counts.set(genre,(counts.get(genre)||0)+1)
  }
  const sorted=[...counts].sort((a,b)=>b[1]-a[1])
  const total=sum([...counts.values()])
  if(sorted.length>4)sorted.splice(3,sorted.length-3,['Other',sum(sorted.slice(3).map(x=>x[1]))])
  let angle=0
  const stops=[]
  const legend=sorted.map(([name,n],i)=>{
   const color=['#63c6ff','#82dccb','#ffba91','#ac98ff'][i],pct=n/total*100
   stops.push(`${color} ${angle}% ${angle+pct}%`)
   angle+=pct
   return `<div><i style="background:${color}"></i>${esc(name)}<b>${Math.round(pct)}%</b></div>`
  }).join('')
  $('#db-genres').innerHTML=`<h2>Favorite genres</h2><div class="db-line"><div class="db-ring" style="background:${total?'conic-gradient('+stops.join(',')+')':'#292e40'}"><div><strong>${total}</strong>titles</div></div><div class="db-legend">${legend||'No activity yet'}</div></div><small>Primary genres of up to 30 watched titles</small>`
 }
 function seriesPanel(items){
  const root=$('#db-series')
  if(!items.length){root.innerHTML='<h2>Series progress</h2><p>Your series progress will appear here when you watch an episode.</p>';return}
  function draw(n){
   const {i,c,done,total}=items[n]
   root.innerHTML=`<div class="db-line"><h2>Series progress</h2><span>${n+1} / ${items.length}</span><button aria-label="Previous series">${icon('left')}</button><button aria-label="Next series">${icon('right')}</button></div>
    <div class="db-card"><div class="db-feature">${feature(i)}</div><div class="db-progress">
    <div class="db-line">${done}${total?' of '+total:''} episodes finished <span>${total?Math.min(100,Math.round(done/total*100))+'% complete':''}</span></div>
    ${total?`<progress value="${Math.min(done,total)}" max="${total}"></progress>`:''}
    <div class="db-chips">${items.map((x,j)=>`<button aria-pressed="${j===n}">${esc(x.c.name)}</button>`).join('')}</div></div></div>`
   const [left,right]=root.querySelectorAll('.db-line button')
   left.disabled=right.disabled=items.length===1
   left.onclick=()=>draw((n+items.length-1)%items.length)
   right.onclick=()=>draw((n+1)%items.length)
   root.querySelectorAll('.db-chips button').forEach((b,j)=>b.onclick=()=>draw(j))
  }
  draw(0)
 }
 function calendar(today){
  const root=$('#db-calendar'),output=$('#db-releases'),month=$('#db-month')
  const ids=[...new Set([...saved,...recent].map(i=>catalog[i].aniId))]
  let request=0
  for(let i=0;i<3;i++){
   const date=new Date(today.getFullYear(),today.getMonth()+i,1)
   month.add(new Option(date.toLocaleDateString('en-US',{month:'long'}),i))
  }
  async function load(){
   const ticket=++request
   const offset=month.selectedIndex
   const start=offset?new Date(today.getFullYear(),today.getMonth()+offset,1):today
   let rows=[],loading=ids.length>0,error=false,selected=0
   function select(n){
    selected=n
    const date=shift(start,n)
    Array.from(root.children).forEach((b,j)=>b.setAttribute('aria-pressed',j===n))
    const entries=rows.filter(r=>dateKey(new Date(r.airingAt*1000))===dateKey(date))
    const day=!offset&&!n?'Today':date.toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric'})
    output.innerHTML=`<div class="db-day"><b>${day}</b> ${entries.length?countLabel(entries.length,'episode'):''}</div>`+
     (entries.map(r=>{
      const i=MediaModel.key(r.mediaId),c=catalog[i]
      return `<button class="db-item" onclick="details(${i})"><span class="db-still">${cardArt(i,true,true)}</span><span>${esc(c.name)}<small>Episode ${Number(r.episode)}</small></span><time>${new Date(r.airingAt*1000).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})}</time></button>`
     }).join('')||(loading?'Loading schedule…':error?'Schedule unavailable.':ids.length?'No releases scheduled for this day.':'Save a series to see upcoming releases.'))
   }
   root.replaceChildren()
   for(let j=0;j<7;j++){
    const d=shift(start,j),b=document.createElement('button')
    b.innerHTML=dayNames[(d.getDay()+6)%7]+'<b>'+d.getDate()+'</b>'
    b.onclick=()=>select(j)
    root.append(b)
   }
   select(0)
   if(!loading)return
   try{rows=(await Anime.calendar(ids,start.getTime()/1000-1,shift(start,7).getTime()/1000)).filter(r=>ids.includes(r.mediaId)).sort((a,b)=>a.airingAt-b.airingAt)}
   catch{error=true}
   loading=false
   if(ticket===request)select(selected)
  }
  month.onchange=load
  load()
 }
 const avatars=[21,154587,113415,151807,199,101922]
 const customImage=src=>typeof src==='string'&&/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(src)
 function picture(el,src){
  el.style.backgroundImage='url("'+(customImage(src)?src:'art/'+(avatars.includes(src)?src:21)+'.jpg')+'")'
  el.dataset.avatar=avatars.includes(src)?src:''
  el.style.backgroundPosition=src===21||!src?'31% center':avatars.includes(src)?'':'center'
 }
 const banners=[154587,21519,113415,151807,199,16498]
 function bannerUrl(src){
  return customImage(src)?src:'art/'+(banners.includes(src)?src:banners[0])+'.jpg'
 }
 function setBanner(el,src,y){
  el.style.setProperty('--profile-image','url("'+bannerUrl(src)+'")')
  el.style.setProperty('--profile-y',y+'%')
 }
 function uploadControl(id,label){
  return '<div class="db-image-actions"><button type="button" class="db-action db-adjust" hidden>Adjust</button><button type="button" class="db-action" id="'+id+'"><svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="1.9"><path d="M12 15V3m-5 5 5-5 5 5M4 14v5q0 2 2 2h12q2 0 2-2v-5"/></svg>Upload '+label+'</button><input hidden type="file" accept="image/png,image/jpeg,image/webp"></div>'
 }
 // Keep the uncropped pixels only in the open editor. Save a bounded JPEG.
 async function readPhoto(file,banner){
  if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>10000000)throw Error()
  const img=await createImageBitmap(file)
  try{
   const canvas=document.createElement('canvas')
   const scale=Math.min(1,(banner?1920:1200)/img.width,1200/img.height)
   canvas.width=Math.max(1,Math.round(img.width*scale))
   canvas.height=Math.max(1,Math.round(img.height*scale))
   canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height)
   return canvas
  }finally{img.close()}
 }
 function frame(source,banner){
  const canvas=document.createElement('canvas')
  canvas.width=banner?1440:384
  canvas.height=banner?540:384
  const ctx=canvas.getContext('2d')
  const scale=Math.max(canvas.width/source.width,canvas.height/source.height)
  let x=0,y=0,zoom=1
  function draw(dx=0,dy=0,factor=zoom){
   const w=source.width*scale*factor,h=source.height*scale*factor
   const clamp=(v,limit)=>Math.max(-limit,Math.min(limit,v))
   x=clamp(x*factor/zoom+dx,(w-canvas.width)/2)
   y=clamp(y*factor/zoom+dy,(h-canvas.height)/2)
   zoom=factor
   ctx.clearRect(0,0,canvas.width,canvas.height)
   ctx.drawImage(source,(canvas.width-w)/2+x,(canvas.height-h)/2+y,w,h)
  }
  draw()
  return {canvas,draw}
 }
 async function adjust(button,source,banner,apply){
  if(typeof source==='string'){
   if(!customImage(source))return
   const image=new Image()
   image.src=source
   await image.decode()
   source=image
  }
  if(!button.isConnected||!modal.open||button.hidden)return
  if(modal.querySelector('.db-crop'))return
  const {canvas,draw}=frame(source,banner)
  const crop=document.createElement('dialog')
  crop.className='db-crop'
  crop.setAttribute('aria-labelledby','crop-title')
  crop.innerHTML=`<h2 id="crop-title">Adjust ${banner?'banner':'avatar'}</h2>
   <small>Drag the image or use the arrow keys to move it.</small>
   <div class="db-frame"></div>
   <label>Zoom<input type="range" min="100" max="400" step="5" value="100"><output>100%</output></label>
   <div class="db-crop-actions"><button type="button">Cancel</button><button type="button" class="ts-button">Apply crop</button></div>`
  const zoom=crop.querySelector('input')
  canvas.tabIndex=0
  canvas.setAttribute('aria-label','Move image with arrow keys')
  crop.querySelector('.db-frame').append(canvas)
  if(!banner)canvas.className='circle'
  let point
  canvas.onpointerdown=e=>{
   canvas.setPointerCapture(e.pointerId)
   point={x:e.clientX,y:e.clientY,id:e.pointerId}
  }
  canvas.onlostpointercapture=()=>{point=null}
  canvas.onpointermove=e=>{
   if(point?.id!==e.pointerId)return
   const ratio=canvas.width/canvas.getBoundingClientRect().width
   draw((e.clientX-point.x)*ratio,(e.clientY-point.y)*ratio)
   point.x=e.clientX;point.y=e.clientY
  }
  canvas.onkeydown=e=>{
   const delta={ArrowUp:[0,-1],ArrowRight:[1,0],ArrowDown:[0,1],ArrowLeft:[-1,0]}[e.key]
   if(!Array.isArray(delta))return
   e.preventDefault()
   draw(delta[0]*canvas.width/60,delta[1]*canvas.width/60)
  }
  zoom.oninput=()=>{
   draw(0,0,zoom.valueAsNumber/100)
   crop.querySelector('output').value=zoom.value+'%'
  }
  const [cancel,ok]=crop.querySelectorAll('button')
  cancel.onclick=()=>crop.close()
  ok.onclick=()=>{apply(canvas.toDataURL('image/jpeg',.9));crop.close()}
  crop.onclose=()=>{crop.remove();button.focus()}
  modal.querySelector('.db-editor').append(crop)
  crop.showModal()
  canvas.focus()
 }
 function decorations(){
  // Previews only. No selection state or saved effect.
  return `<section class="db-effects" aria-labelledby="effects-title">
   <div class="db-line"><b id="effects-title">Avatar effects</b><small>Preview only</small></div>
   <div class="db-halos">${[['orbit','Orbit'],['flare','Solar Flare'],['veil','Aurora']].map(([id,title])=>`
    <button type="button" disabled aria-label="${title}, locked" class="db-halo ${id}">
     <span class="avatar" aria-hidden="true"><i></i></span>
     <span>${title}</span><small>${ProfileSettings.icon('lock')} Locked</small>
    </button>`).join('')}</div></section>`
 }
 function edit(prefs,fromAccount=false){
  show(`<article class="db-popup db-editor">
   <div class="db-banner"><h2 id="dialog-title">Edit profile</h2>
    <div class="db-photo"><div class="avatar"></div>
     <div><strong></strong><span>${countLabel(saved.length,'saved title')}</span></div>
    </div>
   </div>
   <form><div>
   <label>Display name<span><input maxlength="24" required><small aria-hidden="true"></small></span></label>
   <div class="db-line"><b id="avatar-label">Avatar</b>${uploadControl('upload-photo','avatar')}</div>
   <div class="db-avatars" role="group" aria-labelledby="avatar-label">${avatars.map(id=>`<button type="button" class="avatar" aria-label="${esc(catalog[MediaModel.key(id)].name)}">${icon('check')}</button>`).join('')}</div>
   </div><div>
   <div class="db-line"><b id="banner-label">Banner</b>${uploadControl('upload-banner','banner')}</div>
   <div class="db-banners" role="group" aria-labelledby="banner-label">${banners.map(id=>`<button type="button" aria-label="${esc(catalog[MediaModel.key(id)].name)}" style="background-image:url(art/${id}.jpg)">${icon('check')}</button>`).join('')}</div>
   <div class="db-line db-position"><small>Position</small><input aria-label="Banner position" type="range" min="0" max="100"><button type="button" class="db-action">Reset</button></div>
   </div>
   ${decorations()}
   <div class="db-save"><small>JPEG, PNG or WebP up to 10 MB</small><button type="button">Cancel</button>
   <button class="ts-button" type="submit">Save changes</button></div></form></article>`)
  const form=modal.querySelector('form'),input=form.querySelector('label input')
  modal.scrollTop=0
  function finish(){
   if(!fromAccount)return modal.close()
   // Mount Account inside the transition, after the editor is replaced.
   return sectionChange('settings',()=>openSettings(10))
  }
  form.querySelector('.db-save button').onclick=finish
  input.value=prefs.name||(ProfileCache.scope?'Dekoy member':'Wano Guest')
  input.oninput=()=>{
   form.querySelector('label small').textContent=input.value.length+' / '+input.maxLength
   modal.querySelector('.db-photo strong').textContent=input.value.trim()||'Display name'
  }
  input.oninput()
  let selected=prefs.avatar
  function choose(src){
   selected=src
   for(const el of modal.querySelectorAll('.db-photo .avatar,.db-halo .avatar'))picture(el,src)
   form.querySelector('#upload-photo').previousElementSibling.hidden=!customImage(src)
   form.querySelectorAll('button.avatar').forEach((b,i)=>b.setAttribute('aria-pressed',avatars[i]===(src||21)))
  }
  form.querySelectorAll('button.avatar').forEach((b,i)=>picture(b,avatars[i]))
  choose(selected)
  const preview=modal.querySelector('.db-banner'),position=form.querySelector('[type=range]')
  const choices=form.querySelectorAll('.db-banners button'),save=form.querySelector('[type=submit]')
  let banner=prefs.banner||banners[0]
  function chooseBanner(src,y=50){
   banner=src
   form.querySelector("#upload-banner").previousElementSibling.hidden=!customImage(src)
   position.value=y
   setBanner(preview,src,position.value)
   choices.forEach((b,i)=>b.setAttribute('aria-pressed',banners[i]===src))
  }
  chooseBanner(banner,prefs.bannerY)
  position.oninput=()=>preview.style.setProperty('--profile-y',position.value+'%')
  form.querySelector('.db-position button').onclick=()=>chooseBanner(banner)
  function bindUpload(id,buttons,options,select,initial){
   const action=$(id),file=action.nextElementSibling
   const crop=action.previousElementSibling,isBanner=id==='#upload-banner'
   crop.setAttribute('aria-label',isBanner?'Adjust banner':'Adjust avatar')
   let version=0,source=initial
   buttons.forEach((button,i)=>button.onclick=()=>{version++;source=null;select(options[i])})
   crop.onclick=()=>adjust(crop,source,isBanner,src=>select(src,isBanner?position.valueAsNumber:undefined)).catch(()=>notify('Could not open this image. Try another file.'))
   action.onclick=()=>file.click()
   file.onchange=async()=>{
    const f=file.files[0]
    if(!f)return
    file.value=''
    const current=++version
    action.disabled=crop.disabled=save.disabled=true
    try{
     const data=await readPhoto(f,isBanner)
     if(version!==current||!form.isConnected)return
     source=data
     select(isBanner?data.toDataURL('image/jpeg',.84):frame(data,false).canvas.toDataURL('image/jpeg',.9))
    }catch{if(form.isConnected&&modal.open)notify('Choose a JPEG, PNG or WebP under 10 MB.')}
    finally{
     action.disabled=crop.disabled=false
     save.disabled=!!form.querySelector('.db-action:disabled')
    }
   }
  }
  bindUpload('#upload-photo',form.querySelectorAll('button.avatar'),avatars,choose,selected)
  bindUpload('#upload-banner',choices,banners,chooseBanner,banner)
  form.onsubmit=e=>{
   e.preventDefault()
   if(!input.value.trim())return notify('Enter a display name.')
   if(save.disabled)return
   const next={...readObject(prefsKey),name:input.value.trim(),avatar:selected,banner,bannerY:position.valueAsNumber}
   try{ProfileCache.store.setItem(prefsKey,JSON.stringify(next))}
   catch{return notify('Not enough space to save. Try smaller images.')}
   ProfileMirror.schedule()
   if($('#dashboard'))identity(next)
   finish()
  }
 }
 function identity(prefs){
  for(const el of [$('#dashboard'),modal])setBanner(el,prefs.banner,prefs.bannerY??50)
  $('#dashboard h1').textContent=prefs.name||(ProfileCache.scope?'Dekoy member':'Wano Guest')
  picture($('#dashboard .avatar'),prefs.avatar)
  $('#dashboard .avatar').onclick=$('#db-edit').onclick=()=>edit(prefs)
 }
 function posters(list){
  if(!list.length)return '<div class="db-blank">No titles here yet.<button class="db-play" onclick="go(4)">Browse anime</button></div>'
  return '<div class="db-shelf">'+list.map(i=>{
   const c=catalog[i],p=WatchHistory.latest(i)
   const label=c.type==='Movie'?'Movie':p?'Episode '+p.episode:c.type||'Series'
   return `<button class="db-title" onclick="details(${i})">
    <span class="db-cover">${cardArt(i,false)}
     ${p?.duration?`<progress aria-label="Playback progress" value="${WatchHistory.bar(p)}" max="100"></progress>`:''}
    </span><strong>${esc(c.name)}</strong><small>${esc(label)}</small></button>`
  }).join('')+'</div>'
 }
 function refreshWatching(expanded=$('#db-all')?.getAttribute('aria-expanded')==='true'){
  const shelf=$('#db-watching'),all=$('#db-all')
  if(!shelf)return
  const limit=5
  all.hidden=recent.length<=limit
  expanded=expanded&&!all.hidden
  all.setAttribute('aria-expanded',expanded)
  all.innerHTML=expanded?'Show less':'View all '+icon('right')
  all.onclick=()=>refreshWatching(!expanded)
  const list=expanded?recent:recent.slice(0,limit)
  shelf.innerHTML=list.length?list.map(continueCard).join(''):posters([])
  ContinueRow.mount(shelf)
 }
 function render(){
  flush()
  const previous=$('#dashboard')?.dataset.tab||'overview'
  const expanded=$('#db-all')?.getAttribute('aria-expanded')==='true'
  const prefs=readObject(prefsKey),items=records(),today=shift(new Date(),0)
  const editIcon='<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M14 5l5 5M4 20l5-1L21 7a2 2 0 00-5-5L4 15z"/></svg>'
  main.innerHTML=`<section id="dashboard">
   <div class="db-line db-user"><button class="avatar" aria-label="Change avatar"></button>
    <div class="db-name"><h1></h1><small>${countLabel(saved.length,'saved title')}</small></div>
    <div id="db-stats"></div><button id="db-edit">${editIcon} Edit profile</button>
   </div>
   <div class="db-tabs">${Object.entries({overview:'Overview',history:'Watch history',library:'My list',statistics:'Statistics'}).map(([k,t])=>`<button id="db-${k}" data-tab="${k}">${t}</button>`).join('')}</div>
   <div data-panel="overview" class="db-pair">
    <div><div class="db-line"><h2>Continue watching</h2><button class="db-link" id="db-all" aria-controls="db-watching"></button></div>
     <div id="db-watching" class="grid"></div></div>
    <div><div class="db-line"><h2>Release calendar</h2><select id="db-month" aria-label="Release month"></select></div>
     <div id="db-calendar"></div><div id="db-releases" aria-live="polite"></div></div>
   </div>
   <div data-panel="history library" id="db-titles"></div>
   <div data-panel="overview statistics" class="db-pair db-activity"><div id="heat"></div>
    <div><div class="db-line"><h2>Weekly goal</h2><button id="weekly-goal" class="db-link">${editIcon} Edit goal</button></div>
    <div id="db-goal-status"></div></div></div>
   <div data-panel="statistics" class="db-pair">
    <div class="db-card db-week"><div class="db-line"><h2>Watch time</h2><select aria-label="Watch time period" id="weekly-period"><option>This week</option><option>Last week</option></select></div>
    <div><strong id="week-total"></strong><small id="average"></small></div><div id="week-bars"></div></div>
    <div class="db-card" id="db-genres"></div></div>
   <div data-panel="statistics" id="db-series"></div>
  </section>`
  identity(prefs)
  const streak=activity(today,prefs)
  const series=items.filter(x=>x.c.type!=='Movie')
  const finished=series.filter(x=>x.complete)
  const films=items.filter(x=>x.c.type==='Movie'&&x.done)
  const stats=[
   [sum(series.map(x=>x.done)),'Episodes watched',series.filter(x=>x.done)],
   [finished.length,'Series finished',finished],
   [films.length,'Movies watched',films],
   [streak+(streak===1?' day':' days'),'Current streak']
  ]
  stats.forEach(([value,title,list])=>{
   const button=document.createElement('button')
   button.innerHTML=`<span><strong>${value.toLocaleString('en-US')}</strong>${title}</span>`
   button.onclick=()=>{
    if(list)return historyList(title,list)
    tab('statistics')
    $('#heat select').focus()
   }
   $('#db-stats').append(button)
  })
  genresPanel(items)
  seriesPanel(series.filter(x=>WatchHistory.latest(x.i)))
  const root=$('#dashboard')
  function tab(key){
   root.dataset.tab=key
   for(const panel of root.querySelectorAll('[data-panel]'))panel.hidden=!panel.dataset.panel.split(' ').includes(key)
   for(const button of root.querySelectorAll('.db-tabs button'))button.setAttribute('aria-pressed',button.dataset.tab===key)
   if(key==='history'||key==='library'){
    const history=key==='history'
    const list=history?items.map(x=>x.i):Preferences.library(saved)
    $('#db-titles').innerHTML='<h2>'+(history?'Watch history':'My list')+'</h2>'+posters(list)
   }
  }
  for(const button of root.querySelectorAll('.db-tabs button'))button.onclick=()=>tab(button.dataset.tab)
  tab(previous)
  refreshWatching(expanded)
  calendar(today)
 }
 function profilePreview(el){
  const prefs=readObject(prefsKey)
  setBanner(el,prefs.banner,prefs.bannerY??50)
  picture(el.querySelector('.avatar'),prefs.avatar)
  el.querySelector('b').textContent=prefs.name||(ProfileCache.scope?'Dekoy member':'Wano Guest')
 }
 return {render,refreshWatching,sample,profilePreview,editAccount:()=>edit(readObject(prefsKey),true)}
})()
