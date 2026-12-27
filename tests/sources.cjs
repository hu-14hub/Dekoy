const assert=require('node:assert/strict')
const fs=require('node:fs')
const http=require('node:http')
const path=require('node:path')
const {once}=require('node:events')
const {spawn,execFileSync}=require('node:child_process')
const {chromium}=require('playwright-core')
const {createResolver}=require('../media-sources.cjs')
const {createPlayer}=require('../player-process.cjs')
const {createDekoyServer}=require('../serve.cjs')
const build=path.resolve(__dirname,'../native/DekoyPlayer/build')
const exe=path.join(build,'bin/DekoyPlayer.exe')
const ffmpeg=path.join(build,'ffmpeg/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe')
const root=path.join(build,'source-tests')
const config=path.join(root,'sources.json')
const library=path.join(root,'動画')
const folder=path.join(library,'21')
const listen=async server=>{
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 return 'http://127.0.0.1:'+server.address().port
}
async function test(){
 fs.mkdirSync(folder,{recursive:true})
 const video=path.join(folder,'892.mp4')
 const make=(...args)=>execFileSync(ffmpeg,['-nostdin','-v','error','-y',...args],{cwd:root,windowsHide:true})
 make('-f','lavfi','-i','testsrc2=size=640x360:rate=24','-f','lavfi','-i','sine=frequency=440','-t','6','-c:v','libx264','-g','24','-preset','ultrafast','-c:a','aac','-movflags','faststart',video)
 make('-i',video,'-c','copy',path.join(folder,'893.mkv'))
 make('-i',video,'-c','copy','-f','hls','-hls_time','1','-hls_list_size','0','index.m3u8')
 make('-i',video,'-c','copy','-f','dash','-seg_duration','1','index.mpd')
 let browser,server,child
 const requests=[]
 const media=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://127.0.0.1')
  requests.push(url.pathname)
  const name=url.pathname.slice(1)
  const mime={'.m3u8':'application/vnd.apple.mpegurl','.ts':'video/mp2t','.mpd':'application/dash+xml','.m4s':'video/mp4','.mp4':'video/mp4'}
  const ext=path.extname(name)
  if(!mime[ext]||!/^[\w.-]+$/.test(name)||(['.m3u8','.mp4','.mpd'].includes(ext)&&url.search!=='?key=test-private'))
   return res.writeHead(403).end()
  const file=name==='video.mp4'?video:path.join(root,name)
  if(!fs.existsSync(file))return res.writeHead(404).end()
  res.writeHead(200,{'Content-Type':mime[ext],'Content-Length':fs.statSync(file).size})
  fs.createReadStream(file).pipe(res)
 })
 const resolve=createResolver({library,config})
 const bridge=createPlayer(resolved=>{
  assert(resolved)
  return child=spawn(exe,['--bridge-source-test'],{windowsHide:true})
 },resolve)
 try{
  const base=await listen(media)
  const source=(name,label)=>({label,url:base+'/'+name+'?key=test-private'})
  const data={
   '21:892':[source('video.mp4','Direct 360p'),source('index.m3u8','HLS'),source('index.mpd','DASH'),source('missing.mp4','Unavailable')],
   '21:894':[{url:'https://example.org/video.mp4',expiresAt:'2000-01-01T00:00:00Z'}],
   '21:895':[{url:'file:///test.mp4'},{url:'http://example.org/test.mp4'}],
   '21:896':[source('video.mp4','Short-lived')],
   '21:897':[{file:path.join(folder,'893.mkv'),label:'Custom MKV'}]
  }
  const save=()=>fs.writeFileSync(config,JSON.stringify(data))
  save()
  server=createDekoyServer(bridge)
  const origin=await listen(server)
  const token=crypto.randomUUID()
  const post=(action,episode,extra={})=>fetch(origin+'/player',{method:'POST',headers:{
   'Content-Type':'application/json',Origin:origin,'X-Dekoy-Session':token},
   body:JSON.stringify({v:1,action,value:{aniId:21,episode,...extra}})})
  const sources=async n=>(await (await post('sources',n)).json()).sources
  assert.equal((await sources(895)).length,0)
  assert.equal((await sources(897))[0].label,'Custom MKV')
  assert.equal((await post('sources',892,{url:'https://example.org'})).status,400)
  const catalog=await sources(892)
  assert.equal(catalog.length,5)
  assert(!JSON.stringify(catalog).includes('test-private'))
  assert.equal((await post('play',893,{source:catalog[0].id})).status,410)
  const old=(await sources(896))[0].id
  data['21:896'][0].expiresAt='2001-01-01'
  save()
  assert.equal((await post('play',896,{source:old})).status,410)
  assert(!child)
  console.log('Private resolution, local mapping, mismatched and expired sources passed')
  browser=await chromium.launch({channel:'msedge'})
  const page=await browser.newPage({reducedMotion:'reduce'})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('https://**/*',r=>r.abort())
  page.setDefaultTimeout(12000)
  await page.goto(origin)
  await page.click('#hero .ts-button')
  const panel=page.locator('.episode-playback')
  const button=panel.locator('[data-play]')
  const select=panel.locator('select')
  const wait=text=>button.filter({hasText:text}).waitFor()
  const stop=()=>panel.locator('.source-stop').click()
  await wait('Play S21 E1')
  assert.equal(await select.locator('option').count(),8)
  assert.equal(await select.locator('option[value=reanime]').count(),1)
  assert.equal(await select.locator('option[value=torrent]').count(),1)
  const start=async label=>{
   if(label)await select.selectOption({label})
   if(await panel.locator('.restart').isVisible())await panel.locator('.restart').click()
   else await button.click()
   await wait('Pause')
   await panel.locator('[role=status]').filter({hasText:/0:0[1-5]/}).waitFor()
   console.log('Native playback clock advanced:',label||'Local file')
  }
  await start()
  await button.click()
  await wait('Resume')
  await button.click()
  await wait('Pause')
  await stop()
  await wait('Resume S21 E1')
  for(const label of ['Direct 360p','HLS','DASH']){
   await start(label)
   await stop()
   await wait(/(Play|Resume) S21 E1/)
  }
  assert(requests.some(r=>r.endsWith('.ts'))&&requests.some(r=>r.endsWith('.m4s')))
  await select.selectOption({label:'Unavailable'})
  await button.click()
  await panel.getByText(/Cannot play/).waitFor()
  assert(!(await panel.innerText()).includes('test-private'))
  await page.locator('.episode-list li button').nth(0).press('ArrowRight')
  await wait('Play S21 E2')
  await start('Local MKV')
  await stop()
  await wait('Resume S21 E2')
  await page.locator('.episode-list li button').nth(1).press('ArrowRight')
  await select.selectOption('picker')
  await wait('Choose local file')
  await panel.getByText(/expired/).waitFor()
  data['21:894']=[source('video.mp4','Refreshed')]
  save()
  await panel.locator('.source-refresh').click()
  await wait('Play S21 E3')
  assert.equal(await select.locator('option').first().innerText(),'Refreshed')
  await page.setViewportSize({width:390,height:844})
  assert(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth))
  await page.keyboard.press('Escape')
  await page.evaluate(()=>showEpisodes(8))
  await select.selectOption('picker')
  await wait('Choose local file')
  await page.keyboard.press('Escape')
  assert.deepEqual(errors,[])
  console.log('Selection, controls, failure handling and missing-source fallback passed')
 }finally{
  bridge.stop()
  if(browser)await browser.close()
  server?.close()
  media.close()
  media.closeAllConnections()
 }
}
test().catch(error=>{console.error(error);process.exitCode=1})
