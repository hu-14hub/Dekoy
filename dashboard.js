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
   const total=sum(values),goal=Number(prefs.goal)||10,pct=Math.round(total/36/goal)
   $('#week-total').textContent=duration(total)
   $('#average').textContent='Daily average · '+Math.round(total/60/(period.selectedIndex?7:offset+1))+' min'
   $('#weekly-goal').innerHTML=`<b style="--pct:${Math.min(100,pct)}%">${pct}%</b><span>Weekly goal<br><small>${goal} h · Edit</small></span>`
   $('#week-bars').innerHTML=values.map((v,i)=>`<div title="${dayNames[i]} · ${duration(v)}"><span><i style="height:${v/Math.max(1,...values)*100}%"></i></span>${dayNames[i]}</div>`).join('')
  }
  period.onchange=week
  $('#weekly-goal').onclick=()=>{
   show('<article class="db-form db-popup">'+profileBanner('Weekly goal')+'<form><label>Hours per week<input type="number" min="1" max="168" required></label><button class="ts-button">Save goal</button></form></article>')
   const input=modal.querySelector('input')
   input.value=prefs.goal||10
   input.form.onsubmit=e=>{e.preventDefault();prefs.goal=input.valueAsNumber;persist(prefsKey,prefs);week();modal.close()}
  }
  week()
  const node=$('#heat')

  node.innerHTML='<div class=db-line><h2>Viewing activity</h2><select aria-label="Activity period"><option value=26>26 weeks</option><option value=13>13 weeks</option><option value=8>8 weeks</option></select></div><div class=squares></div><div class=db-foot><output></output><div class=db-scale></div></div>'
  const colors=['#23262b','#183954','#215f89','#328cc7','#67caff']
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
   function label(text,col,row,span=1){const l=document.createElement('span');l.style.gridColumn=col+' / span '+span;l.style.gridRow=row;l.textContent=text;area.append(l)}
   ;['Mon','Wed','Fri','Sun'].forEach((d,i)=>label(d,1,2+i*2))
   const active=range.filter(d=>d.m).length
   const reset=()=>out.innerHTML='<b>'+active+' active day'+(active===1?'':'s')+'</b>　·　'+duration(sum(range.map(d=>seconds(d.date))))+' watched'
   reset()
   let prev=-4
   range.forEach(({date,m},i)=>{
    const col=Math.floor(i/7),day=i%7
    if(!day&&(date.getDate()<=7||(!i&&date.getDate()<=24))&&col-prev>=2&&count-col>=2){label(date.toLocaleDateString('en-US',{month:'short'}),col+2,1,2);prev=col}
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
    b.style.gridColumn=col+2;b.style.gridRow=day+2;b.style.setProperty('--tint',colors[m===0?0:m<=30?1:m<=60?2:m<=90?3:4])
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
    const range=h.arc&&episodeRanges[c.aniId]
    const total=range?range.last-range.first+1:Number(c.episodes)||0
    list.push({i,c,done,total,updated:Number(h.updated)||0})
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
 async function calendar(today){
  const root=$('#db-calendar'),output=$('#db-releases')
  const ids=[...new Set([...saved,...recent].map(i=>catalog[i].aniId))]
  let rows=[],loading=ids.length>0,error=false
  function select(n){
   root.innerHTML=''
   const date=shift(today,n)
   for(let j=0;j<7;j++){
    const d=shift(today,j),b=document.createElement('button')
    b.innerHTML=dayNames[(d.getDay()+6)%7]+'<b>'+d.getDate()+'</b>'
    b.setAttribute('aria-pressed',j===n)
    b.onclick=()=>select(j)
    root.append(b)
   }
   const entries=rows.filter(r=>dateKey(new Date(r.airingAt*1000))===dateKey(date))
   output.innerHTML=entries.map(r=>{
    const i=MediaModel.key(r.mediaId),c=catalog[i]
    return `<button class="db-item" onclick="details(${i})"><img alt="" src="${esc(c.poster||c.cover||c.image||'')}"><span>${esc(c.name)}<small>Episode ${Number(r.episode)} · ${new Date(r.airingAt*1000).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}</small></span>${icon('right')}</button>`
   }).join('')||(loading?'Loading schedule…':error?'Schedule unavailable.':ids.length?'No releases scheduled for this day.':'Save a series to see upcoming releases.')
  }
  select(0)
  if(!loading)return
  try{rows=(await Anime.calendar(ids,today.getTime()/1000-1,shift(today,7).getTime()/1000)).filter(r=>ids.includes(r.mediaId))}
  catch{error=true}
  loading=false
  select([...root.children].findIndex(b=>b.getAttribute('aria-pressed')==='true'))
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
  show(`<article class="db-popup db-editor">${profileBanner('Edit profile')}<form>
   <div class="db-photo"><div class="avatar"></div>
    <small>Choose an image below or upload your own.<br>JPEG, PNG or WebP up to 10 MB.</small>
   </div>
   <div class="db-line"><b id="avatar-label">Avatar</b>${uploadControl('upload-photo','avatar')}</div>
   <div class="db-avatars" role="group" aria-labelledby="avatar-label">${avatars.map(id=>`<button type="button" class="avatar" aria-label="${esc(catalog[MediaModel.key(id)].name)}">${icon('check')}</button>`).join('')}</div>
   <div class="db-line"><b id="banner-label">Banner</b>${uploadControl('upload-banner','banner')}</div>
   <div class="db-banners" role="group" aria-labelledby="banner-label">${banners.map(id=>`<button type="button" aria-label="${esc(catalog[MediaModel.key(id)].name)}" style="background-image:url(art/${id}.jpg)">${icon('check')}</button>`).join('')}</div>
   <div class="db-line db-position"><small>Position</small><input aria-label="Banner position" type="range" min="0" max="100"><button type="button" class="db-action">Reset</button></div>
   ${decorations()}
   <label>Display name<span><input maxlength="24" required><small aria-hidden="true"></small></span></label>
   <div class="db-save"><button type="button">Cancel</button>
   <button class="ts-button" type="submit">Save changes</button></div></form></article>`)
  const form=modal.querySelector('form'),input=form.querySelector('label input')
  modal.scrollTop=0
  function finish(){
   if(!fromAccount)return modal.close()
   profileSettings()
   modal.querySelector('.settings-host').shadowRoot.querySelector('[data-page="10"]').click()
   modal.querySelector('.edit-identity').focus({preventScroll:true})
  }
  form.querySelector('.db-save button').onclick=finish
  input.value=prefs.name||(ProfileCache.scope?'Dekoy member':'Wano Guest')
  input.oninput=()=>form.querySelector('label small').textContent=input.value.length+' / '+input.maxLength
  input.oninput()
  let selected=prefs.avatar
  function choose(src){
   selected=src
   for(const el of form.querySelectorAll('.db-photo .avatar,.db-halo .avatar'))picture(el,src)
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
 function render(){
  flush()
  const prefs=readObject(prefsKey),items=records(),today=shift(new Date(),0)
  paths.clock='M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2'
  main.innerHTML=`<section id="dashboard">

   <div class="db-line db-user"><button class="avatar" aria-label="Change avatar"></button>
   <div><h1></h1><small>${saved.length} saved　·　${recent.length} recently opened</small></div>
   <button id="db-history">${icon('clock')} Watch history</button><button id="db-edit">Edit profile</button></div>
   <div id="db-stats"></div>
   <div class="db-pair">
    <div class="db-feature db-card">${feature(recent[0])}</div>
    <div class="db-card db-week"><div class="db-line"><h2>Watch time</h2><select aria-label="Watch time period" id="weekly-period"><option>This week</option><option>Last week</option></select></div>
    <div class="db-line"><div><strong id="week-total"></strong><small id="average"></small></div><button id="weekly-goal"></button></div><div id="week-bars"></div></div>
   </div>
   <div class="db-pair"><div class="db-card" id="heat"></div><div class="db-card" id="db-genres"></div></div>
   <div class="db-pair"><div id="db-series"></div><div><div class="db-line"><h2>Release calendar</h2></div>
   <div id="db-calendar"></div><div id="db-releases"></div></div></div>
  </section>`
  identity(prefs)
  const streak=activity(today,prefs)
  const series=items.filter(x=>x.c.type!=='Movie')
  const finished=series.filter(x=>x.total&&x.done>=x.total&&x.c.status!=='RELEASING')
  const films=items.filter(x=>x.c.type==='Movie'&&x.done)
  const stats=[
   ['series',sum(series.map(x=>x.done)),'Episodes watched',series.filter(x=>x.done)],
   ['check',finished.length,'Series finished',finished],
   ['film',films.length,'Movies watched',films],
   ['clock',streak+(streak===1?' day':' days'),'Current streak']
  ]
  stats.forEach(([glyph,value,title,list])=>{
   const button=document.createElement('button')
   button.innerHTML=`<i>${icon(glyph)}</i><span><strong>${value}</strong>${title}</span>${icon('right')}`
   button.onclick=()=>list?historyList(title,list):$('#heat select').focus()
   $('#db-stats').append(button)
  })
  genresPanel(items)
  seriesPanel(series.filter(x=>WatchHistory.latest(x.i)))
  $('#db-history').onclick=()=>historyList('Watch history',items)
  calendar(today)
 }
 function profilePreview(el){
  const prefs=readObject(prefsKey)
  setBanner(el,prefs.banner,prefs.bannerY??50)
  picture(el.querySelector('.avatar'),prefs.avatar)
  el.querySelector('b').textContent=prefs.name||(ProfileCache.scope?'Dekoy member':'Wano Guest')
 }
 return {render,sample,profilePreview,editAccount:()=>edit(readObject(prefsKey),true)}
})()
