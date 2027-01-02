import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {createRequire} from 'node:module'
import {mkdtemp,rm,readdir,readFile} from 'node:fs/promises'
import {existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import WebTorrent from '../streaming/node_modules/webtorrent/index.js'
import {createPlaybackCache} from '../streaming/playback-cache.mjs'
import {createMultiProvider} from '../streaming/multi-provider.cjs'
import {createPlayer,prepareTorrent} from '../player-process.cjs'
import {createDekoyServer} from '../serve.cjs'

const {chromium}=createRequire(import.meta.url)('playwright-core')
test('native partial resume across a new player service and page',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'dekoy-resume-'))
 const build=resolve('native/DekoyPlayer/build')
 const main=join(dir,'Local.E892.mp4')
 const seeder=new WebTorrent({tracker:false,dht:false,lsd:false,utp:false,natUpnp:false,natPmp:false,
  torrentPort:{host:'127.0.0.1',port:0}})
 let server,player,browser,port=0,cache,token
 let app
 async function shutdown(){
  if(app&&app.exitCode===null){
   const exit=once(app,'exit')
   execFileSync('powershell.exe',['-NoProfile','-Command','(Get-Process -Id '+app.pid+').CloseMainWindow()'],{windowsHide:true})
   const timer=setTimeout(()=>app.kill(),10000)
   const [code]=await exit
   clearTimeout(timer)
   assert.equal(code,0)
  }
  if(server?.listening){
   server.closeAllConnections()
   await new Promise(done=>server.close(done))
  }
 }
 t.after(async()=>{
  await browser?.close()
  player?.stop()
  await shutdown()
  await new Promise(done=>seeder.destroy(done))
  await rm(dir,{recursive:true,force:true,maxRetries:5})
 })
 const clip=process.env.DEKOY_TEST_LOCAL_CLIP
 const input=clip?['-stream_loop','-1','-i',resolve(clip),'-an']:['-f','lavfi','-i','testsrc2=size=640x360:rate=24']
 execFileSync(join(build,'ffmpeg/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe'),
  ['-v','error',...input,'-t','110','-c:v','libx264',
   '-g','24','-preset','ultrafast','-movflags','+faststart',main],{windowsHide:true})
 const seed=seeder.seed(main,{private:true,announce:[],pieceLength:65536})
 await once(seed,'seed')
 const requests=[],seeks=[]
 seed.on('wire',wire=>wire.on('request',i=>requests.push(i)))
 let offline=false
 const discovery=createMultiProvider({nyaa:{discover:async()=>{
  if(offline)throw Object.assign(Error('Offline fixture'),{status:503})
  return {anime:{},episode:892,releases:[{id:1,name:seed.name,infoHash:seed.infoHash}]}
 }}})
 async function start(){
  if(process.env.DEKOY_EMBEDDED_TEST==='1'){
   port=4180
   const origin='http://127.0.0.1:'+port
   assert(!await fetch(origin).catch(()=>null),'Close the desktop instance before testing')
   const marker=join(dir,crypto.randomUUID())
   app=spawn(resolve('DEKOY.exe'),[],{env:{...process.env,LOCALAPPDATA:dir,
    WEBVIEW2_USER_DATA_FOLDER:join(dir,'webview'),NODE_OPTIONS:'--require=./tests/torrent-fixture.cjs',
    DEKOY_SWARM_FIXTURE:JSON.stringify({name:seed.name,infoHash:seed.infoHash,port:seeder.address().port,
     root:join(dir,'temp'),cacheDir:join(dir,'persistent'),marker})}})
   for(let i=0;i<120;i++){
    assert.equal(app.exitCode,null)
    if(existsSync(marker)&&await fetch(origin).catch(()=>null))break
    await wait(100)
   }
   assert(existsSync(marker),'Private fixture unavailable')
   t.diagnostic('DEKOY desktop PID '+app.pid)
   cache={usage:async()=>(await post('playback-cache',{clear:false,limit:5,other:0})).bytes}
   return
  }
  cache=createPlaybackCache(join(dir,'persistent'))
  player=createPlayer(()=>spawn(join(build,'bin/DekoyPlayer.exe'),['--bridge-source-test'],{windowsHide:true}),
   undefined,discovery,(provider,value,signal,opts)=>prepareTorrent(provider,value,signal,{...opts,
    engineOptions:{...opts.engineOptions,root:join(dir,'temp'),discovery:false,downloadLimit:1200000},
    selectionOptions:{sampleMs:450,peersFor:()=>['127.0.0.1:'+seeder.address().port]}}),{playbackCache:cache})
  server=createDekoyServer(player)
  server.listen(port,'127.0.0.1')
  await once(server,'listening')
  port=server.address().port
 }
 await start()
 const origin='http://127.0.0.1:'+port
 browser=await chromium.launch({channel:'msedge'})
 const page=await browser.newPage({reducedMotion:'reduce'})
 await page.route('https://**/*',r=>r.abort())
 page.on('request',req=>{
  if(req.url()!==origin+'/player')return
  const {action,value}=req.postDataJSON()
  if(action.startsWith('torrent'))token=req.headers()['x-dekoy-session']
  if(action==='seek')seeks.push(value)
 })
 async function post(action,value){
  const response=await fetch(origin+'/player',{method:'POST',headers:{origin,'content-type':'application/json',
   'x-dekoy-session':token},body:JSON.stringify({v:1,action,value})})
  assert.equal(response.status,200)
  return response.json()
 }
 async function play(resuming=false){
  token=null
  await page.goto(origin)
  if(process.env.DEKOY_EMBEDDED_TEST==='1' && process.env.DEKOY_TEST_CINEMA==='1'){
   await page.click('#db-settings')
   await page.click('.studio-side [data-page="1"]')
   await page.evaluate(()=>Preferences.ready())
   const hdr=page.locator('#idhdr')
   if(resuming){
    assert(await hdr.isChecked(),'Cinematic HDR was lost on restart')
    assert.equal(await page.locator('#idanime').inputValue(),'Balanced')
   }else{
    await hdr.setChecked(true)
    await page.selectOption('#idanime','Balanced')
    await page.evaluate(()=>Preferences.ready())
   }
   assert.match(await readFile(join(dir,'Dekoy','video.ini'),'utf8'),/^HDR\s*=\s*3\s*$/im)
   await page.reload()
  }
  await page.evaluate(()=>showEpisodes(0,true))
  await page.locator('[data-watch="0-892"]').click()
  await page.locator('.episode-playback [role=status]').filter({hasText:'Playing ·'}).waitFor({timeout:20000})
 }
 async function stop(){
  await page.locator('.source-stop').click()
  await page.locator('.source-stop').waitFor({state:'hidden'})
  assert.deepEqual(await readdir(join(dir,'temp')),[])
 }
 await play()
 if(app&&process.env.DEKOY_TEST_PIP==='1'){
  const before=await post('state')
  execFileSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File','tests/pip-window.ps1',String(app.pid)],{windowsHide:true})
  const after=await post('state')
  assert(after.position>before.position,'Playback must advance during PiP')
  t.diagnostic('PiP and restore on same HWND, playback '+before.position+' -> '+after.position)
 }
 if(clip){
  await wait(4500)
  const first=await post('state')
  assert(first.position>3,'Motion clip did not advance')
  t.diagnostic('Motion playback reached '+first.position+' seconds')
 }
 await post('seek',51.25)
 await page.waitForFunction(()=>JSON.parse(localStorage.getItem('dekoy:progress:21'))?.episodes[892]?.position>51)
 await stop()
 const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('dekoy:progress:21')).episodes[892].position)
 await page.goto('about:blank')
 await shutdown()
 const cached=new Set((await readdir(join(dir,'persistent',seed.infoHash))).filter(n=>n.endsWith('.piece')).map(n=>parseInt(n)))
 assert(cached.size>0&&cached.size<seed.pieces.length)
 offline=true
 requests.length=0
 await start()
 await play(true)
 for(let i=0;i<100&&(!seeks.length||(await post('state')).position<saved-.1);i++)await wait(100)
 const state=await post('state')
 assert.equal(seeks[0],saved)
 assert(Math.abs(state.position-saved)<2)
 assert(!requests.some(i=>cached.has(i)))
 t.diagnostic(JSON.stringify({saved,seek:seeks[0],position:state.position,cached:cached.size,missingRequested:new Set(requests).size}))
 await stop()
 assert((await cache.usage())>0)
 await page.reload()
 await page.click('#db-settings')
 await page.click('.studio-side [data-page="9"]')
 const row=page.locator('#usage .key').filter({hasText:'Smart Stream'})
 assert.match(await row.innerText(),/MB/)
 await page.click('#usage .act')
 await row.filter({hasText:'0 KB'}).waitFor({timeout:5000})
 assert.equal(await cache.usage(),0)
 assert((await page.evaluate(()=>JSON.parse(localStorage.getItem('dekoy:progress:21')).episodes[892].position))>50)
})
