import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {join,resolve} from 'node:path'
import {mkdtemp,copyFile,rm,readdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {setTimeout as wait} from 'node:timers/promises'
import WebTorrent from '../streaming/node_modules/webtorrent/index.js'
import {createPlayer,prepareTorrent} from '../player-process.cjs'
import {createMultiProvider} from '../streaming/multi-provider.cjs'
import {createPlaybackCache} from '../streaming/playback-cache.mjs'
import {bufferTarget,lookAheadBytes} from '../streaming/stream-server.mjs'
import {scoreRelease} from '../streaming/release-score.mjs'

test('buffer, look-ahead and sustainable bitrate follow available bandwidth',()=>{
 const rate=500000
 const size=rate*1200
 const target=speed=>bufferTarget({size,duration:1200,remaining:size,speed})
 assert.equal(target(rate*3),rate*2)
 assert.equal(target(rate*.6),rate*10)
 assert.equal(lookAheadBytes(rate,rate*.7),rate*30)
 assert.equal(lookAheadBytes(rate,rate*3),rate*90)
 const live={verifiedBps:rate*4,postHeaderBps:rate*2}
 const prefs={durationSeconds:1200,rateLimit:rate*1.5}
 assert.equal(scoreRelease({bytes:size},live,prefs).headroom,1.5)
 assert.equal(scoreRelease({bytes:size*2},live,prefs).headroom,.75)
})

test('two private episodes reuse a held prefix and clean up on stop',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'dekoy-next-'))
 const cache=join(dir,'sessions'),build=resolve('native/DekoyPlayer/build')
 const localPeer=()=>new WebTorrent({tracker:false,dht:false,lsd:false,utp:false,natUpnp:false,natPmp:false,
  torrentPort:{host:'127.0.0.1',port:0}})
 const seeder=localPeer(),backup=localPeer()
 const releases=[],streams=[]
 let child,server,player
 t.after(async()=>{
  player?.stop()
  child?.kill()
  server?.close()
  await Promise.all(streams.map(s=>s.close()))
  await new Promise(done=>seeder.destroy(done))
  await new Promise(done=>backup.destroy(done))
  await rm(dir,{recursive:true,force:true,maxRetries:5})
 })
 const first=join(dir,'Demo.S01E01.mp4'),second=join(dir,'Demo.S01E02.mp4')
 execFileSync(join(build,'ffmpeg/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe'),
  ['-nostdin','-v','error','-f','lavfi','-i','testsrc2=size=480x270:rate=24','-t','45',
   '-c:v','libx264','-preset','ultrafast','-movflags','+faststart',first],{windowsHide:true})
 await copyFile(first,second)
 for(const file of [first,second]){
  const seed=seeder.seed(file,{private:true,announce:[],pieceLength:65536})
  await once(seed,'seed')
  releases.push({name:seed.name,infoHash:seed.infoHash})
 }
 const alternate=join(dir,'Alternate.S01E02.mp4')
 await copyFile(first,alternate)
 const alt=backup.seed(alternate,{private:true,announce:[],pieceLength:65536})
 await once(alt,'seed')
 const filmPath=join(dir,'Local Film (2016) FLAC 2.0.mp4')
 await copyFile(first,filmPath)
 const film=seeder.seed(filmPath,{private:true,announce:[],pieceLength:65536})
 await once(film,'seed')
 const movies=createMultiProvider({tsukihime:{discover:async()=>({anime:{movie:false},
  releases:[{id:1,name:film.name,infoHash:film.infoHash}]})}})
 const discovery={discover:async(value,options)=>value.aniId===20954?movies.discover(value,options):
  {episode:value.episode,anime:{},releases:value.episode===1?[releases[0]]:
   [releases[1],{name:alt.name,infoHash:alt.infoHash}]}}
 const persistent=createPlaybackCache(join(dir,'verified'))
 player=createPlayer(()=>child=spawn(join(build,'bin/DekoyPlayer.exe'),['--bridge-source-test'],{windowsHide:true}),
  undefined,discovery,async(provider,value,signal,options)=>{
   const stream=await prepareTorrent(provider,value,signal,{...options,durationSeconds:45,
    engineOptions:{...options.engineOptions,root:cache,discovery:false,downloadLimit:2000000},
    selectionOptions:{...options.selectionOptions,sampleMs:400,
     peersFor:r=>['127.0.0.1:'+(r.infoHash===alt.infoHash?backup:seeder).address().port]}})
   streams.push(stream)
   return stream
  },{playbackCache:persistent})
 server=createServer(player.handle)
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 const origin='http://127.0.0.1:'+server.address().port
 let token=crypto.randomUUID()
 async function post(action,value){
  const res=await fetch(origin+'/player',{method:'POST',headers:{origin,'x-dekoy-session':token,
   'content-type':'application/json'},body:JSON.stringify({v:1,action,value})})
  const data=await res.json()
  assert.equal(res.status,200,JSON.stringify(data))
  return data
 }
 async function until(check){
  let state
  for(let i=0;i<350;i++){
   state=await post('state')
   if(check(state))return state
   if(state.state==='error')break
   await wait(100)
  }
  assert.fail(JSON.stringify(state))
 }
 const next={aniId:21,episode:2}
 await post('torrent',{aniId:20954,episode:1,stream:{height:0,cap:0,buffer:0,movie:true,minutes:130}})
 await until(s=>s.state==='playing'&&s.position>0)
 assert.equal(streams[0].session.infoHash,film.infoHash)
 await post('stop')
 await until(s=>s.state==='stopped')
 streams.length=0
 const start=()=>post('torrent',{aniId:21,episode:1})
 await start()
 await until(s=>s.state==='playing'&&s.position>0)
 await post('preload',next)
 await until(s=>s.transfer?.preload==='ready')
 await post('stop')
 await until(s=>s.state==='stopped')
 assert.deepEqual(await readdir(cache),[],'Stop also releases the held next episode')
 assert(await persistent.usage()>0)
 for(const stream of streams)assert(!(await stream.session.done).cleanupError)
 streams.length=0
 await start()
 await until(s=>s.state==='playing'&&s.position>0)
 assert.equal(streams.length,1)
 await post('preload',next)
 await until(s=>s.transfer?.preload==='ready')
 assert.equal(streams.length,2)
 const held=streams[1].stats()
 assert(held.buffered>=streams[1].initialTarget&&held.downloaded<held.length)
 await post('stop-next')
 await until(s=>s.state==='stopped')
 seeder.throttleUpload(8192)
 const previous=token
 token=crypto.randomUUID()
 await post('torrent',{...next,previous})
 await until(s=>s.state==='playing'&&s.position>.5)
 assert.equal(streams.length,2,'No second discovery or download for episode 2')
 // The current peer remains connected but can no longer sustain playback.
 let lastPosition=0
 const recovered=await until(s=>{
  if(s.attempt===1&&s.position)lastPosition=s.position
  return s.attempt===2&&s.restored&&s.position>=lastPosition-.5
 })
 assert(lastPosition>0&&recovered.position<lastPosition+2)
 assert.equal(streams[2].session.infoHash,alt.infoHash)
 t.diagnostic('Slow connected peer switched at '+lastPosition+'s, resumed at '+recovered.position+'s')
 await post('stop')
 await until(s=>s.state==='stopped')
 assert.deepEqual(await readdir(cache),[])
})
