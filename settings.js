// Typed, allowlisted settings. Provider secrets never enter this store.
const Preferences=(()=>{
const icons=['M5 5q0-2 2-1l13 8-13 8q-2 1-2-1Z','M4 4h16q2 0 2 2v11q0 2-2 2H4q-2 0-2-2V6q0-2 2-2ZM8 22h8','M4 4h16q2 0 2 2v12q0 2-2 2H4q-2 0-2-2V6q0-2 2-2ZM10 10a3 3 0 1 0 0 4M19 10a3 3 0 1 0 0 4','M2 12Q12-3 22 12 12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0','M3 9v6M7 5v14M12 2v20M17 6v12M21 9v6','M3 3h18v14H8l-5 4ZM7 8h10M7 12h6','M2 5h20v14H2ZM6 9h.1M10 9h.1M14 9h.1M18 9h.1M7 14h10']
const names=['Playback','Video quality','Audio & subtitles','Appearance','Smart Stream','Subtitle providers','Keyboard shortcuts']
const groups=[
[['Starting playback',['resume','Rewind on resume','Replay a few seconds to catch the last line.','Off|5 seconds|10 seconds|15 seconds|30 seconds'],['full','Start in fullscreen','',false],['skip','Seek interval','Choose how far each skip moves.','10 seconds|5 seconds|15 seconds|30 seconds']],
['Episodes',['auto','Autoplay next episode','',true],['count','Next episode countdown','','5 seconds|10 seconds|15 seconds|30 seconds'],['intro','Opening credits','When timing is available.','Show skip button|Skip automatically|Always play'],['ending','Ending credits','','Show skip button|Skip automatically|Always play'],['stop','Stop after','Pause a long viewing session.','Never|1 episode|2 episodes|3 episodes|5 episodes']]],
[['Picture',['hdr','Cinematic HDR','Enhance SDR highlights, even with Windows HDR off.',false],['anime','Anime4K','Choose the default upscaling preset.','Off|Automatic|Performance|Balanced|Quality|Ultra'],['fit','Video framing','Fill may crop the edges.','Fit|Fill']],
['Streaming',['quality','Preferred resolution','Prefer this resolution when Smart Stream ranks releases.','1080p|Automatic|720p|2160p']]],
[['Language preferences',['audio','Audio language','Use this track when available.','Original|Japanese|English|Arabic'],['sub','Subtitle language','Use this track when available.','Automatic|Arabic|English|Off|Japanese|Spanish|Portuguese|French|German|Italian|Chinese|Korean|Russian|Hindi|Turkish|Indonesian|Thai|Vietnamese|Dutch|Polish|Persian'],['sync','Arabic AutoSync','Correct subtitle timing when dialogue drifts.',true]],
['Subtitle appearance',['font','Font','','Segoe UI|Arial|Georgia|Consolas'],['size','Text size','','Medium|Small|Large|Extra large'],['color','Text color','','White|Ivory|Yellow|Cyan'],['outline','Outline','','Medium|None|Thin|Heavy'],['bg','Dark background','Improve contrast on bright scenes.',false],['position','Position','','Bottom|Raised|Middle|High']]],
[['Browsing',['spoiler','Hide spoilers','Blur artwork for unwatched episodes.',false],['plot','Hide episode summaries','Reveal each summary after watching.',false],['title','Title language','','English|Romaji|Original']],
['Motion',['opening','Startup animation','Play the DEKOY logo when the app opens.',true],['motion','Reduce motion','Limit transitions and animated effects.',false]]],
[['Source',['source','Default source','','Automatic|Smart Stream (P2P)']],['Providers',...['TsukiHime','AnimeTosho','Nyaa','nekoBT'].map(n=>[n,n,'',true])]],
[['Arabic subtitles',...['OpenSubtitles','AnimeTosho','SubDL','SubSource','Wyzie'].map(n=>['key'+n,n,'',true])]],
[['Cinema Player',...Object.entries({'Play or pause':'Space / K','Fullscreen':'F11','Video output':'H','Subtitles':'C','Open local subtitles':'L','Cycle Anime4K':'F5','Playback statistics':'D','Reset subtitle timing':'Backspace'}).map(([n,k])=>[n,n,'',null,k])]]]

icons.push('M3 11 12 3l9 8v10h-6v-7H9v7H3Z','M4 17h16l-2-4V9a6 6 0 0 0-12 0v4ZM10 21h4M12 2v1','M3 6Q12 0 21 6v12q-9 6-18 0ZM3 6q9 6 18 0M3 12q9 6 18 0')
names.push('Home & library','Notifications','Storage & network')
groups.push(
[['Home screen',['start','Open DEKOY on','','Home|My List|Discover|Profile'],['hero','Featured banner','Show a featured series at the top of Home.',true],['rotate','Rotate featured titles','','Every 10 sec|Every 20 sec|Off'],['top','First row','Choose what appears below the banner.','Continue Watching|My List|Trending'],['progress','Show progress bars','',true],['scores','Show ratings on cards','',true]],
['My List',['sort','Default order','','Recently added|Title A–Z|Highest rated'],['hide','Hide completed series','Keep finished titles in your library.',false],['watched','Mark episodes watched at','','100%|80%|90%|95%']]],
[['New episodes',['alerts','Episode reminders','In-app alerts for My List while DEKOY is open.',false],['when','Remind me','','At release|15 min before|1 hour before'],['season','New season announcements','Upcoming sequels linked to titles in My List.',false],['sound','Notification sound','',false]]],
[['Temporary storage',['limit','Cache limit','Remove the oldest cached artwork first.','5 GB|2 GB|10 GB|20 GB'],['clean','Clear cache on exit','Keep watch history, saved titles and local videos.',false],['images','Cache artwork','Reuse posters and banners across sessions.',true]],
['Network',['cap','Download speed limit','Applies to Smart Stream downloads.','Unlimited|2 MB/s|5 MB/s|10 MB/s'],['meter','Pause automatic loading on metered networks','Ask before streaming the next episode.',true],['buffer','Startup buffer','Approximate Smart Stream duration before playback.','Automatic|10 seconds|20 seconds|30 seconds']]],
)
names.push('Account','Library backup')
icons.push('M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4 21a8 7 0 0 1 16 0','M4 15v5h16v-5M12 3v13M6 10l6 6 6-6')
groups.push([],[])
const key='dekoy:settings:v1'
const values={},defaults={},allowed={}
for(const section of groups)for(const [, ...items] of section)for(const [id,,,options] of items){
 if(options===null)continue
 allowed[id]=typeof options==='string'?options.split('|'):[options,!options]
 defaults[id]=allowed[id][0]
}
Object.assign(values,defaults)
try{
 const stored=JSON.parse(ProfileCache.store.getItem(key)||'{}')
 for(const id in allowed)if(allowed[id].includes(stored?.[id]))values[id]=stored[id]
 values.auto=ProfileCache.store.getItem('dekoy:autoplay')!=='false'
}catch{}
const nativeKeys=['hdr','anime','fit','skip','count','intro','ending','audio','sub','font','size','color','outline','bg','position']
const local=location.hostname==='127.0.0.1'
let pending=Promise.resolve()
function native(change){
 const job=pending.then(async()=>{
  const r=await fetch('/player',{method:'POST',headers:{'Content-Type':'application/json','X-Dekoy-Session':crypto.randomUUID()},body:JSON.stringify({v:1,action:'preferences',value:change}),signal:AbortSignal.timeout(5000)})
  if(!r.ok)throw Error()
  return r.json()
 })
 pending=job.catch(()=>{})
 return job
}
function apply(){
 const cl=document.documentElement.classList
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
 return item.title?.[lang]||item.name
}
function mount(host){
 const panel=host.querySelector('[slot=stream] .local-player')
 if(panel){
  panel.slot='transport'
  panel.classList.add('studio-body')
  host.append(panel)
 }
 const root=host.attachShadow({mode:'open'})
 root.innerHTML=`<link rel="stylesheet" href="settings.css"><link rel="stylesheet" href="settings-pickers.css"><div class="shell">
<aside class="studio-side"><h1>Settings</h1><label id="find"><input type="search" placeholder="Search settings" aria-label="Search settings"></label><nav></nav><small id="saved" role="status">Saved on this device</small></aside>
<main><div class="section-heading"><h2></h2><button id="reset">Reset section</button></div><slot name="transport"></slot><div class="layout"><div id="rows"></div><div class="preview"></div></div></main></div>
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
 const update=()=>{values.sync=sync.checked;const c=el('#idsync');if(c){c.checked=sync.checked;c.disabled=sync.disabled||!['Automatic','Arabic'].includes(values.sub)}}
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
 try{ProfileCache.store.setItem(key,JSON.stringify(values));message('Saved on this device')}
 catch{message('Saved for this session only')}
 apply()
 if(keys.includes('sound'))Reminders.enableSound()
 if(keys.some(id=>['images','limit','clean'].includes(id)))Artwork.configure(values)
 if(keys.some(id=>['alerts','season','when'].includes(id)))Reminders.refresh()
 if(local&&Object.keys(changes).length)native(changes).catch(()=>message('Player preferences could not be saved. Please retry.'))
}
const el=s=>root.querySelector(s),icon=d=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+d+'"/></svg>'
const assets='art/'
const subtitleColors={White:'#fff',Yellow:'#ffde58',Ivory:'#fff1d0',Cyan:'#96f5ff'}
const shows=[['154587','Frieren',91],['21519','Your Name',84],['16498','Attack on Titan',85],['113415','Jujutsu Kaisen',86],['199','Spirited Away',86],['21','One Piece',89],['20954','A Silent Voice',84],['101922','Demon Slayer',84],['19603','Fate/stay night',81]]
function newView(v){
 const tip=t=>'<div class="note">'+icon('M12 2a10 10 0 1 1 0 20 10 10 0 1 1 0-20M12 11v6M12 7v.3')+'<span>'+t+'</span></div>'
 const banner=(id,name,sub)=>'<div class="banner"><img src="'+assets+id+'.jpg"><b>'+name+'</b><small>'+sub+'</small></div>'
 const disable=(id,test)=>{let c=el('#id'+id);if(c)c.disabled=test}
 disable('rotate',!v.hero);disable('when',!v.alerts);
 if(page===7){
 let order=['Continue Watching','My List','Trending'];order=[v.top,...order.filter(t=>t!==v.top)]
 const shelf=name=>{
 let start={'Continue Watching':0,'My List':3,Trending:6}[name],items=shows.slice(start,start+3)
 if(name==='My List'){if(v.hide)items=items.filter(t=>t[0]!=='199');if(v.sort==='Title A–Z')items.sort((a,b)=>a[1].localeCompare(b[1]));if(v.sort==='Highest rated')items.sort((a,b)=>b[2]-a[2])}
 return '<div class="shelf"><b>'+name+'</b><div class="pics">'+items.map(([id,t,s],i)=>'<div><img src="'+assets+id+'.jpg"><small>'+t+'</small>'+(v.scores?'<em>★ '+s+'%</em>':'')+(v.progress&&!start?'<i style="width:'+ [56,23,78][i]+'%"></i>':'')+'</div>').join('')+'</div>'}
 return '<h3>Home preview</h3>'+(v.hero?banner('21519','Your Name','2016 &nbsp; · &nbsp; Movie'):'')+order.map(shelf).join('')
 }
 if(page===8)return '<h3>Sample notification</h3>'+(v.alerts?'<div class="alert"><img src="'+assets+'poster-154587.jpg"><div><small>DEKOY &nbsp; · &nbsp; '+v.when+'</small><br><b>Frieren: Beyond Journey’s End</b><p>Episode 12 '+(v.when==='At release'?'is out now.':'airs soon.')+'</p></div></div>':'<p>Episode reminders are off.</p>')
 if(page===9)return '<h3>Cache usage</h3><div id="usage">Checking storage…</div>'+tip('Artwork and metadata are stored locally. Smart Stream removes its temporary video files when playback ends.')
}
const nav=el('nav'),query=el('input[type=search]'),rows=el('#rows'),view=el('.preview')
let page=7,scene=0
const art=['21519','20954','199','154587'],lines=['سنلتقي مجددًا تحت هذه السماء.','لا تخف، أنا هنا معك.','لنَعْبُر الجسر معًا.','ما زالت رحلتنا في بدايتها.'],eng=['We’ll meet again under this sky.','Don’t worry, I’m here with you.','Let’s cross the bridge together.','Our journey has only just begun.']
function reset(p){for(const [, ...items] of groups[p])for(const [key,,,v] of items)values[key]=typeof v==='string'?v.split('|')[0]:v}
[7,0,1,2,3,8,4,5,9,6,10,11].forEach(i=>{let n=names[i];if(i===4||i===6||i===10)nav.insertAdjacentHTML('beforeend','<hr>');const btn=document.createElement('button');btn.dataset.page=i;btn.setAttribute('aria-controls','rows');btn.innerHTML=icon(icons[i])+n;btn.onclick=()=>{host.closest('.studio').scrollTop=0;page=i;query.value='';render()};nav.append(btn)})
el('#find').insertAdjacentHTML('afterbegin',icon('M17 17l5 5M19 10.8a8.2 8.2 0 1 1-16.4 0 8.2 8.2 0 1 1 16.4 0'))
el('aside small').insertAdjacentHTML('afterbegin',icon('M3 12a9 9 0 1 1 18 0 9 9 0 1 1-18 0M12 7v6l4 2'))
el('#reset').insertAdjacentHTML('afterbegin',icon('M3 11a9 9 0 1 1 2 7M3 4v7h7'))
el('#reset').onclick=()=>{for(const [, ...items] of groups[page])for(const [id] of items)edited.add(id);reset(page);save(groups[page].flatMap(([, ...items])=>items.map(x=>x[0])));if(page===4)host.querySelector('[data-all]').click();render()}
function preview(){
const v=values,ar=['Arabic','Automatic'].includes(v.sub),enabled=v.sub!=='Off'
for(let key of ['count','sync','font','size','color','outline','bg','position']){let c=el('#id'+key);if(c)c.disabled=key==='count'?!v.auto:key==='sync'?!ar||!sync||sync.disabled:!enabled}
if(page>=10){view.innerHTML='';return}
if(page>=7){view.innerHTML=newView(v);if(page===9)Artwork.display(el('#usage'));return}
let info=['Choose how episodes start and end. Automatic skips only run when the episode has timing data.','This image approximates the contrast change. The native player handles HDR and upscaling.','Defaults apply to the next video. Styled ASS subtitles may use their own formatting. Press C during playback to adjust subtitles for one episode.','Unwatched episodes stay blurred until watched.','Smart Stream uses P2P. Other peers can see your IP address and receive pieces of the video.','Provider keys stay on this device.','These are the current player shortcuts.'][page]
let caption='<div class="caption" dir="auto" style="bottom:'+({Bottom:9,Raised:21,Middle:43,High:72}[v.position])+'%;font-size:'+({Small:4,Medium:5,Large:6,'Extra large':7}[v.size])+'cqw;font-family:'+v.font+';color:'+subtitleColors[v.color]+'"><span style="background:'+(v.bg?'#000b':'none')+';-webkit-text-stroke:'+({Medium:.55,Heavy:.85,Thin:.25,None:0}[v.outline])+'cqw black;paint-order:stroke fill">'+(ar?lines[scene]:eng[scene])+'</span></div>'
view.innerHTML=(page<4?'<h3>'+['Episode preview','Picture preview','Subtitle preview','Episode artwork'][page]+'</h3><div class="scene"><img class="'+(page===3&&v.spoiler?'blur':'')+'" src="art/'+art[scene]+'.jpg" style="--pos:'+([21,35,50,53][scene])+'%;filter:'+(page===1&&v.hdr?'contrast(1.2) saturate(1.12)':'')+'"><div class="shade"></div>'+(page===2&&enabled?caption:page===0?'<div class="track"></div><div class="next">'+(v.auto?'Next episode in '+v.count:'Autoplay off')+'</div>':'')+'</div><div class="under"><span>'+[v.stop==='Never'?'No episode limit':'Stop after '+v.stop,v.hdr?'Cinematic HDR on':'Cinematic HDR off',enabled?v.sub+' · '+v.font:'Subtitles off',v.spoiler?'Spoilers hidden':'Original artwork'][page]+'</span><button class="link" id="change">'+icon('M3 10a9 9 0 0 1 16-4l2 3M21 3v6h-6M21 14a9 9 0 0 1-16 4l-2-3M3 21v-6h6')+'Change scene</button></div>':'')+'<div class="note">'+icon('M12 2a10 10 0 1 1 0 20 10 10 0 1 1 0-20M12 11v6M12 7v.3')+'<span>'+info+'</span></div>'
if(el('#change'))el('#change').onclick=()=>{scene=(scene+1)%art.length;preview()}
}
function render(){
const q=query.value.trim().toLowerCase()
el('h2').textContent=q?'Search results':names[page];el('#reset').hidden=!!q;el('#reset').style.display=q||page===6?'none':'flex'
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
if(q&&![names[i],name,label,hint,String(v)].join(' ').toLowerCase().includes(q))continue
if(first<0)first=i
html+='<label class="row"><div><b>'+label+'</b>'+(hint?'<p>'+hint+'</p>':'')+'</div>'+(v===null?'<kbd>'+key+'</kbd>':typeof v==='boolean'?'<input id="id'+k+'" type="checkbox" '+(values[k]?'checked':'')+'>':'<span class="picker"><select class="settings-picker" data-section="'+i+'" id="id'+k+'">'+v.split('|').map(x=>'<option '+(values[k]===x?'selected':'')+'>'+x+'</option>').join('')+'</select>'+icon('M6 9l6 6 6-6')+'</span>')+'</label>'
}
if(html)rows.insertAdjacentHTML('beforeend','<section class="group"><h3>'+(q?names[i]+' · ':'')+name+'</h3>'+html+'</section>')
}})
for(const field of rows.querySelectorAll('select')){
 const section=field.dataset.section
 const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[section]+'"/></svg>'
 field.style.setProperty('--picker-icon','url("data:image/svg+xml,'+encodeURIComponent(svg)+'")')
 for(const option of field.options){
  if(field.id==='idfont')option.style.setProperty('--sample',option.value)
  if(field.id==='idcolor')option.style.setProperty('--swatch',subtitleColors[option.value])
 }
}
if(first<0){rows.innerHTML='<p class="empty">No matching settings.</p>';view.innerHTML='';return}
if(q){view.innerHTML='';const c=el('#idsync');if(c)c.disabled=!sync||sync.disabled||!['Automatic','Arabic'].includes(values.sub);return}
preview()
}
rows.onchange=e=>{const t=e.target;if(t.getRootNode()!==root)return;const id=t.id.slice(2);values[id]=t.type==='checkbox'?t.checked:t.value;save([id]);if(!query.value)preview()}
query.oninput=render
render()
if(local)native().then(state=>{
 for(const id of nativeKeys)if(allowed[id].includes(state[id])&&!edited.has(id))values[id]=state[id]
 if((query.value||page<3)&&!edited.size)render()
}).catch(()=>message('Player preferences unavailable'))
const edited=new Set()
root.addEventListener('change',e=>edited.add(e.target.id.slice(2)),true)
}
return {values,mount,title,library,ready:()=>pending,native}
})()