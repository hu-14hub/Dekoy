const Dashboard=(()=>{
 const daysKey='dekoy:activity',prefsKey='dekoy:profile'
 function readObject(key){
  try{
   const value=JSON.parse(localStorage.getItem(key))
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
   show('<article class="db-form"><h2 id="dialog-title">Weekly goal</h2><form><label>Hours per week<input type="number" min="1" max="168" required></label><button class="ts-button">Save goal</button></form></article>')
   const input=modal.querySelector('input')
   input.value=prefs.goal||10
   input.form.onsubmit=e=>{e.preventDefault();prefs.goal=input.valueAsNumber;persist(prefsKey,prefs);week();modal.close()}
  }
  week()
  const node=$('#heat')

  node.innerHTML='<div class=db-line><h2>Viewing activity</h2><select aria-label="Activity period"><option value=26>26 weeks</option><option value=13>13 weeks</option><option value=8>8 weeks</option></select></div><div class=squares></div><div class=db-foot><output></output><div class=db-scale></div></div>'
  const colors=['#2a2e40','#44437a','#6564b1','#9793ed','#c6c1ff']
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
   for(const key of Object.keys(localStorage)){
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
 function historyList(title,items){
  show(`<article class="db-form"><h2 id="dialog-title">${title}</h2>${items.map(({i,c,done})=>`<button class="db-item" onclick="details(${i})">${esc(c.name)} <small>${done?done+' finished':'In progress'}</small></button>`).join('')||'No viewing history yet.'}</article>`)
 }
 function feature(i){
  if(i==null)return '<h2>Continue watching</h2><p>Start an episode to see your progress here.</p><button class="db-play" onclick="go(4)">Browse anime</button>'
  const c=catalog[i],p=WatchHistory.latest(i),remaining=p?.position&&p.duration?Math.ceil((p.duration-p.position)/60):0
  const action=p?`showEpisodes(${i},${p.arc})`:c.url?`watch(${i})`:`showEpisodes(${i})`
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
   const color=['#afa6ff','#82dccb','#ffba91','#86b7ff'][i],pct=n/total*100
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
 function picture(el,src){
  el.style.backgroundImage='url("'+(/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(src)?src:'art/'+(avatars.includes(src)?src:21)+'.jpg')+'")'
  el.style.backgroundPosition=src===21||!src?'31% center':'center'
 }
 function edit(prefs){
  show(`<article class="db-form"><h2 id="dialog-title">Edit profile</h2><form>
   <div class="avatar"></div><button type="button" id="upload-photo">Upload photo</button><input hidden type="file" accept="image/png,image/jpeg,image/webp">
   <label>Display name<input maxlength="24" required></label>
   <div class="db-line">${avatars.map(id=>`<button type="button" class="avatar" aria-label="${esc(catalog[MediaModel.key(id)].name)}"></button>`).join('')}</div>
   <button class="ts-button" type="submit">Save changes</button></form></article>`)
  const form=modal.querySelector('form'),input=form.querySelector('label input'),file=form.querySelector('[type=file]')
  input.value=prefs.name||'Wano Guest'
  let selected=prefs.avatar
  function choose(src){
   selected=src
   picture(form.querySelector('.avatar'),src)
   form.querySelectorAll('button.avatar').forEach((b,i)=>b.setAttribute('aria-pressed',avatars[i]===(src||21)))
  }
  form.querySelectorAll('button.avatar').forEach((b,i)=>{
   picture(b,avatars[i])
   b.onclick=()=>choose(avatars[i])
  })
  choose(selected)
  $('#upload-photo').onclick=()=>file.click()
  file.onchange=async()=>{
   const f=file.files[0]
   if(!f)return
   try{
    if(!['image/png','image/jpeg','image/webp'].includes(f.type)||f.size>10000000)throw Error()
    const img=await createImageBitmap(f)
    const canvas=document.createElement('canvas'),s=Math.min(img.width,img.height)
    canvas.width=canvas.height=256
    canvas.getContext('2d').drawImage(img,(img.width-s)/2,(img.height-s)/2,s,s,0,0,256,256)
    img.close()
    choose(canvas.toDataURL('image/jpeg',.9))
   }catch{notify('Choose a JPEG, PNG or WebP under 10 MB.')}
  }
  form.onsubmit=e=>{
   e.preventDefault()
   if(!input.value.trim())return notify('Enter a display name.')
   prefs.name=input.value.trim()
   prefs.avatar=selected
   persist(prefsKey,prefs)
   identity(prefs)
   modal.close()
  }
 }
 function identity(prefs){
  $('#dashboard h1').textContent=prefs.name||'Wano Guest'
  picture($('#dashboard .avatar'),prefs.avatar)
  $('#dashboard .avatar').onclick=$('#db-edit').onclick=()=>edit(prefs)
 }
 function render(){
  flush()
  const prefs=readObject(prefsKey),items=records(),today=shift(new Date(),0)
  main.innerHTML=`<section id="dashboard">
   <button id="db-settings" onclick="profileSettings()"><span>⚙</span> Settings</button>
   <div class="db-line db-user"><button class="avatar" aria-label="Change avatar"></button>
   <div><h1></h1><small>${saved.length} saved　·　${recent.length} recently opened</small></div><button id="db-edit">✎　Edit profile</button></div>
   <div class="db-pair">
    <div class="db-feature db-card">${feature(recent[0])}</div>
    <div class="db-card db-week"><div class="db-line"><h2>Watch time</h2><select aria-label="Watch time period" id="weekly-period"><option>This week</option><option>Last week</option></select></div>
    <div class="db-line"><div><strong id="week-total"></strong><small id="average"></small></div><button id="weekly-goal"></button></div><div id="week-bars"></div></div>
   </div>
   <div class="db-card" id="db-stats"></div>
   <div class="db-pair"><div class="db-card" id="heat"></div><div class="db-card" id="db-genres"></div></div>
   <div class="db-pair"><div id="db-series"></div><div><div class="db-line"><h2>Release calendar</h2><button id="db-history">Watch history ${icon('right')}</button></div>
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
  paths.clock='M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2'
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
 return {render,sample}
})()
