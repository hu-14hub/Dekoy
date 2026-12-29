const assert=require('node:assert/strict')
const {chromium}=require('playwright-core')
const {spawn,execFileSync}=require('node:child_process')
const {once}=require('node:events')
const path=require('node:path')
const fs=require('node:fs')
const {createDekoyServer}=require('../serve.cjs')
const {createResolver}=require('../media-sources.cjs')
const {createPlayer}=require('../player-process.cjs')
const build=path.resolve(__dirname,'../native/DekoyPlayer/build')
const library=path.join(build,'cue-tests')
const folder=path.join(library,'21')
const live=process.argv.includes('--live')
fs.mkdirSync(folder,{recursive:true})
// Match the episode duration without using any footage from the show.
for(const [name,duration] of [['892.mp4',1440],['894.mp4',15]]){
 execFileSync(path.join(build,'ffmpeg/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe'),
  ['-nostdin','-v','error','-y','-f','lavfi','-i','testsrc2=size=160x90:rate=6','-t',String(duration),
   '-c:v','libx264','-preset','ultrafast','-g','6',path.join(folder,name)],{windowsHide:true})
}
fs.copyFileSync(path.join(build,'controls.mkv'),path.join(folder,'893.mkv'))
;(async()=>{
 let browser
 const bridge=createPlayer(()=>spawn(path.join(build,'bin/DekoyPlayer.exe'),['--bridge-source-test'],{windowsHide:true}),
  createResolver({library,config:path.join(library,'none.json')}))
 const server=createDekoyServer(bridge)
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 try{
  const origin='http://127.0.0.1:'+server.address().port
  browser=await chromium.launch({channel:'msedge'})
  const p=await browser.newPage({reducedMotion:'reduce'})
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.setDefaultTimeout(16000)
  await p.route('https://**/*',r=>{
   const url=new URL(r.request().url())
   if(url.host==='api.ani.zip'||url.host==='api.aniskip.com'){
    if(live)return r.continue()
    if(url.host==='api.ani.zip')return r.fulfill({json:{mappings:{anilist_id:21,mal_id:21}}})
    return r.fulfill({json:{found:true,results:[
     {skipType:'op',episodeLength:1440,interval:{startTime:11,endTime:131.119}},
     {skipType:'ed',episodeLength:1440,interval:{startTime:1393,endTime:1430}},
     {skipType:'ed',episodeLength:1440,interval:{startTime:-20,endTime:0}}]}})
   }
   return r.abort()
  })
  await p.goto(origin)
  const panel=p.locator('.episode-playback')
  const button=panel.locator('[data-play]')
  const skip=panel.locator('.skip'),cancel=panel.locator('.countdown')
  const wait=name=>panel.getByRole('button',{name}).and(button).waitFor()
  const status=text=>panel.locator('[role=status]').filter({hasText:text}).waitFor()
  let token
  p.on('request',req=>{
   if(req.url()===origin+'/player'&&['play','prepare'].includes(req.postDataJSON().action))token=req.headers()['x-dekoy-session']
  })
  const command=(action,value)=>p.evaluate(async({token,action,value})=>{
   const r=await fetch('/player',{method:'POST',headers:{'Content-Type':'application/json','X-Dekoy-Session':token},
     body:JSON.stringify({v:1,action,value})})
   return {code:r.status,data:await r.json()}
  },{token,action,value})
  const seek=async t=>assert.equal((await command('seek',t)).code,200)
  await p.click('#hero .ts-button')
  await wait('Play S21 E1')
  await button.click()
  await wait('Pause')
  await button.click()
  await wait('Resume')
  assert.equal((await command('timing',{kind:'intro',start:9,end:4})).code,400)
  const timings=await p.evaluate(()=>EpisodeSource.timings(21,892,1440))
  assert.deepEqual(await p.evaluate(()=>EpisodeSource.timings(21,892,1100)),[])
  for(const kind of ['intro','outro']){
   const cue=timings.find(c=>c.kind===kind)
   assert(cue)
   await seek(cue.start+1)
   await skip.filter({hasText:kind==='intro'?'Skip Intro':'Skip Outro'}).waitFor()
   await skip.click()
   await skip.waitFor({state:'hidden'})
   const {data}=await command('state')
   assert(Math.abs(data.position-cue.end)<.5)
   console.log(kind,'skipped to',data.position)
  }
  await seek(1436)
  await cancel.waitFor()
  const frozen=await cancel.innerText()
  await new Promise(resolve=>setTimeout(resolve,1200))
  assert.equal(await cancel.innerText(),frozen)
  await seek(300)
  await cancel.waitFor({state:'hidden'})
  await seek(1437)
  await cancel.click()
  await cancel.waitFor({state:'hidden'})
  await button.click()
  await wait('Play S21 E1')
  assert(await p.evaluate(()=>WatchHistory.entry(0,892).done))
  assert.equal(await panel.locator('input[type=checkbox]:visible').count(),0)
  console.log('Countdown pause, backward seek, cancellation and watched state passed')
  // Select the next local fixture without triggering one-click streaming.
  await p.locator('[data-watch="0-892"]').press('ArrowRight')
  await wait('Next Up • S21 E2')
  await button.click()
  await skip.filter({hasText:'Skip Intro'}).waitFor()
  await skip.click()
  await status(/893 · 0:0[56]/)
  await seek(25)
  await skip.filter({hasText:'Skip Outro'}).waitFor()
  await skip.click()
  await status(/893 · 0:2[89]/)
  await cancel.waitFor()
  await status(/894 · 0:0[12]/)
  await seek(12)
  await status(/894 · 0:1[23]/)
  assert(!await skip.isVisible()&&!await cancel.isVisible())
  await panel.locator('.source-stop').click()
  await wait('Resume S21 E3')
  assert.deepEqual(errors,[])
  console.log('Chapters, epilogue, autoplay, absent timing and unavailable next source passed')
 }finally{
  bridge.stop()
  if(browser)await browser.close()
  server.close()
 }
})().catch(e=>{console.error(e);process.exitCode=1})
