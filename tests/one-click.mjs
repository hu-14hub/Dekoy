import test from 'node:test'
import assert from 'node:assert/strict'
import {setTimeout as wait} from 'node:timers/promises'
import {once} from 'node:events'
import {execFileSync,spawn} from 'node:child_process'
import {mkdtemp,readdir,rmdir,unlink,writeFile,copyFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {createRequire} from 'node:module'
import WebTorrent from '../streaming/node_modules/webtorrent/index.js'
import {createClient} from '../streaming/tsukihime-client.cjs'
import {createMultiProvider} from '../streaming/multi-provider.cjs'
import {createDiscovery} from '../streaming/release-discovery.cjs'
import {createPlayer,prepareTorrent} from '../player-process.cjs'
import {createDekoyServer} from '../serve.cjs'

const {chromium}=createRequire(import.meta.url)('playwright-core')
const build=resolve('native/DekoyPlayer/build')
test('episode activation, native rejection, automatic retry and stop',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'dekoy-click-'))
 const root=join(dir,'cache')
 const bad=join(dir,'Broken.E892.1080p.H264.mp4'),good=join(dir,'Test.E892.360p.H264.mp4')
 const alternate=join(dir,'Alternative.E892.240p.H264.mp4')
 const seeder=new WebTorrent({tracker:false,dht:false,lsd:false,utp:false,natUpnp:false,natPmp:false,
  torrentPort:{host:'127.0.0.1',port:0}})
 let server,bridge,browser
 t.after(async()=>{
  await browser?.close()
  bridge?.stop()
  server?.close()
  await new Promise(r=>seeder.destroy(r))
  for(const file of [bad,good,alternate])await unlink(file).catch(()=>{})
  await rmdir(root).catch(()=>{})
  await rmdir(dir)
 })
 const broken=Buffer.alloc(256*1024)
 broken.write('ftyp',4)
 await writeFile(bad,broken)
 execFileSync(join(build,'ffmpeg/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe'),
  ['-v','error','-f','lavfi','-i','testsrc2=size=640x360:rate=24','-t','100','-c:v','libx264',
   '-g','24','-preset','ultrafast','-movflags','+faststart',good],{windowsHide:true})
 await copyFile(good,alternate)
 const results=[]
 for(const file of [bad,good,alternate]){
  const seed=seeder.seed(file,{private:true,announce:[],pieceLength:65536})
  await once(seed,'seed')
  results.push({id:results.length+1,btih:seed.infoHash,episode_no:892,name:seed.name,is_adult:0,state:'completed'})
 }
 const urls=[],attempts=[],errors=[]
 const anime={id:111,anilist:21,title:'ONE PIECE'}
 // Only the HTTP provider response is substituted. A real TCP peer serves all three files.
 const tsukihime=createDiscovery(createClient({request:async url=>{
  urls.push(url)
  if(url.endsWith('/anilist/21'))return Response.json(anime)
  if(url.includes('/episodes/893?'))return Response.json({anime,error:false,start:0,total:0,
   episode:{anime_id:111,episode_num:893},results:[]})
  return Response.json({anime,error:false,start:0,total:2,episode:{anime_id:111,episode_num:892},results:[results[0],results[2]]})
 }}))
 // The middle release is only on AnimeTosho. Force the player to cross
 // providers after a native rejection and again after an interrupted transfer.
 const animetosho={discover:async({aniId,episode})=>{
  const releases=episode===892?[{id:1,name:results[1].name,infoHash:results[1].btih}]:[]
  return {anime:{aniId},episode,releases,scanned:releases.length,truncated:false}
 }}
 const discovery=createMultiProvider({tsukihime,animetosho})
 let launches=0
 bridge=createPlayer(()=>{
  launches++
  return spawn(join(build,'bin/DekoyPlayer.exe'),['--bridge-source-test'],{windowsHide:true})
 },undefined,discovery,async(provider,value,signal,options)=>{
  assert.deepEqual(options.enabled,['tsukihime','animetosho'])
  const stream=await prepareTorrent(provider,value,signal,{...options,
   engineOptions:{root,discovery:false,downloadLimit:1024*1024},
   selectionOptions:{peersFor:()=>['127.0.0.1:'+seeder.address().port],sampleMs:450,maxCandidates:1}})
  const initial=stream.stats()
  assert(initial.buffered>=stream.initialTarget)
  t.diagnostic('Verified startup bytes '+initial.buffered+' / target '+stream.initialTarget)
  attempts.push(stream)
  return stream
 })
 server=createDekoyServer(bridge)
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 browser=await chromium.launch({channel:'msedge'})
 const page=await browser.newPage({reducedMotion:'reduce'})
 page.on('pageerror',e=>errors.push(e.message))
 await page.route('https://**/*',r=>r.abort())
 const origin='http://127.0.0.1:'+server.address().port
 let token
 page.on('request',req=>{
  if(req.url()===origin+'/player'&&req.postDataJSON()?.action==='torrent')token=req.headers()['x-dekoy-session']
 })
 async function command(action,value){
  const response=await fetch(origin+'/player',{method:'POST',headers:{origin,'content-type':'application/json',
   'x-dekoy-session':token},body:JSON.stringify({v:1,action,value})})
  assert.equal(response.status,200)
  return response.json()
 }
 await page.goto(origin)
 await page.evaluate(()=>showEpisodes(0,true))
 await page.click('.episode-playback [data-play]:enabled',{button:'right'})
 await page.click('.provider-toggle')
 for(const id of ['nyaa','nekobt'])await page.locator('.provider-options input[value='+id+']').uncheck()
 await page.getByText('Done',{exact:true}).click()
 await page.keyboard.press('Escape')
 const tile=page.locator('[data-watch="0-892"]')
 const status=page.locator('.episode-playback [role=status]')
 const play=page.locator('.episode-playback [data-play]:enabled')
 const stop=page.locator('.source-stop')
 await tile.press('ArrowRight')
 await page.locator('[data-watch="0-893"]').press('ArrowLeft')
 assert.equal(urls.length,0)
 await tile.click()
 await play.click()
 await status.filter({hasText:'Finding best release'}).waitFor()
 const progress=page.getByRole('progressbar',{name:'Startup buffer'})
 await progress.waitFor()
 assert.equal(await progress.getAttribute('aria-valuenow'),null)
 await tile.press('Enter')
 await status.filter({hasText:'Connecting to peers'}).waitFor()
 await status.filter({hasText:'Buffering'}).waitFor()
 await page.locator('.stream-track[aria-valuenow]').waitFor()
 assert.match(await page.locator('.stream-meter span').innerText(),/% buffered/)
 assert.match(await status.getAttribute('title'),/peers.*KiB\/s/)
 if(process.env.DEKOY_CAPTURE)await page.screenshot({path:process.env.DEKOY_CAPTURE})
 await status.filter({hasText:'Playing · 0:01'}).waitFor()
 assert(!await progress.isVisible())
 assert.match(await page.locator('.stream-meter span').innerText(),/AnimeTosho.*peers?.*iB\/s.*% downloaded/)
 assert.equal(launches,2)
 assert.equal(urls.length,2)
 assert.match(urls[1],/episodes\/892/)
 assert.equal(attempts[0].resolution,1080)
 assert.equal(attempts[0].providerMask,1)
 assert.equal(attempts[1].providerMask,2)
 assert.match(await status.getAttribute('title'),/AnimeTosho/)
 const {downloaded,length,peers}=attempts[1].stats()
 assert(peers>0&&downloaded<length)
 t.diagnostic(JSON.stringify({launches,downloaded,length,peers}))
 // Break the live transfer after progress has been saved. The third release
 // must resume the selected episode without another click or discovery call.
 await status.filter({hasText:'Playing · 0:03'}).waitFor()
 const start=performance.now()
 await new Promise((resolve,reject)=>seeder.remove(results[1].btih,err=>err?reject(err):resolve()))
 const stopped=await attempts[1].session.done
 assert.match(stopped.reason.message,/stalled/)
 assert(!stopped.cleanupError)
 await status.filter({hasText:'Trying another release'}).waitFor()
 const checkpoint=await page.evaluate(()=>JSON.parse(localStorage.getItem('dekoy:progress:21')).episodes[892].position)
 assert(checkpoint>0)
 await status.filter({hasText:'Playing ·'}).waitFor()
 await page.waitForFunction(pos=>{
  const text=document.querySelector('.episode-playback [role=status]').textContent
  const time=text.match(/Playing · (\d+):(\d+)/)
  return time&&Number(time[1])*60+Number(time[2])>=pos
 },Math.floor(checkpoint),{timeout:6000})
 const resumed=await command('state')
 t.diagnostic(JSON.stringify({checkpoint,resumed:resumed.position}))
 assert(Math.abs(resumed.position-checkpoint)<3)
 t.diagnostic('Peer disconnect to recovery '+Math.round(performance.now()-start)+' ms')
 assert.equal(launches,3)
 assert.equal(attempts[2].resolution,240)
 assert.equal(urls.length,2)
 assert.equal(attempts[2].providerMask,1)
 t.diagnostic('Active transfer replaced by a third distinct torrent')
 for(const position of [78,12]){
  const seekStart=performance.now()
  await command('seek',position)
  let state
  do{
   await wait(100)
   state=await command('state')
   assert(performance.now()-seekStart<12000,'Seek timeout')
  }while(!(state.position>=position+0.3&&state.position<position+5))
  assert(state.transfer.downloaded<state.transfer.length)
  t.diagnostic(JSON.stringify({position:state.position,seekMs:Math.round(performance.now()-seekStart),...state.transfer}))
 }
 await stop.click()
 await stop.waitFor({state:'hidden'})
 assert.deepEqual(await readdir(root),[])
 for(const stream of attempts){
  assert(!(await stream.session.done).cleanupError)
  await assert.rejects(fetch(stream.url))
 }
 await tile.press('ArrowRight')
 await page.locator('[data-watch="0-893"]').press('Enter')
 await play.click()
 await status.filter({hasText:'No playable source found'}).waitFor()
 await page.locator('.source-details').click()
 await page.locator('#source-reasons:popover-open').waitFor()
 await page.keyboard.press('Escape')
 await tile.click()
 await tile.press('Enter')
 await play.click()
 await stop.click()
 await stop.waitFor({state:'hidden'})
 assert.deepEqual(await readdir(root),[])
 assert.deepEqual(errors,[])
})
