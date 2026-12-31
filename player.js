// Only the launcher serves the private player endpoint. No media paths enter the page.
const LocalPlayer=(()=>{
 const active=s=>s==='playing'||s==='paused'
 const running=s=>active(s)||s==='opening'||s==='loading'||s==='stopping'
 const supported=location.hostname==='127.0.0.1'&&location.protocol==='http:'
 let renderEpisode,nowPlaying
 let panel,token,timer,queue=Promise.resolve(),current={state:'idle'}
 const clock=t=>Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0')
 let autoplay=true,follow,transition,lastSettings,selectPlaying
 try{autoplay=ProfileCache.store.getItem('dekoy:autoplay')!=='false'}catch{}
 const providers={tsukihime:'TsukiHime',animetosho:'AnimeTosho',nyaa:'Nyaa',nekobt:'nekoBT'}
 const playbackKey='dekoy:playback-source'
 let preferred='auto'
 try{
  const raw=ProfileCache.store.getItem(playbackKey)
  if(raw){
   if(JSON.parse(raw)?.source==='torrent')preferred='torrent'
   const current=JSON.stringify({source:preferred})
   if(raw!==current)ProfileCache.store.setItem(playbackKey,current)
  }
 }catch{}
 function mountPlaybackSettings(profile){
  const box=document.createElement('div')
  box.className='playback-settings'
  box.innerHTML=`<label class="studio-row"><span><strong>Default source</strong><span class="source-hint"></span></span>
    <select aria-label="Default playback source">
     <option value="auto">Automatic</option>
     <option value="torrent">Smart Stream (P2P)</option>
    </select>
   </label>
   <label class="studio-row"><span><strong>Autoplay next episode</strong><span>Continue to the next episode when this one ends.</span></span>
    <input type="checkbox" aria-label="Autoplay next episode"></label>
   <label class="studio-row"><span><strong>Arabic AutoSync</strong><span class="sync-hint">Adjust subtitle timing when dialogue drifts out of sync.</span></span>
    <input type="checkbox" aria-label="Arabic AutoSync" disabled></label>
   <div role="status"></div>`
  const source=box.querySelector('select')
  const [auto,sync]=box.querySelectorAll('input')
  const status=box.querySelector('[role=status]')
  const hint=box.querySelector('.sync-hint')
  function describe(){
   source.value=preferred
   box.querySelector('.source-hint').textContent=preferred==='torrent'?'Start each episode with Smart Stream.':'Try configured sources first, then Smart Stream.'
  }
  function save(key,value){
   try{
    ProfileCache.store.setItem(key,value);ProfileMirror.schedule()
    status.textContent='Playback settings saved.'
   }catch{status.textContent='Saved for this session only.'}
  }
  source.onchange=()=>{
   preferred=source.value
   describe()
   save(playbackKey,JSON.stringify({source:preferred}))
  }
  describe()
  auto.checked=autoplay
  auto.onchange=()=>{
   autoplay=auto.checked
   save('dekoy:autoplay',String(autoplay))
   if(nowPlaying?.mask&2&&active(current.state))send('countdown',autoplay)
  }
  async function preference(value){
   sync.disabled=true
   try{
    const response=await request('sync-preference',value,crypto.randomUUID())
    if(!response.ok)throw Error()
    const {mode}=await response.json()
    if(![0,1,2].includes(mode))throw Error()
    sync.checked=mode!==2
    hint.textContent=mode===1?'Apply a single timing offset to Arabic subtitles.':'Adjust subtitle timing when dialogue drifts out of sync.'
    if(value!==undefined){
     Preferences.remember({sync:sync.checked})
     status.textContent='AutoSync saved for the next video.'
    }
    sync.disabled=false
   }catch{
    if(value!==undefined)sync.checked=!value
    hint.textContent='AutoSync unavailable. Reopen Settings to retry.'
   }
  }
  sync.onchange=()=>preference(sync.checked)
  if(location.port==='4180')Preferences.ready().then(()=>preference())
  else hint.textContent='Open DEKOY Desktop to manage AutoSync.'
  profile.append(box)
 }
 const providerKey='dekoy:smart-providers'
 const all=Object.keys(providers)
 let enabled=all
 try{
  const saved=JSON.parse(ProfileCache.store.getItem(providerKey))
  const valid=all.filter(id=>Array.isArray(saved)&&saved.includes(id))
  if(valid.length)enabled=valid
 }catch{}
 function providerSettings(row){
  const trigger=row.querySelector('.provider-toggle'),menu=row.querySelector('.provider-options,.provider-options-grid')
  const boxes=[...menu.querySelectorAll('input')]
  const reset=row.querySelector('[data-all]')
  function sync(){
   const auto=enabled.length===all.length
   if(trigger){
    trigger.textContent='Providers · '+(auto?'All':enabled.length===1?providers[enabled[0]]:enabled.length)
    trigger.title=enabled.map(id=>providers[id]).join(', ')
   }
   reset.disabled=auto
   for(const input of boxes){
    input.checked=enabled.includes(input.value)
    input.disabled=input.checked&&enabled.length===1
   }
  }
  function save(ids){
   enabled=ids
   sync()
   try{ProfileCache.store.setItem(providerKey,JSON.stringify(ids));ProfileMirror.schedule()}
   catch{notify('Saved for this session only.')}
  }
  menu.onchange=()=>save(boxes.filter(box=>box.checked).map(box=>box.value))
  reset.onclick=()=>save(all)
  sync()
  return trigger
 }
 const playing=id=>running(current.state)&&nowPlaying?.aniId===id?nowPlaying.episode:undefined
 function checkpoint(){
  const ep=nowPlaying
  if(!ep||!active(current.state)||!ep.ready||ep.seeking)return
  const {position,duration}=current
  if(duration>0&&position>=1&&position<duration&&position!==ep.lastSaved){
   ep.lastSaved=position
   WatchHistory.save(ep,position,duration)
   ep.saved=Date.now()
  }
 }
 async function sources(aniId,episode){
  const response=await request('sources',{aniId,episode},crypto.randomUUID())
  if(!response.ok)throw Error('Sources unavailable')
  return (await response.json()).sources
 }
 async function detect(ep,duration){
  if(catalog[ep.i].type==='Movie')return
  const cues=await EpisodeSource.timings(ep.aniId,ep.episode,duration).catch(()=>[])
  for(const cue of cues){
   if(ep!==nowPlaying||ep.stopRequested||!active(current.state)||cue.end>current.duration)return
   await send('timing',cue)
  }
 }
 async function navigation(ep){
  const mask=await Promise.all([-1,1].map(async direction=>{
   const n=ep.numbers[ep.index+direction]
   if(n===undefined)return 0
   if(ep.torrent)return direction<0?1:2
   try{
    const choices=await sources(ep.aniId,n)
    if(direction>0)ep.remote=(choices.find(c=>c.label===ep.sourceLabel)||choices[0])?.remote
    return choices.length?(direction<0?1:2):0
   }
   catch{return 0}
  }))
  if(ep!==nowPlaying||!active(current.state))return
  ep.mask=mask[0]+mask[1]
  if(ep.mask)send('navigation',ep.mask)
  if(ep.mask&2){
   if((ep.torrent||ep.remote)&&prefs.meter&&canContinue(ep)){
    ep.metered=Boolean(navigator.connection?.saveData)
    try{
     const res=await request('network-cost',undefined,crypto.randomUUID())
     ep.metered=(await res.json()).metered||navigator.connection?.saveData
    }catch{ep.metered=navigator.connection?.saveData}
   }
   if(ep===nowPlaying&&active(current.state))send('countdown',canContinue(ep)&&!ep.metered)
  }
 }
 function canContinue(ep){
  return autoplay&&!ep.cancelNext&&(prefs.stop==='Never'||(ep.chain||1)<parseInt(prefs.stop))
 }
 async function preloadNext(ep){
  if(!ep.torrent||!prefs.preload||ep.preloadChecked||!(ep.mask&2)||ep.cancelNext||
     current.nextCanceled||current.state!=='playing'||!current.duration||current.duration-current.position>90||
     (prefs.stop!=='Never'&&(ep.chain||1)>=parseInt(prefs.stop)))return
  ep.preloadChecked=true
  try{
   const res=await request('network-cost',undefined,crypto.randomUUID())
   const cost=await res.json()
   if(cost.unmetered&&prefs.preload&&!navigator.connection?.saveData&&ep===nowPlaying&&
      active(current.state)&&!ep.stopRequested&&!ep.cancelNext&&!current.nextCanceled)
    await request('preload',{aniId:ep.aniId,episode:ep.numbers[ep.index+1]})
  }catch{} // Optional work must never interfere with playback.
 }
 function sync(){
  const ep=nowPlaying
  if(!ep)return
  if(active(current.state)){
   // The native player restores volume before loading media. A polled snapshot
   // here can predate the user's last slider movement.
   lastSettings={muted:current.muted,fullscreen:current.fullscreen}
   if(!ep.ready){
    if(ep.prepared&&!current.restored&&current.state!=='paused')return
    ep.ready=true
    // Optional display metadata must never delay or interrupt playback.
    if(current.headingUI && ep.heading){
     const labels=ep.heading(ep.index).map(v=>Array.from(v.replace(/[\x00-\x1f\x7f]/g,' ')).slice(0,50).join(''))
     request('heading',labels,token).catch(()=>{})
    }
    const saved=WatchHistory.entry(ep.i,ep.episode)
    if(!current.restored&&!ep.restart&&saved?.position&&saved.position<current.duration){
     ep.seeking=Date.now()
     ep.start=Math.max(0,saved.position-(parseInt(prefs.resume)||0))
     send('seek',ep.start)
    }
    if(!ep.settings&&prefs.full&&!current.fullscreen)send('fullscreen',true)
    if(ep.settings){
     for(const key of ['mute','fullscreen']){
      const prop=key==='mute'?'muted':key
      if(ep.settings[prop]!==current[prop])send(key,ep.settings[prop])
     }
    }
    if(ep.prepared&&!current.restored)send('pause',false)
    navigation(ep)
   }
   if(current.duration>0&&!ep.detecting){
    ep.detecting=true
    detect(ep,current.duration)
   }
   if(ep.seeking&&(Math.abs(current.position-ep.start)<1||Date.now()-ep.seeking>3500))ep.seeking=0
   preloadNext(ep)
   Dashboard.sample(ep,current)
   if(!ep.saved||Date.now()-ep.saved>=2000||ep.paused!==(current.state==='paused'))checkpoint()
   ep.paused=current.state==='paused'
  }else if(!running(current.state)){
   const ended=current.state==='ended'
   if((ended||current.state==='completed')&&ep.ready)WatchHistory.save(ep,0,current.duration||0,true)
   const direction=ep.stopRequested?follow:current.state==='previous'?-1:
    current.state==='next'||(ended&&canContinue(ep)&&(!ep.metered||confirm('Metered connection. Load the next episode?')))?1:0
   follow=0
   if(direction&&ep.numbers[ep.index+direction]!==undefined)advance(ep,direction)
  }
 }
 async function advance(ep,direction){
  const index=ep.index+direction,episode=ep.numbers[index]
  const next={chain:(ep.chain||1)+1,heading:ep.heading,aniId:ep.aniId,i:ep.i,numbers:ep.numbers,arc:ep.arc,index,episode,
   label:'Episode '+episode,title:catalog[ep.i].name+' · Episode '+episode,settings:lastSettings}
  transition=next
  selectPlaying?.(next)
  if(ep.torrent)return send('torrent',{aniId:next.aniId,episode,previous:token},next)
  try{
   const list=await sources(next.aniId,episode)
   if(transition!==next)return
   if(!list.length)throw Error()
   const match=list.find(item=>item.label===ep.sourceLabel)||list[0]
   next.sourceLabel=match.label
   transition=null
   send('play',{aniId:next.aniId,episode,source:match.id},next)
  }catch{
   if(transition!==next)return
   transition=null
   nowPlaying=next
   current={state:'idle',message:'No source available for '+next.label+'. Choose a file or refresh sources.'}
   paint()
  }
 }
 function stop(direction=0){
  if(transition){
   transition=null
   paint()
   return
  }
  if(nowPlaying)nowPlaying.stopRequested=true
  follow=direction
  checkpoint()
  return send(direction===1&&nowPlaying?.torrent?'stop-next':'stop')
 }
 function paint(){
  renderEpisode?.()
  if(!panel?.isConnected)return
  const s=current.state
  panel.hidden=s==='idle'&&!current.message
  const get=name=>panel.querySelector('[data-player="'+name+'"]')
  get('stop').hidden=!running(s)
  get('stop').disabled=s==='stopping'
  get('status').textContent=current.message||({
   loading:'Starting playback…',opening:'Choose an MP4 or MKV in the Windows file picker.',
   playing:'Playing',paused:'Paused',stopping:'Stopping…',ended:'Playback finished.',stopped:'Stopped'
  })[s]||''
  get('controls').hidden=!active(s)
  if(!active(s))return
  get('pause').textContent=s==='paused'?'Resume':'Pause'
  get('mute').textContent=current.muted?'Unmute':'Mute'
  get('fullscreen').textContent=current.fullscreen?'Exit fullscreen':'Fullscreen'
  get('time').textContent=clock(current.position)+(current.duration?' / '+clock(current.duration):'')
  get('seek').disabled=!current.duration
  get('seek').max=current.duration
  for(const name of ['seek','volume']){
   const input=get(name)
   if(!input.matches(':active')&&!input.dataset.dragging)
    input.value=name==='seek'?current.position:current.volume
  }
 }
 function request(action,value,session=token,keepalive=false,signal){
  const timeout=AbortSignal.timeout(4500)
  return fetch('/player',{method:'POST',headers:{'Content-Type':'application/json','X-Dekoy-Session':session},
   body:JSON.stringify({v:1,action,value}),keepalive,signal:signal?AbortSignal.any([signal,timeout]):timeout})
 }
 function send(action,value,episode){
  if(action==='open'||action==='play'||action==='torrent'){
   if(running(current.state))return
   transition=null
   follow=0
   if(action==='torrent'){
    const saved=WatchHistory.entry(episode.i,episode.episode)
    const duration=saved?.duration/60||catalog[episode.i].duration
    const resume=episode.restart?0:Math.max(0,(saved?.position||0)-(parseInt(prefs.resume)||0))
    value={...value,stream:{audio:{Original:'',English:'en',Japanese:'ja',Arabic:'ar'}[prefs.audio],
     height:parseInt(prefs.quality)||0,cap:parseInt(prefs.cap)||0,buffer:parseInt(prefs.buffer)||0,
     resumeFraction:resume&&saved.duration>resume?resume/saved.duration:0,
     movie:catalog[episode.i].type==='Movie',minutes:Math.min(600,Math.max(0,Math.round(duration||0)))}}
   }
   if(action==='torrent'&&enabled.length!==all.length)value={...value,providers:enabled}
   if(episode)episode.torrent=action==='torrent'
   if(action!=='open'&&(episode.settings||(!episode.restart&&WatchHistory.entry(episode.i,episode.episode)?.position))){
    episode.prepared=true
    action=episode.torrent?'torrent-prepare':'prepare'
   }
   nowPlaying=episode
   token=crypto.randomUUID()
   current={state:action==='open'?'opening':'loading',phase:episode?.torrent?'Finding best release':undefined}
   paint()
  }
  const session=token
  clearTimeout(timer)
  queue=queue.then(async()=>{
   if(session!==token||!session)return
   clearTimeout(timer)
   try{
    if(['open','play','prepare','torrent','torrent-prepare'].includes(action))await Preferences.ready()
    const response=await request(action,value,session)
    const data=await response.json()
    if(session!==token)return
    // Optional timing updates can race EOF or a duration change. Keep polling the owner.
    if(!response.ok&&(['timing','cancel-next','countdown'].includes(action)||(nowPlaying?.torrent&&response.status===409&&!['torrent','torrent-prepare'].includes(action)))){
     timer=setTimeout(()=>send('state'),250)
     return
    }
    if(!response.ok)throw new Error(data.message||'Playback request failed.')
    if(active(current.state)&&!active(data.state)&&data.state!=='ended')checkpoint()
    if(nowPlaying?.torrent&&data.attempt&&data.attempt!==nowPlaying.attempt){
     if(nowPlaying.ready){
      nowPlaying.ready=nowPlaying.detecting=nowPlaying.restart=false
      nowPlaying.settings=lastSettings
      nowPlaying.preloadChecked=false
      nowPlaying.seeking=0
     }
     nowPlaying.attempt=data.attempt
    }
    if(!running(data.state)&&running(current.state))Preferences.capturePlayer()
    current=data
    sync()
   }catch(error){
    if(session!==token)return
    request('stop',undefined,session,true).catch(()=>{})
    current={state:'error',message:error.name==='Error'?error.message:'Player connection lost. Restart Dekoy and try again.'}
   }
   paint()
   if(running(current.state))timer=setTimeout(()=>send('state'),250)
   else token=null
  })
  return queue
 }
 function providerLogo(id){
  const tile=document.createElement('span')
  tile.className='provider-logo '+id
  const image=new Image()
  image.alt=''
  image.src='logos/provider-'+encodeURIComponent(id)+(id==='nekobt'?'.webp':'.png')
  tile.append(image)
  return tile
 }
 function mountSubtitleSettings(profile){
  const box=document.createElement('div')
  box.className='subtitle-providers'
  box.innerHTML=`
   <p>Choose where to find Arabic subtitles for the next episode. Press C during playback to switch tracks.</p>
   <div role="status"></div><fieldset aria-label="Arabic subtitle providers"></fieldset>`
  profile.append(box)
  const rows=box.querySelector('fieldset'),status=box.querySelector('[role=status]')
  const clear=()=>rows.querySelectorAll('input[type=password]').forEach(input=>input.value='')
  profile.closest('dialog')?.addEventListener('close',clear,{once:true})
  Preferences.ready().then(()=>update())
  box.resetProviders=async()=>{
   for(const item of rows.querySelectorAll('[data-provider]')){
    if(!item.querySelector('input').checked)await update('subtitle-enabled',{id:item.dataset.provider,enabled:true})
   }
  }
  async function update(action='subtitle-settings',value){
   rows.disabled=true
   status.textContent=value?'Saving…':'Loading…'
   clear()
   try{
    const response=await request(action,value,crypto.randomUUID())
    if(!response.ok)throw Error()
    const {providers}=await response.json()
    if(action==='subtitle-enabled')Preferences.remember({['subtitle_'+value.id]:value.enabled})
    rows.replaceChildren(...providers.map(row))
    status.textContent=providers.some(p=>p.enabled&&(!p.requiresKey||p.saved))?
     (value?'Settings saved.':''):'No providers ready. Embedded tracks and local files still work.'
    if(value)rows.querySelector('[data-provider="'+value.id+'"] input').focus({preventScroll:true})
   }catch{
    rows.replaceChildren()
    status.innerHTML=loadError('Could not load or save settings.')
    status.querySelector('.retry').onclick=()=>update()
   }finally{rows.disabled=false}
  }
  function row({id,name,enabled,requiresKey,saved}){
   const item=document.createElement('div')
   item.dataset.provider=id
   item.innerHTML=`<label><span><strong></strong><small></small></span></label><input type="checkbox">`
   item.querySelector('strong').textContent=name
   const label=item.querySelector('label')
   label.prepend(providerLogo(id))
   const toggle=item.querySelector('input')
   toggle.id='subtitle-toggle-'+id
   label.htmlFor=toggle.id
   item.querySelector('small').textContent=!requiresKey?'No key required':saved?'Key saved':'Key needed'
   toggle.checked=enabled
   toggle.onchange=()=>update('subtitle-enabled',{id,enabled:toggle.checked})
   if(!requiresKey)return item
   const controls=document.createElement('div')
   item.append(controls)
   function button(text,fn,danger=false){
    const b=document.createElement('button')
    b.type='button'
    b.textContent=text
    if(danger)b.className='key-remove'
    b.setAttribute('aria-label',text+' · '+name)
    b.onclick=fn
    controls.append(b)
    return b
   }
   function reset(){
    clear()
    controls.replaceChildren()
    button(saved?'Change key':'Add key',()=>edit(false))
    if(saved)button('Remove',()=>edit(true),true)
   }
   function edit(remove){
    clear()
    controls.replaceChildren()
    const input=document.createElement('input')
    if(!remove){
     input.type='password'
     input.autocomplete='new-password'
     input.placeholder=name+' API key'
     input.setAttribute('aria-label',input.placeholder)
     input.maxLength=2048
     input.required=true
     input.pattern='[!-~]+'
     controls.append(input)
    }
    const save=button(remove?'Confirm removal':'Save',()=>{
     if(remove)return update('subtitle-remove',{id})
     if(input.reportValidity())update('subtitle-key',{id,key:input.value})
    },remove)
    button('Cancel',()=>{reset();controls.firstChild.focus()})
    input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();save.click()}}
    ;(remove?save:input).focus()
   }
   reset()
   return item
  }
 }
 function mount(profile){
  const [playback,streams,subtitles]=profile.querySelectorAll('[data-find]:not(#settings-backup):not(#settings-account)')
  streams.querySelector('.provider-options-grid').replaceChildren(...all.map(id=>{
   const label=document.createElement('label')
   const toggle=document.createElement('input')
   toggle.type='checkbox'
   toggle.value=id
   label.append(providerLogo(id),providers[id],toggle)
   return label
  }))
  providerSettings(streams)
  if(supported&&location.port==='4180')mountSubtitleSettings(subtitles)
  else subtitles.insertAdjacentHTML('beforeend','<p>Open DEKOY Desktop to manage Arabic subtitle providers and API keys.</p>')
  if(!supported){
   playback.insertAdjacentHTML('beforeend','<p>Open DEKOY Desktop for local playback and source settings.</p>')
   return
  }
  panel=document.createElement('section')
  panel.className='local-player'
  panel.setAttribute('aria-label','Dekoy Player')
  panel.innerHTML=`<button data-player="stop" hidden>Stop</button>
   <div data-player="status" role="status"></div>
   <div data-player="controls" hidden>
    <div class="local-row"><input aria-label="Seek in seconds" type="range" min="0" step="0.1" data-player="seek"><span data-player="time"></span></div>
    <div class="local-row"><button data-player="pause"></button><button data-player="mute"></button>
     <input type="range" aria-label="Volume" min="0" max="100" data-player="volume">
     <button data-player="fullscreen"></button></div>
   </div>`
  playback.append(panel)
  mountPlaybackSettings(playback)
  panel.onclick=e=>{
   const action=e.target.closest('button')?.dataset.player
   if(action==='stop')return stop()
   if(action)send(action,action==='pause'?current.state==='playing':
    action==='fullscreen'?!current.fullscreen:action==='mute'?!current.muted:undefined)
  }
  panel.oninput=e=>{e.target.dataset.dragging='true'}
  panel.onchange=e=>{
   const input=e.target
   send(input.dataset.player,input.valueAsNumber)?.finally(()=>{delete input.dataset.dragging})
  }
  paint()
 }
 window.addEventListener('pagehide',()=>{
  checkpoint()
  transition=null
  follow=0
  clearTimeout(timer)
  if(token)request('stop',undefined,token,true).catch(()=>{})
  token=null
  current={state:'idle'}
  paint()
 })
 function episodes(root,aniId,context){
  if(!supported)return ()=>{}
  const row=document.createElement('div')
  row.className='episode-playback'
  row.innerHTML=`<button class="ts-button" data-play>${icon('pause')}<span></span></button>
   <div class="playback-options" popover role="group" aria-label="Playback options">
   <select aria-label="Playback source" hidden></select>
   <button class="provider-toggle" popovertarget="provider-options" hidden></button>
   <div class="provider-options" id="provider-options" popover role="group" aria-label="Smart Stream providers">
    <strong>Smart Stream providers</strong>
    <small>Choose at least one. Smart Stream compares the enabled providers automatically.</small>
    ${all.map(id=>`<label>${providers[id]}<input type="checkbox" value="${id}"></label>`).join('')}
    <div><button data-all>Enable all</button><button popovertarget="provider-options" popovertargetaction="hide">Done</button></div>
   </div>
   <button class="episode-control restart" hidden>Start over</button>
   </div>
   <button class="episode-control skip" hidden></button>
   <button class="episode-control countdown" hidden></button>
   <button class="episode-control previous" hidden>Previous</button>
   <button class="episode-control next" hidden>Next</button>
   <button class="source-stop" hidden>Stop</button>
   <div class="source-status">
    <span role="status"></span>
    <button type="button" class="source-refresh" hidden>
     <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 4v6h6M3 10a9 9 0 1 1 1 7"/></svg>Retry
    </button>
    <button type="button" class="source-details" popovertarget="source-reasons" hidden>Details
     <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>
    </button>
    <div id="source-reasons" popover role="group" aria-label="Source details"></div>
   </div>
   <div class="stream-track" role="progressbar" aria-label="Startup buffer" hidden>
    <svg aria-hidden="true" viewBox="0 0 48 48">
     <circle cx="24" cy="24" r="22"/>
     <circle class="buffer-arc" cx="24" cy="24" r="22" pathLength="100"/>
     <path fill="white" d="M19 16.8Q19 15.4 20.3 16.2L32 23.1Q33.4 24 32 24.9L20.3 31.8Q19 32.6 19 31.2Z"/>
    </svg>
   </div>
   <div class="stream-meter" hidden><span></span></div>`
  root.querySelector('.ep-copy').append(row)
  const play=row.querySelector('[data-play]'),stopButton=row.querySelector('.source-stop')
  const options=row.querySelector('.playback-options')
  const providerButton=providerSettings(row)
  play.title='Press Shift+F10 for playback options'
  play.setAttribute('aria-keyshortcuts','Shift+F10')
  function openOptions(event){
   if(select.hidden)return
   event.preventDefault()
   options.showPopover({source:play})
   select.focus({preventScroll:true})
  }
  play.oncontextmenu=e=>e.preventDefault()
  play.onkeydown=e=>{
   if(e.key==='ContextMenu'||(e.shiftKey&&e.key==='F10'))openOptions(e)
  }
  const caption=play.querySelector('span')
  const select=row.querySelector('select'),status=row.querySelector('[role=status]')
  const meter=row.querySelector('.stream-meter'),track=row.querySelector('.stream-track')
  const refresh=row.querySelector('.source-refresh')
  const details=row.querySelector('.source-details'),reasons=row.querySelector('#source-reasons')
  let lastFailure=''
  function showFailure(message){
   if(message===lastFailure)return
   lastFailure=message
   if(reasons.matches(':popover-open'))reasons.hidePopover()
   refresh.parentElement.classList.toggle('failed',Boolean(message))
   refresh.hidden=!message
   reasons.replaceChildren()
   details.hidden=true
   if(!message)return
   const release=message.startsWith('No playable release')
   const summary=release?message.replace(/^No playable release found\. /,'').replace(/\.$/,''):''
   const counts=summary.split(', ').map(part=>part.match(/^(\d+) (.+)$/))
   if(counts.every(Boolean)){
    for(const [,count,reason] of counts){
     const line=document.createElement('div'),total=document.createElement('b')
     total.textContent=count
     line.append(reason[0].toUpperCase()+reason.slice(1),total)
     reasons.append(line)
    }
   }else if(release)reasons.textContent=message
   details.hidden=!reasons.childNodes.length
   status.textContent=release?'No playable source found':message
  }
  const restart=row.querySelector('.restart'),previous=row.querySelector('.previous'),next=row.querySelector('.next')
  const skip=row.querySelector('.skip'),countdown=row.querySelector('.countdown')
  skip.onclick=()=>{
   if(current.skipEnd>current.position)send('seek',current.skipEnd)
  }
  countdown.onclick=()=>{
   if(!nowPlaying||!current.countdown)return
   nowPlaying.cancelNext=true
   countdown.hidden=true
   send('cancel-next',true)
  }
  previous.onclick=()=>stop(-1)
  next.onclick=()=>stop(1)
  selectPlaying=ep=>{
   if(ep.aniId!==aniId||!root.isConnected)return
   const n=context.numbers.indexOf(ep.episode)
   if(n>=0)context.choose(n)
  }
  let target,displayNumber,delay,loading,warning,lookup,pendingPlay
  // WatchHistory refreshes its cache first when another tab updates this title.
  function progressChanged(event){
   if(event.key==='dekoy:progress:'+aniId)draw()
  }
  window.addEventListener('storage',progressChanged)
  const dialog=root.closest('dialog')
  dialog.addEventListener('close',function cleanup(){
   // A queued close from the previous title can arrive after this dialog reopens.
   if(dialog.open&&root.isConnected)return
   if(renderEpisode===draw&&nowPlaying?.torrent&&current.state==='loading')stop()
   dialog.removeEventListener('close',cleanup)
   window.removeEventListener('storage',progressChanged)
   clearTimeout(delay)
   lookup?.abort()
   if(renderEpisode===draw){renderEpisode=null;selectPlaying=null}
  })
  function draw(){
   if(!root.isConnected)return
   const s=current.state,busy=running(s),same=nowPlaying?.aniId===aniId&&nowPlaying?.episode===target.episode
   const controlling=same&&active(s)
   const preparing=same&&nowPlaying?.torrent&&(s==='loading'||s==='stopping')
   root.classList.toggle('stream-starting',Boolean(preparing))
   const live=controlling&&nowPlaying.torrent&&current.transfer
   meter.hidden=!preparing&&!live
   track.hidden=!preparing
   stopButton.textContent=preparing?'Cancel':'Stop'
   if(preparing||live){
    const t=current.transfer
    const percent=t?.target>0&&Number.isFinite(t.buffered)
     ?Math.max(0,Math.min(100,Math.floor(t.buffered/t.target*100))):null
    if(percent===null)track.removeAttribute('aria-valuenow')
    else track.setAttribute('aria-valuenow',percent)
    track.style.setProperty('--buffered',percent??41)
    meter.firstElementChild.textContent=preparing
     ?displayNumber+' · '+(percent===null?'Smart Stream':percent+'% buffered')
     :t?[
     t.provider,t.group,t.resolution&&t.resolution+'p',t.seeders!=null?t.seeders+' seeds':'',t.peers+(t.peers===1?' peer':' peers'),
     t.bytesPerSecond>=1048576?(t.bytesPerSecond/1048576).toFixed(1)+' MiB/s':Math.round(t.bytesPerSecond/1024)+' KiB/s',
     live&&t.length?Math.min(100,Math.floor(100*t.downloaded/t.length))+'% downloaded':'',
     percent!==null?percent+'% buffered':'',current.attempt>1?'Attempt '+current.attempt:'',
     t.recovering?'Checking faster release':'',t.preload==='ready'?'Next episode ready':t.preload?'Buffering next episode':'',
     t.partial?'Some providers unavailable':''
    ].filter(Boolean).join('  ·  '):''
   }
   skip.hidden=!controlling||!current.skip
   skip.textContent=current.skip==='intro'?'Skip Intro':'Skip Outro'
   countdown.hidden=!controlling||!current.countdown||!autoplay||nowPlaying.cancelNext
   countdown.textContent='Next in '+(current.countdown||0)+'s · Cancel'
   previous.hidden=!controlling||!(nowPlaying.mask&1)
   next.hidden=!controlling||!(nowPlaying.mask&2)
   const progress=WatchHistory.entry(context.i,target.episode)
   const at=progress?.position
   const nextUp=!progress&&WatchHistory.latest(context.i)?.episode===target.episode
   restart.hidden=busy||loading||!at||Boolean(transition)
   const failure=busy||loading?'':(same&&current.message)||warning||''
   showFailure(failure)
   stopButton.hidden=!busy&&!transition
   stopButton.disabled=s==='stopping'
   select.hidden=busy||loading||select.length<2
   if(select.hidden&&options.matches(':popover-open'))options.hidePopover()
   providerButton.hidden=select.hidden||select.value!=='torrent'
   if(providerButton.hidden&&row.querySelector('.provider-options:popover-open'))row.querySelector('.provider-options').hidePopover()
   play.hidden=busy&&!controlling
   play.disabled=Boolean(transition)||loading&&!controlling
   play.classList.toggle('pausing',controlling&&s==='playing')
   const text=controlling?(s==='playing'?'Pause':'Resume'):
    transition?'Opening '+transition.label+'…':loading?'Finding sources…':
    select.value==='picker'?'Choose local file'+(at?' · '+clock(at):''):
    at?'Resume':nextUp?'Next Up':'Play'
   const label=controlling||transition||loading||select.value==='picker'?text:
    text+(nextUp?' • ':' ')+displayNumber+(at?' · '+clock(at):'')
   if(play.ariaLabel!==label)play.ariaLabel=label
   if(caption.textContent!==text)caption.textContent=text
   if(busy){
    const title=nowPlaying?.title||'Local video'
    status.setAttribute('aria-live',active(s)?'off':'polite')
    const phase=(current.attempt>1?'Trying another release · ':'')+(current.phase||'Loading')+'…'
    const t=current.transfer
    status.title=t?[t.provider,t.group,t.resolution&&t.resolution+'p',t.seeders!=null?t.seeders+' seeds':'',t.peers+' peers',Math.round(t.bytesPerSecond/1024)+' KiB/s',
     t.target&&Math.min(100,Math.floor(t.buffered/t.target*100))+'% buffered'].filter(Boolean).join(' · '):''
    const message=preparing?(s==='stopping'?'Stopping…':phase):title+' · '+(active(s)?(nowPlaying?.torrent?(s==='playing'?'Playing · ':'Paused · '):'')+clock(current.position):s==='opening'?'Choose a file':s==='stopping'?'Stopping…':phase)
    if(status.textContent!==message)status.textContent=message
   }else{
    status.title=''
    status.setAttribute('aria-live','polite')
    if(!failure)status.textContent=''
   }
  }
  renderEpisode=draw
  select.onchange=draw
  refresh.onclick=()=>{
   if(current.state==='error')current={state:'idle'}
   find(target.episode,target.label)
  }
  stopButton.onclick=()=>stop()
  restart.onclick=()=>{
   options.hidePopover()
   begin(true)
  }
  play.onclick=()=>begin(false)
  find.play=()=>{
   if(!dialog.open||!root.isConnected||transition||running(current.state))return
   if(loading)pendingPlay=true
   else begin(false)
  }
  find.stream=()=>begin(false,true)
  function begin(restart,stream=false){
   if(transition)return
   if(active(current.state))return send('pause',current.state==='playing')
   const {i,arc,numbers}=context
   const heading=n=>[catalog[i].name,[context.displayNumber(n),context.episodeName?.(n)].filter(Boolean).join(' · ')]
   const episode={...target,heading,i,arc,numbers,restart,index:numbers.indexOf(target.episode),
    sourceLabel:select.selectedOptions[0]?.text,title:root.querySelector('h2').getAttribute('aria-label')+' · '+target.label}
   if(stream||select.value==='torrent')send('torrent',{aniId,episode:target.episode},episode)
   else if(select.value==='picker')send('open',{aniId,episode:target.episode},episode)
   else send('play',{aniId,episode:target.episode,source:select.value},episode)
  }
  return find
  function find(episode,label){
   clearTimeout(delay)
   lookup?.abort()
   pendingPlay=false
   target={aniId,episode,label}
   displayNumber=context.displayNumber(context.numbers.indexOf(episode))
   warning=''
   loading=true
   select.replaceChildren()
   draw()
   delay=setTimeout(async()=>{
    if(!root.isConnected)return
    const controller=lookup=new AbortController()
    try{
     const response=await request('sources',{aniId,episode},crypto.randomUUID(),false,controller.signal)
     if(!response.ok)throw Error()
     const data=await response.json()
     if(controller.signal.aborted)return
     for(const source of data.sources)select.add(new Option(source.label,source.id))
     warning=data.warning||''
    }catch{
     if(controller.signal.aborted)return
     warning='Source lookup unavailable. Check the Dekoy server.'
    }
    select.add(new Option('Smart stream (P2P)','torrent'))
    select.add(new Option('Choose local file','picker'))
    loading=false
    if(preferred==='torrent')select.value='torrent'
    draw()
    if(pendingPlay){
     pendingPlay=false
     find.play()
    }
   },120)
  }
 }
 return {mount,episodes,playing,hasDefault:()=>supported&&preferred!=='auto',busy:()=>running(current.state)||Boolean(transition)}
})()
