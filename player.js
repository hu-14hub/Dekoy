// Only the launcher serves the private player endpoint. No media paths enter the page.
const LocalPlayer=(()=>{
 const active=s=>s==='playing'||s==='paused'
 const running=s=>active(s)||s==='opening'||s==='loading'||s==='stopping'
 let panel,token,timer,queue=Promise.resolve(),current={state:'idle'}
 const clock=t=>Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0')
 function paint(){
  if(!panel?.isConnected)return
  const s=current.state
  const get=name=>panel.querySelector('[data-player="'+name+'"]')
  get('open').hidden=running(s)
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
  get('time').textContent=clock(current.position)+' / '+clock(current.duration)
  get('seek').max=current.duration
  for(const name of ['seek','volume']){
   const input=get(name)
   if(!input.matches(':active')&&!input.dataset.dragging)
    input.value=name==='seek'?current.position:current.volume
  }
 }
 function request(action,value,session=token,keepalive=false){
  return fetch('/player',{method:'POST',headers:{'Content-Type':'application/json','X-Dekoy-Session':session},
   body:JSON.stringify({v:1,action,value}),keepalive,signal:AbortSignal.timeout(4500)})
 }
 function send(action,value){
  if(action==='open'){
   if(running(current.state))return
   token=crypto.randomUUID()
   current={state:'opening'}
   paint()
  }
  const session=token
  clearTimeout(timer)
  queue=queue.then(async()=>{
   if(session!==token||!session)return
   clearTimeout(timer)
   try{
    const response=await request(action,value,session)
    const data=await response.json()
    if(session!==token)return
    if(!response.ok)throw new Error(data.message||'Playback request failed.')
    current=data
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
 function mount(profile){
  if(location.hostname!=='127.0.0.1'||location.protocol!=='http:')return
  panel=document.createElement('section')
  panel.className='local-player'
  panel.setAttribute('aria-label','Dekoy Player')
  panel.innerHTML=`<div class="local-row"><strong>Dekoy Player</strong>
   <button data-player="open">Open local video</button><button data-player="stop" hidden>Stop</button></div>
   <div data-player="status" role="status"></div>
   <div data-player="controls" hidden>
    <div class="local-row"><input aria-label="Seek in seconds" type="range" min="0" step="0.1" data-player="seek"><span data-player="time"></span></div>
    <div class="local-row"><button data-player="pause"></button><button data-player="mute"></button>
     <input type="range" aria-label="Volume" min="0" max="100" data-player="volume">
     <button data-player="fullscreen"></button></div>
   </div>`
  profile.append(panel)
  panel.onclick=e=>{
   const action=e.target.closest('button')?.dataset.player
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
  clearTimeout(timer)
  if(token)request('stop',undefined,token,true).catch(()=>{})
  token=null
  current={state:'idle'}
  paint()
 })
 return {mount}
})()
