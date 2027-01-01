// Typed, allowlisted settings. Provider secrets never enter this store.
const Preferences=(()=>{
const icons=['M5 5q0-2 2-1l13 8-13 8q-2 1-2-1Z','M4 4h16q2 0 2 2v11q0 2-2 2H4q-2 0-2-2V6q0-2 2-2ZM8 22h8','M4 4h16q2 0 2 2v12q0 2-2 2H4q-2 0-2-2V6q0-2 2-2ZM10 10a3 3 0 1 0 0 4M19 10a3 3 0 1 0 0 4','M2 12Q12-3 22 12 12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0','M3 9v6M7 5v14M12 2v20M17 6v12M21 9v6','M3 3h18v14H8l-5 4ZM7 8h10M7 12h6','M2 5h20v14H2ZM6 9h.1M10 9h.1M14 9h.1M18 9h.1M7 14h10']
const names=['Playback','Video quality','Audio & subtitles','Appearance','Smart Stream','Subtitle providers','Keyboard shortcuts']
icons.push('M3 11 12 3l9 8v10h-6v-7H9v7H3Z','M4 17h16l-2-4V9a6 6 0 0 0-12 0v4ZM10 21h4M12 2v1','M3 6Q12 0 21 6v12q-9 6-18 0ZM3 6q9 6 18 0M3 12q9 6 18 0')
names.push('Home & library','Notifications','Storage & network')
names.push('Account','Library backup')
icons.push('M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4 21a8 7 0 0 1 16 0','M4 15v5h16v-5M12 3v13M6 10l6 6 6-6')
const {groups,key,defaults,allowed}=SettingsSchema
const values={...defaults,...SettingsSchema.read(ProfileCache.store)}
try{
 values.auto=ProfileCache.store.getItem('dekoy:autoplay')!=='false'
}catch{}
const nativeKeys=['hdr','anime','fit','skip','count','intro','ending','audio','sub','font','size','color','outline','bg','position']
const local=location.hostname==='127.0.0.1'
let pending=Promise.resolve()
async function player(action,value){
 const r=await fetch('/player',{method:'POST',headers:{'Content-Type':'application/json','X-Dekoy-Session':crypto.randomUUID()},body:JSON.stringify({v:1,action,value}),signal:AbortSignal.timeout(5000)})
 if(!r.ok)throw Error('Player preferences unavailable')
 return r.json()
}
function enqueue(fn){
 const job=pending.then(fn)
 pending=job.catch(()=>{})
 return job
}
const native=change=>enqueue(()=>player('preferences',change))
// Store only actual edits. Opening Settings must never publish this PC's defaults.
function remember(change){
 const store=ProfileCache.store
 const before=SettingsSchema.read(store)
 const next=SettingsSchema.clean({...before,...change})
 if(JSON.stringify(before)===JSON.stringify(next))return
 store.setItem(key,JSON.stringify(next))
 ProfileMirror.schedule()
}
const desktop=location.origin==='http://127.0.0.1:4180'
const guestPlayer='dekoy:guest-player',appliedKey='dekoy:applied-player'
async function readPlayer(){
 const state=await player('preferences')
 state.sync=(await player('sync-preference')).mode!==2
 const {providers}=await player('subtitle-settings')
 for(const {id,enabled} of providers)state['subtitle_'+id]=enabled
 return SettingsSchema.clean(state)
}
async function restore(){
 const store=ProfileCache.store
 const saved=SettingsSchema.read(store)
 const guest=localStorage.getItem(guestPlayer)
 if(!guest&&!Object.keys(saved).length)return
 const current=await readPlayer()
 if(ProfileCache.scope&&!guest)localStorage.setItem(guestPlayer,JSON.stringify(current))
 const baseline=!ProfileCache.scope&&guest?SettingsSchema.clean(JSON.parse(guest)):{}
 const previous=JSON.parse(store.getItem(appliedKey)||'{}')
 const changes={},target={...baseline,...saved}
 for(const id of nativeKeys){
  // Keep adjustments made from the native player since the last successful apply.
  if(previous[id]===saved[id]&&Object.hasOwn(saved,id)&&current[id]!==previous[id]&&!Object.hasOwn(baseline,id)){
   target[id]=current[id]
   values[id]=current[id]
   remember({[id]:current[id]})
  }
  if(Object.hasOwn(target,id)&&current[id]!==target[id])changes[id]=target[id]
 }
 if(Object.keys(changes).length)await player('preferences',changes)
 if(target.sync!==undefined&&target.sync!==current.sync)await player('sync-preference',target.sync)
 for(const [id,enabled] of Object.entries(target)){
  if(id.startsWith('subtitle_')&&current[id]!==enabled)await player('subtitle-enabled',{id:id.slice(9),enabled})
 }
 store.setItem(appliedKey,JSON.stringify({...current,...target}))
 if(!ProfileCache.scope&&guest)localStorage.removeItem(guestPlayer)
}
function recordApplied(state){
 const store=ProfileCache.store
 const last=JSON.parse(store.getItem(appliedKey)||'{}')
 store.setItem(appliedKey,JSON.stringify({...last,...SettingsSchema.clean(state)}))
}
function capturePlayer(){
 if(!desktop)return
 return native().then(state=>{
  const changed={}
  for(const id of nativeKeys)if(allowed[id].includes(state[id])&&state[id]!==values[id])changed[id]=values[id]=state[id]
  remember(changed)
  recordApplied(state)
 }).catch(()=>{})
}
async function preserveGuest(){
 if(!desktop||ProfileCache.scope)return
 await pending
 const state=await readPlayer().catch(()=>null)
 if(state)localStorage.setItem(guestPlayer,JSON.stringify(state))
}
let unavailable=false
function initialize(){if(desktop)enqueue(restore).catch(()=>{unavailable=true})}
function apply(){
 // White restores each control's original styling, including the Profile and Settings defaults.
 const style=document.documentElement.style
 if(values.accent===defaults.accent)style.removeProperty('--ui-accent')
 else style.setProperty('--ui-accent',SettingsSchema.accents[values.accent])
 const cl=document.documentElement.classList
 cl.toggle('custom-accent',values.accent!==defaults.accent)
 cl.toggle('less-motion',values.motion)
 cl.toggle('no-progress',!values.progress)
 cl.toggle('no-ratings',!values.scores)
 cl.toggle('hide-stills',values.spoiler)
 cl.toggle('hide-plots',values.plot)
}
apply()
function library(list){
 const result=list.filter(i=>!values.hide||!WatchHistory.completed(i))
 if(values.sort==='Title A–Z')result.sort((a,b)=>catalog[a].name.localeCompare(catalog[b].name))
 if(values.sort==='Highest rated')result.sort((a,b)=>(catalog[b].score||0)-(catalog[a].score||0))
 return result
}
function title(item){
 const lang={Original:'native',English:'english',Romaji:'romaji'}[values.title]
 const t=item.title
 return t?.[lang]||t?.english||t?.romaji||t?.native||item.name
}
function mount(host,initialPage=7){
 const root=host.attachShadow({mode:'open'})
 root.innerHTML=`<link rel="stylesheet" href="settings.css"><link rel="stylesheet" href="settings-pickers.css"><div class="shell">
<aside class="studio-side"><h1>Settings</h1>
<a class="desktop-update" aria-label="Check for updates" hidden><span>Check for updates</span><span class="desktop-version"></span></a>
<label id="find"><input type="search" placeholder="Search settings" aria-label="Search settings"></label><nav></nav><small id="saved" role="status">Saved on this device</small></aside>
<main><div class="section-heading"><h2></h2><button id="reset">Reset section</button></div><div class="layout"><div id="rows"></div><div class="preview"></div></div></main></div>
`
const status=root.querySelector('#saved')
const message=t=>status.textContent=t
const source=host.querySelector('.playback-settings select')
const auto=host.querySelector('[aria-label="Autoplay next episode"]')
const sync=host.querySelector('[aria-label="Arabic AutoSync"]')
if(source){
 source.classList.add('settings-picker')
 values.source=source.selectedOptions[0].text
}
if(auto)values.auto=auto.checked
if(sync){
 const update=()=>{values.sync=sync.checked;const c=el('#idsync');if(c){c.checked=sync.checked;updateDependencies()}}
 new MutationObserver(update).observe(sync,{attributes:true,attributeFilter:['disabled']})
}
function save(keys){
 const changes={}
 for(const id of keys){
  const v=values[id]
  if(nativeKeys.includes(id))changes[id]=v
  if(id==='auto'&&auto){auto.checked=v;auto.onchange()}
  if(id==='sync'&&sync&&!sync.disabled){sync.checked=v;sync.onchange()}
  if(id==='source'&&source){source.value=v==='Automatic'?'auto':'torrent';source.onchange()}
 }
 try{
  remember(Object.fromEntries(keys.filter(id=>id!=='sync'&&!id.startsWith('subtitle_')).map(id=>[id,values[id]])))
  message(ProfileCache.scope?'Saved · sync queued':'Saved on this device')
 }
 catch{message('Saved for this session only')}
 apply()
 if(keys.includes('sound'))Reminders.enableSound()
 if(keys.some(id=>['images','limit','clean'].includes(id)))Artwork.configure(values)
 if(keys.some(id=>['alerts','season','when'].includes(id)))Reminders.refresh()
 if(local&&Object.keys(changes).length)native(changes).then(recordApplied).catch(()=>message('Player preferences could not be saved. Please retry.'))
}
const el=s=>root.querySelector(s),icon=d=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+d+'"/></svg>'
const assets='art/'
const subtitleColors={White:'#fff',Yellow:'#ffde58',Ivory:'#fff1d0',Cyan:'#96f5ff'}
const shows=[['154587','Frieren',91],['21519','Your Name',84],['16498','Attack on Titan',85],['113415','Jujutsu Kaisen',86],['199','Spirited Away',86],['21','One Piece',89],['20954','A Silent Voice',84],['101922','Demon Slayer',84],['19603','Fate/stay night',81]]
function newView(v){
 const tip=t=>'<div class="note">'+icon('M12 2a10 10 0 1 1 0 20 10 10 0 1 1 0-20M12 11v6M12 7v.3')+'<span>'+t+'</span></div>'
 const banner=(id,name,sub)=>'<div class="banner"><img src="'+assets+id+'.jpg"><b>'+name+'</b><small>'+sub+'</small></div>'

 if(page===7){
 let order=['Continue Watching','My List','Trending'];order=[v.top,...order.filter(t=>t!==v.top)]
 const shelf=name=>{
 let start={'Continue Watching':0,'My List':3,Trending:6}[name],items=shows.slice(start,start+3)
 if(name==='My List'){if(v.hide)items=items.filter(t=>t[0]!=='199');if(v.sort==='Title A–Z')items.sort((a,b)=>a[1].localeCompare(b[1]));if(v.sort==='Highest rated')items.sort((a,b)=>b[2]-a[2])}
 return '<div class="shelf"><b>'+name+'</b><div class="pics">'+items.map(([id,t,s],i)=>'<div><img src="'+assets+id+'.jpg"><small>'+t+'</small>'+(v.scores?'<em>★ '+s+'%</em>':'')+(v.progress&&!start?'<i style="width:'+ [56,23,78][i]+'%"></i>':'')+'</div>').join('')+'</div>'}
 return '<h3>Home preview</h3>'+(v.hero?banner('21519','Your Name','2016 &nbsp; · &nbsp; Movie'):'')+order.map(shelf).join('')
 }
 if(page===8)return '<h3>Sample notification</h3>'+(v.alerts?'<div class="alert"><img src="'+assets+'poster-154587.jpg"><div><small>DEKOY &nbsp; · &nbsp; '+v.when+'</small><br><b>Frieren: Beyond Journey’s End</b><p>Episode 12 '+(v.when==='At release'?'is out now.':'airs soon.')+'</p></div></div>':'<p>Episode reminders are off.</p>')
 if(page===9)return '<h3>Cache usage</h3><div id="usage">Checking storage…</div>'+tip('Smart Stream reuses verified video pieces on this device. Clearing the cache removes active video data once playback stops.')
}
const nav=el('nav'),query=el('input[type=search]'),rows=el('#rows'),view=el('.preview')
let page=initialPage,scene=0
const art=['21519','20954','199','154587'],lines=['سنلتقي مجددًا تحت هذه السماء.','لا تخف، أنا هنا معك.','لنَعْبُر الجسر معًا.','ما زالت رحلتنا في بدايتها.'],eng=['We’ll meet again under this sky.','Don’t worry, I’m here with you.','Let’s cross the bridge together.','Our journey has only just begun.']
const samples={
 Automatic:lines,Arabic:lines,English:eng,
 Japanese:['この空の下でまた会おう。','心配しないで、そばにいるよ。','一緒に橋を渡ろう。','旅はまだ始まったばかりだ。'],
 Spanish:['Volveremos a vernos bajo este cielo.','No te preocupes, estoy contigo.','Crucemos el puente juntos.','El viaje acaba de empezar.'],
 Portuguese:['Vamos nos rever sob este céu.','Não se preocupe, estou aqui.','Vamos cruzar a ponte juntos.','Nossa jornada só começou.'],
 French:['On se reverra sous ce ciel.','Ne t’inquiète pas, je suis là.','Traversons le pont ensemble.','Le voyage ne fait que commencer.'],
 German:['Wir sehen uns hier wieder.','Keine Sorge, ich bin bei dir.','Gehen wir zusammen über die Brücke.','Unsere Reise beginnt gerade erst.'],
 Italian:['Ci rivedremo sotto questo cielo.','Non temere, sono qui con te.','Attraversiamo il ponte insieme.','Il viaggio è appena iniziato.'],
 Chinese:['我们会在这片天空下重逢。','别担心，我在你身边。','我们一起过桥吧。','我们的旅程才刚刚开始。'],
 Korean:['이 하늘 아래서 다시 만나자.','걱정 마, 내가 곁에 있어.','같이 다리를 건너자.','우리 여행은 이제 시작이야.'],
 Russian:['Мы снова встретимся под этим небом.','Не волнуйся, я рядом.','Давай перейдём мост вместе.','Наш путь только начался.'],
 Hindi:['हम इस आसमान के नीचे फिर मिलेंगे।','डरो मत, मैं तुम्हारे साथ हूँ।','चलो साथ में पुल पार करें।','हमारा सफ़र अभी शुरू हुआ है।'],
 Turkish:['Bu göğün altında yine buluşacağız.','Merak etme, yanındayım.','Köprüyü birlikte geçelim.','Yolculuğumuz daha yeni başladı.'],
 Indonesian:['Kita akan bertemu lagi di sini.','Tenang, aku di sisimu.','Ayo seberangi jembatan bersama.','Perjalanan kita baru dimulai.'],
 Thai:['เราจะพบกันอีกใต้ฟ้านี้','ไม่ต้องห่วง ฉันอยู่ข้างเธอ','ข้ามสะพานไปด้วยกันเถอะ','การเดินทางของเราเพิ่งเริ่มต้น'],
 Vietnamese:['Ta sẽ gặp lại dưới bầu trời này.','Đừng lo, tôi ở bên bạn.','Cùng qua cầu nhé.','Hành trình chỉ vừa bắt đầu.'],
 Dutch:['We zien elkaar hier weer.','Geen zorgen, ik ben bij je.','Laten we samen de brug overgaan.','Onze reis is net begonnen.'],
 Polish:['Spotkamy się znów pod tym niebem.','Nie martw się, jestem przy tobie.','Przejdźmy razem przez most.','Nasza podróż dopiero się zaczęła.'],
 Persian:['زیر این آسمان دوباره همدیگر را می‌بینیم.','نگران نباش، کنارت هستم.','بیا با هم از پل بگذریم.','سفر ما تازه شروع شده است.']
}
function reset(p){for(const [, ...items] of groups[p])for(const [key,,,v] of items)values[key]=typeof v==='string'?v.split('|')[0]:v}
const sectionOrder=[7,0,1,2,3,8,4,5,9,6,10,11]
sectionOrder.forEach(i=>{let n=names[i];if(i===4||i===6||i===10)nav.insertAdjacentHTML('beforeend','<hr>');const btn=document.createElement('button');btn.dataset.page=i;btn.setAttribute('aria-controls','rows');btn.innerHTML=icon(icons[i])+n;
 btn.onclick=()=>{
  const select=()=>{host.closest('.studio').scrollTop=0;page=i;query.value='';render()}
  const direction=sectionOrder.indexOf(i)-sectionOrder.indexOf(page)
  if(i===page)return select()
  if(i===10||page===10)return swoosh(false,i===10?1:-1,select,el('main'))
  return swoosh(true,direction,select,el('main'))
 }
 nav.append(btn)
})
el('#find').insertAdjacentHTML('afterbegin',icon('M17 17l5 5M19 10.8a8.2 8.2 0 1 1-16.4 0 8.2 8.2 0 1 1 16.4 0'))
el('aside small').insertAdjacentHTML('afterbegin',icon('M3 12a9 9 0 1 1 18 0 9 9 0 1 1-18 0M12 7v6l4 2'))
el('#reset').insertAdjacentHTML('afterbegin',icon('M3 11a9 9 0 1 1 2 7M3 4v7h7'))
el('#reset').onclick=()=>{for(const [, ...items] of groups[page])for(const [id] of items)edited.add(id);reset(page);save(groups[page].flatMap(([, ...items])=>items.map(x=>x[0])));if(page===4)host.querySelector('[data-all]').click()
 if(page===5)host.querySelector('.subtitle-providers')?.resetProviders?.()
 render()}
function updateDependencies(){
 const disable=(id,disabled)=>{const field=el('#id'+id);if(field)field.disabled=disabled}
 disable('rotate',!values.hero)
 disable('when',!values.alerts)
 disable('count',!values.auto)
 disable('sync',!['Arabic','Automatic'].includes(values.sub)||!sync||sync.disabled)
 for(const id of ['font','size','color','outline','bg','position'])disable(id,values.sub==='Off')
}
// Only the HDR and Anime4K preferences affect the player. Comparison controls
// stay local to this Settings session, including when a new scene is loaded.
let compare=true,split=53
function picturePreview(){
 if(!view.querySelector('.picture-head')){
  view.innerHTML=`
   <div class="picture-head"><h3>Picture preview</h3>
    <div class="picture-modes" role="group" aria-label="Preview mode">
     <button id="compare">Compare</button><button id="full-picture">Full picture</button>
    </div>
   </div>
   <div class="scene picture">
    <img class="processed" alt="Selected picture settings">
    <img class="original" alt="Original picture">
    <span class="original badge">Original</span><span class="result badge"></span>
    <div class="divider original">${icon('M9 8l-4 4 4 4m6-8 4 4-4 4')}</div>
    <input type="range" class="original" aria-label="Original picture width" min="0" max="100" value="${split}">
   </div>
   <div class="under picture-status">
    <div aria-live="polite">
     <span class="hdr-status">${icon('M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5')}<span></span></span>
     <span>${icon('M10 3q0 9 9 9-9 0-9 9 0-9-9-9 9 0 9-9M19 2v6m-3-3h6')}<span class="anime-status"></span></span>
    </div>
    <button class="link" id="change"><span></span>${icon('M3 10a9 9 0 0 1 16-4l2 3M21 3v6h-6M21 14a9 9 0 0 1-16 4l-2-3M3 21v-6h6')}Change scene</button>
   </div>
   <div class="note picture-tip"></div>`
  const picture=el('.picture'),slider=picture.querySelector('input')
  slider.oninput=()=>{
   split=slider.valueAsNumber
   picture.style.setProperty('--split',split+'%')
   slider.setAttribute('aria-valuetext',split+'% original')
  }
  slider.oninput()
  el('#compare').onclick=()=>{compare=true;picturePreview()}
  el('#full-picture').onclick=()=>{compare=false;picturePreview()}
  el('#change').onclick=()=>{scene=(scene+1)%art.length;picturePreview()}
 }
 const {hdr,anime}=values,automatic=anime==='Automatic'
 const base=assets+'preview-'+art[scene]+'-'
 const src=base+(automatic?'Balanced':anime)+'-'+Number(hdr)+'.webp'
 const original=el('.picture img.original'),processed=el('.processed')
 if(original.getAttribute('src')!==base+'Off-0.webp')original.src=base+'Off-0.webp'
 if(processed.getAttribute('src')!==src)processed.src=src
 el('.picture').classList.toggle('single',!compare)
 el('#compare').setAttribute('aria-pressed',compare)
 el('#full-picture').setAttribute('aria-pressed',!compare)
 const enhanced=hdr||anime!=='Off'
 el('.picture .result').textContent=enhanced?'Enhanced':'Original'
 el('.hdr-status').classList.toggle('enabled',hdr)
 el('.hdr-status span').textContent='Cinematic HDR 2.2 · '+(hdr?'On':'Off')
 el('.anime-status').textContent='Anime4K 2.0 · '+anime
 el('#change span').textContent=(scene+1)+' / '+art.length
 el('.picture-tip').textContent=!enhanced?'Both effects are off. Turn on HDR or choose an Anime4K preset to compare.':
  (compare?'Drag the divider to compare. ':'Select Compare to see the original. ')+
  (automatic?'Automatic previews Balanced. Playback adjusts to GPU load.':'Preview uses still frames rendered by the native player in SDR.')
}
function preview(){
const v=values,enabled=v.sub!=='Off'
updateDependencies()
if(query.value.trim()){view.innerHTML='';return}
if(page>=10){view.innerHTML='';return}
if(page===1)return picturePreview()
if(page>=7){view.innerHTML=newView(v);if(page===9)Artwork.display(el('#usage'));return}
let info=['Choose how episodes start and end. Automatic skips only run when the episode has timing data.',null,'Defaults apply to the next video. Styled ASS subtitles may use their own formatting. Press C during playback to adjust subtitles for one episode.','Unwatched episodes stay blurred until watched.','Smart Stream uses P2P. Other peers can see your IP address and receive pieces of the video.','Provider keys stay on this device.','These are the current player shortcuts.'][page]
let caption='<div class="caption" dir="auto" style="bottom:'+({Bottom:9,Raised:21,Middle:43,High:72}[v.position])+'%;font-size:'+({Small:4,Medium:5,Large:6,'Extra large':7}[v.size])+'cqw;font-family:'+v.font+';color:'+subtitleColors[v.color]+'"><span style="background:'+(v.bg?'#000b':'none')+';-webkit-text-stroke:'+({Medium:.55,Heavy:.85,Thin:.25,None:0}[v.outline])+'cqw black;paint-order:stroke fill">'+(samples[v.sub]?.[scene]??'')+'</span></div>'
view.innerHTML=(page<4?'<h3>'+['Episode preview',null,'Subtitle preview','Episode artwork'][page]+'</h3><div class="scene"><img class="'+(page===3&&v.spoiler?'blur':'')+'" src="art/'+art[scene]+'.jpg" style="--pos:'+([21,35,50,53][scene])+'%"><div class="shade"></div>'+(page===2&&enabled?caption:page===0?'<div class="track"></div><div class="next">'+(v.auto?'Next episode in '+v.count:'Autoplay off')+'</div>':'')+'</div><div class="under"><span>'+[v.stop==='Never'?'No episode limit':'Stop after '+v.stop,null,enabled?v.sub+' · '+v.font:'Subtitles off',v.spoiler?'Spoilers hidden':'Original artwork'][page]+'</span><button class="link" id="change">'+icon('M3 10a9 9 0 0 1 16-4l2 3M21 3v6h-6M21 14a9 9 0 0 1-16 4l-2-3M3 21v-6h6')+'Change scene</button></div>':'')+'<div class="note">'+icon('M12 2a10 10 0 1 1 0 20 10 10 0 1 1 0-20M12 11v6M12 7v.3')+'<span>'+info+'</span></div>'
if(el('#change'))el('#change').onclick=()=>{scene=(scene+1)%art.length;preview()}
}
const trash=icon('M3 6h18M9 6V3h6v3M5 6l1 14q0 1 1 1h10q1 0 1-1l1-14M10 10v7m4-7v7')
function confirmHistory(){
 const dialog=document.createElement('dialog')
 dialog.className='history-confirm'
 dialog.setAttribute('aria-labelledby','confirm-title')
 dialog.innerHTML=`<div class="heading">${trash}<h2 id="confirm-title">Clear watch history?</h2></div>
<div class="scope"><span class="avatar"></span><div><b></b><small>${ProfileCache.scope?'All devices synced with this profile':'Guest profile &middot; This device only'}</small></div></div>
<p>This will permanently erase this profile&#8217;s viewing data.</p>
<ul><li>Watch history and Continue Watching entries</li><li>Playback progress and watched or completed status</li><li>All watch statistics, streaks and weekly goal progress</li></ul>
<p>Episodes and movies will play from the beginning.<br><strong>This can&#8217;t be undone.</strong></p>
<p class="keep">You&#8217;ll keep My List, saved anime, account details, preferences, local videos and the Smart Stream cache. Other profiles won&#8217;t change.</p>
<p role="alert"></p><div class="actions"><button autofocus>Cancel</button><button>Clear Watch History</button></div>`
 el('.shell').append(dialog)
 Dashboard.profilePreview(dialog.querySelector('.scope'))
 const [cancel,clear]=dialog.querySelectorAll('button')
 const warning=dialog.querySelector('[role=alert]')
 dialog.onclose=()=>dialog.remove()
 dialog.onkeydown=e=>e.stopPropagation()
 dialog.oncancel=e=>{if(cancel.disabled)e.preventDefault()}
 cancel.onclick=()=>dialog.close()
 clear.onclick=async()=>{
  if(clear.disabled)return
  cancel.disabled=clear.disabled=true
  warning.textContent='Clearing history…'
  try{await ProfileMirror.clearHistory()}
  catch(error){
   warning.textContent=error.message
   cancel.disabled=clear.disabled=false
   cancel.focus()
  }
 }
 dialog.showModal()
}
function render(){
const q=query.value.trim().toLowerCase()
el('h2').textContent=q?'Search results':names[page];el('#reset').hidden=!!q;el('#reset').style.display=q||page===6||page>=10?'none':'flex'
nav.querySelectorAll('button').forEach((b,i)=>b.setAttribute('aria-current',!q&&+b.dataset.page===page))
rows.innerHTML='';el('.layout').classList.toggle('wide',!!q||page===4||page===5||page===6||page>=10);if(page===5||page>=10)el('#reset').style.display='none'
let first=-1
groups.forEach((section,i)=>{if(!q&&page!==i)return
if(i>=10){
 const section=host.querySelector(i===10?'#settings-account':'#settings-backup')
 if(!q||section.dataset.find.includes(q)||names[i].toLowerCase().includes(q)){
  if(first<0)first=i
  rows.insertAdjacentHTML('beforeend','<slot name="'+section.slot+'"></slot>')
 }
 return
}
if(i===5||i===4){
 const slot=i===5?'subs':'stream'
 if(!q||[names[i],i===5?'Arabic captions API keys':'torrent p2p',...section.flat().flat()].join(' ').toLowerCase().includes(q)){
 if(first<0)first=i
 rows.insertAdjacentHTML('beforeend','<slot name="'+slot+'"></slot>')
 }
 return
}
for(const [name,...items] of section){
let html=''
for(let [k,label,hint,v,key] of items){
if(q&&![names[i],name,label,hint,key??String(v)].join(' ').toLowerCase().includes(q))continue
if(first<0)first=i
html+='<label class="row"><div><b>'+label+'</b>'+(hint?'<p>'+hint+'</p>':'')+'</div>'+(v===null?'<kbd>'+key+'</kbd>':typeof v==='boolean'?'<input id="id'+k+'" type="checkbox" '+(values[k]?'checked':'')+'>':'<span class="picker"><select class="settings-picker" data-section="'+i+'" id="id'+k+'">'+v.split('|').map(x=>'<option '+(values[k]===x?'selected':'')+'>'+x+'</option>').join('')+'</select>'+icon('M6 9l6 6 6-6')+'</span>')+'</label>'
}
if(html)rows.insertAdjacentHTML('beforeend','<section class="group"><h3>'+(q?names[i]+' · ':'')+name+'</h3>'+html+'</section>')
}
if(i===7&&(!q||'home & library clear watch history reset viewing activity progress watch statistics continue watching'.includes(q))){
 if(first<0)first=i
 rows.insertAdjacentHTML('beforeend',`<section class="group"><h3>Watch history</h3><div class="row"><div><b>Reset viewing activity</b><p>Clear progress and watch statistics for this profile.</p></div><button class="history-clear">${trash}Clear Watch History</button></div></section>`)
 el('.history-clear').onclick=confirmHistory
}
})
// Surface exact keys (including either half of Space / K) above text matches.
if(q)for(const key of rows.querySelectorAll('kbd')){
 if(!key.textContent.toLowerCase().split(' / ').includes(q))continue
 const group=key.closest('.group')
 group.querySelector('h3').after(key.closest('.row'))
 rows.prepend(group)
 break
}
for(const field of rows.querySelectorAll('select')){
 const section=field.dataset.section
 const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[section]+'"/></svg>'
 field.style.setProperty('--picker-icon','url("data:image/svg+xml,'+encodeURIComponent(svg)+'")')
 for(const option of field.options){
  if(field.id==='idfont')option.style.setProperty('--sample',option.value)
  if(field.id==='idaccent')option.style.setProperty('--swatch',SettingsSchema.accents[option.value])
  if(field.id==='idcolor')option.style.setProperty('--swatch',subtitleColors[option.value])
 }
}
if(first<0){rows.innerHTML='<p class="empty">No matching settings.</p>';view.innerHTML='';return}
preview()
}
rows.onchange=e=>{const t=e.target;if(t.getRootNode()!==root)return;const id=t.id.slice(2);values[id]=t.type==='checkbox'?t.checked:t.value;save([id]);preview()}
query.oninput=render
render()
if(local)native().then(state=>{
 for(const id of nativeKeys)if(allowed[id].includes(state[id])&&!edited.has(id))values[id]=state[id]
 if(unavailable)message('Could not apply synced player settings. Reopen DEKOY to retry.')
 if((query.value||page<3)&&!edited.size)render()
}).catch(()=>message('Player preferences unavailable'))
const edited=new Set()
root.addEventListener('change',e=>edited.add(e.target.id.slice(2)),true)
}
return {values,mount,title,library,initialize,ready:()=>pending,native,remember,preserveGuest,capturePlayer,
 get unavailable(){return unavailable}}
})()
