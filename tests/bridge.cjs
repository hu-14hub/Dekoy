const assert=require('node:assert/strict')
const {chromium}=require('playwright-core')
const {spawn}=require('node:child_process')
const {once}=require('node:events')
const path=require('node:path')
const {createDekoyServer}=require('../serve.cjs')
const {createPlayer}=require('../player-process.cjs')
const bin=path.resolve(__dirname,'../native/DekoyPlayer/build')
const exe=path.join(bin,'bin/DekoyPlayer.exe')
const mp4=path.join(bin,'Playback sample.mp4')
const mkv=path.join(bin,'再生 test.mkv')

;(async()=>{
 let file=mp4,child,browser
 const bridge=createPlayer(()=>{
  child=spawn(file?exe:exe+'.missing',['--bridge-test',file||mp4],{windowsHide:true})
  return child
 })
 const server=createDekoyServer(bridge)
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 const origin='http://127.0.0.1:'+server.address().port
 const other=crypto.randomUUID()
 const post=(action,value,extra={},from=origin)=>fetch(origin+'/player',{method:'POST',
  headers:{Origin:from,'Content-Type':'application/json','X-Dekoy-Session':other},
  body:JSON.stringify({v:1,action,value,...extra})})
 try{
  assert.equal((await post('open',null,{},'https://example.org')).status,403)
  assert.equal((await post('open',null,{path:mp4})).status,400)
  assert.equal((await fetch(origin+'/player')).status,403)
  assert.equal((await fetch(origin+'/native/DekoyPlayer/build/bin/DekoyPlayer.exe')).status,404)
  browser=await chromium.launch({channel:'msedge'})
  const p=await browser.newPage({reducedMotion:'reduce'})
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.setDefaultTimeout(8000)
  // Avoid intercepting the player's keepalive stop request during reload.
  const cdp=await p.context().newCDPSession(p)
  await cdp.send('Network.enable')
  await cdp.send('Network.setBlockedURLs',{urls:['https://*']})
  await p.goto(origin)
  // The native player owns the controls. Exercise its bridge while Settings is open.
  let token
  p.on('request',req=>{
   if(req.url()===origin+'/player'&&req.postDataJSON().action==='open')
    token=req.headers()['x-dekoy-session']
  })
  async function command(action,value){
   const res=await fetch(origin+'/player',{method:'POST',
    headers:{Origin:origin,'Content-Type':'application/json','X-Dekoy-Session':token},
    body:JSON.stringify({v:1,action,value})})
   assert.equal(res.status,200)
   return res.json()
  }
  async function until(check){
   let state
   for(let i=0;i<100;i++){
    state=await command('state')
    if(check(state))return
    await new Promise(resolve=>setTimeout(resolve,80))
   }
   assert.fail('Unexpected playback state '+state.state+' '+(state.message||''))
  }
  const status=name=>until(s=>s.state===name||s.message?.includes(name))
  async function openFile(){
   await p.waitForFunction(()=>!LocalPlayer.busy())
   if(await p.locator('.studio').count())await p.keyboard.press('Escape')
   await p.evaluate(()=>showEpisodes(8))
   const play=p.locator('[data-play]:enabled')
   await play.press('Shift+F10')
   await p.locator('.episode-playback select').selectOption('picker')
   await p.keyboard.press('Escape')
   await Promise.all([
    p.waitForRequest(r=>r.url()===origin+'/player'&&r.postDataJSON().action==='open'),
    p.locator('[data-play]').filter({hasText:'Choose local file'}).click()
   ])
   await p.evaluate(()=>profileSettings())
  }
  await openFile()
  await status('playing')
  await command('pause',true)
  await status('paused')
  await p.click('.studio-side [data-page="3"]')
  for(const name of ['Jade Tide','Sakura Noir','Blue Hour','Ember','Iris Moon','White']){
   await p.selectOption('#idaccent',name)
   const rgb=parseInt(require('../settings-schema.js').accents[name].slice(1),16)
   await until(s=>s.state==='paused'&&s.accentRGB===rgb)
  }
  assert.equal((await post('open')).status,409)
  assert.equal((await post('stop')).status,403)
  await command('seek',2)
  await until(s=>Math.abs(s.position-2)<.15)
  await command('volume',27)
  for(const full of [true,false]){
   await command('fullscreen',full)
   await until(s=>s.fullscreen===full)
  }
  const sections=p.locator('.studio-side [data-page]')
  assert.equal(await sections.count(),12)
  for(const tab of await sections.all()){
   await tab.click()
   assert.equal(await p.locator('.studio :is(.local-player,[data-player],slot[name=transport])').count(),0)
  }
  await p.keyboard.press('Escape')
  await p.click('nav [data-route=my-list]')
  await p.click('#db-settings')
  await until(s=>s.state==='paused'&&Math.abs(s.position-2)<.15&&s.volume===27)
  for(const muted of [false,true]){
   await command('mute',muted)
   await until(s=>s.muted===muted)
  }
  await command('seek',4.5)
  await command('pause',false)
  await status('ended')
  console.log('MP4, navigation, controls, session isolation and EOF passed')
  file=mkv
  await openFile()
  await status('playing')
  await command('stop')
  await status('stopped')
  await openFile()
  await status('playing')
  child.kill()
  await status('exited unexpectedly')
  file=path.join(bin,'broken.mkv')
  await openFile()
  await status('unrecognized file format')
  file=null
  await openFile()
  await status('Build Dekoy Player')
  file=mkv
  await openFile()
  await status('playing')
  // Wait for the page itself to observe playback before reloading it.
  await p.waitForResponse(async r=>r.url()===origin+'/player'&&
   r.request().postDataJSON().action==='state'&&(await r.json()).state==='playing')
  const exit=once(child,'close')
  await p.reload()
  assert.equal((await Promise.race([exit, new Promise(resolve=>setTimeout(()=>resolve([-1]),5000))]))[0],0)
  assert.deepEqual(errors,[])
  console.log('MKV, stop, crash, invalid media, missing executable, relaunch and tab cleanup passed')
  await post('open')
  assert.equal((await post('seek',-10)).status,400)
  assert.equal((await post('volume',150)).status,400)
  assert.equal((await post('shell','command')).status,400)
  const closed=once(child,'close')
  server.close()
  server.closeAllConnections()
  assert.equal((await closed)[0],0)
  console.log('Invalid commands and server shutdown passed')
 }finally{
  bridge.stop()
  if(browser)await browser.close()
  if(server.listening)server.close()
 }
})().catch(error=>{console.error(error);process.exitCode=1})
