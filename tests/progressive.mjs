import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {existsSync} from 'node:fs'
import {writeFile,mkdtemp,readdir,readFile,unlink,rmdir,copyFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {execFileSync,spawn} from 'node:child_process'
import {setTimeout as wait} from 'node:timers/promises'
import WebTorrent from '../streaming/node_modules/webtorrent/index.js'
import {byteRange,bufferTarget} from '../streaming/stream-server.mjs'
import {createPlayer,prepareTorrent} from '../player-process.cjs'
import {createDekoyServer} from '../serve.cjs'

const build=resolve('native/DekoyPlayer/build')
const exe=join(build,'bin/DekoyPlayer.exe')
const ffmpeg=join(build,'ffmpeg/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe')
test('range boundaries and adaptive buffer',()=>{
 for(const header of ['bytes=','bytes=2-1','bytes=-0','bytes=10-','bytes=1-2,4-6','bytes=1e9-'])
  assert.equal(byteRange(header,10),null)
 assert.deepEqual(byteRange('bytes=0-0',10),{start:0,end:0})
 assert.deepEqual(byteRange('bytes=-20',10),{start:0,end:9})
 assert.deepEqual(byteRange('bytes=5-100',10),{start:5,end:9})
 const base={size:100000000,duration:100,remaining:100000000,speed:500000}
 assert(bufferTarget(base)>bufferTarget({...base,speed:3000000}))
 assert(bufferTarget(base)>bufferTarget({...base,seek:true}))
})

for(const ext of ['mp4','mkv'])test('progressive native '+ext,async t=>{
 const desktop=process.env.DEKOY_EMBEDDED_TEST==='1'
 const mono=desktop&&process.env.DEKOY_MONO_TEST==='1'
 const dir=await mkdtemp(join(tmpdir(),'dekoy-mpv-'))
 const marker=join(dir,'ready')
 let app,profile
 const alternate=join(dir,"Backup.S01E02.360p.H264."+ext)
 const file=join(dir,'Test.S01E02.360p.H264.'+ext)
 const root=join(dir,'cache')
 const seeder=new WebTorrent({dht:false,tracker:false,lsd:false,utp:false,natUpnp:false,natPmp:false,
  torrentPort:{host:'127.0.0.1',port:0}})
 const engineOptions={root,discovery:false,downloadLimit:1024*1024}
 const english=join(dir,'english.srt')
 let stream,child,server,bridge
 t.after(async()=>{
  if(app&&app.exitCode===null){
   const exit=once(app,'exit')
   execFileSync('powershell.exe',['-NoProfile','-Command','(Get-Process -Id '+app.pid+').CloseMainWindow()'],{windowsHide:true})
   const timer=setTimeout(()=>app.kill(),8000)
   const [code]=await exit
   clearTimeout(timer)
   if(code!==0)t.diagnostic('Shell exited with '+code)
  }
  if(profile)await rm(profile,{recursive:true,force:true,maxRetries:6})
  if(existsSync(marker))await unlink(marker)
  bridge?.stop()
  if(child&&child.exitCode==null)child.kill()
  await stream?.close()
  server?.close()
  await new Promise(r=>seeder.destroy(r))
  if(existsSync(english))await unlink(english)
  if(existsSync(file))await unlink(file)
  if(existsSync(alternate))await unlink(alternate)
  if(existsSync(root)){
   assert.deepEqual(await readdir(root),[])
   await rmdir(root)
  }
  await rmdir(dir)
  if(app)assert.equal(app.exitCode,0)
 })
 await writeFile(english,'1\n00:00:00,000 --> 00:01:39,000\nHello\n')
 execFileSync(ffmpeg,['-nostdin','-v','error','-f','lavfi','-i','testsrc2=size=640x360:rate=24',
  '-i',english,'-f','srt','-i','pipe:0',...(mono?['-stream_loop','-1','-i',join(build,'Playback sample.mp4')]:[]),
  '-map','0:v','-map','1:s','-map','2:s',...(mono?['-map','3:a','-c:a','copy']:[]),
  '-metadata:s:s:0','language=eng','-metadata:s:s:1','language=ara','-disposition:s:0','default',
  '-disposition:s:1','0','-c:s',ext==='mp4'?'mov_text':'srt',
  '-t','100','-c:v','libx264','-g','24','-preset','ultrafast',...(ext==='mp4'?['-movflags','+faststart']:[]),file],{windowsHide:true,
   input:'1\n00:00:00,000 --> 00:01:39,000\nمرحبا\n'})
 const data=await readFile(file)
 const seed=seeder.seed(file,{private:true,announce:[],pieceLength:65536})
 await once(seed,'seed')
 const releases=[{id:1,name:seed.name,infoHash:seed.infoHash}]
 const prepare=async(_,value,signal)=>{
  const provider={discover:async()=>({episode:value.episode,anime:{},releases})}
  return stream=await prepareTorrent(provider,value,signal,{engineOptions,durationSeconds:100,
   selectionOptions:{peersFor:()=>['127.0.0.1:'+seeder.address().port],sampleMs:350}})
 }
 let origin
 if(desktop){
  origin='http://127.0.0.1:4180'
  assert(!await fetch(origin).catch(()=>null),'Close the running DEKOY shell before testing')
  profile=await mkdtemp(join(build,'desktop-torrent-'))
  await copyFile(file,alternate)
  const other=seeder.seed(alternate,{private:true,announce:[],pieceLength:65536})
  await once(other,'seed')
  assert.notEqual(other.infoHash,seed.infoHash)
  const backup={name:other.name,infoHash:other.infoHash}
  app=spawn(resolve('DEKOY.exe'),[],{env:{...process.env,
   LOCALAPPDATA:profile,WEBVIEW2_USER_DATA_FOLDER:profile,NODE_OPTIONS:'--require=./tests/torrent-fixture.cjs',
   DEKOY_SWARM_FIXTURE:JSON.stringify({backup,name:seed.name,infoHash:seed.infoHash,port:seeder.address().port,root,marker})}})
  for(let i=0;i<100;i++){
   assert.equal(app.exitCode,null)
   if(existsSync(marker)&&await fetch(origin).catch(()=>null))break
   await wait(100)
  }
  assert(existsSync(marker),'Fixture was not loaded by the desktop service')
  await wait(1000)
 }else{
  bridge=createPlayer(()=>child=spawn(exe,['--bridge-source-test'],{windowsHide:true}),undefined,undefined,prepare)
  server=createDekoyServer(bridge)
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  origin='http://127.0.0.1:'+server.address().port
 }
 const token=crypto.randomUUID()
 async function post(action,value,code=200){
  const res=await fetch(origin+'/player',{method:'POST',headers:{origin,'content-type':'application/json',
   'x-dekoy-session':token},body:JSON.stringify({v:1,action,value})})
  assert.equal(res.status,code)
  return res.json()
 }
 async function until(ok){
  let state
  for(let i=0;i<220;i++){
   state=await post('state')
   if(ok(state))return state
   if(state.state==='error')break
   await wait(100)
  }
  throw Error(JSON.stringify({state,stats:stream?.stats()}))
 }
 const value={aniId:21,episode:2}
 if(desktop&&ext==='mp4')value.providers=['nyaa','nekobt']
 for(const providers of [[],null,['nyaa','nyaa'],['unknown'],['constructor'],15]){
  await post('torrent',{...value,providers},400)
 }
 await post('torrent',{...value,url:'https://example.org'},400)
 const started=performance.now()
 assert.equal((await post('torrent',value)).state,'loading')
 await post('torrent',value,409)
 const first=await until(s=>s.state==='playing'&&s.position>=0.6)
 const startup=Math.round(performance.now()-started)
 assert.equal(first.transfer.arabic,'embedded')
 assert.deepEqual(first.transfer.arabicTrackIds,[2])
 assert.equal(first.subtitleId,2)
 assert.equal(first.transferUI,1)
 const initial=first.transfer
 assert(!JSON.stringify(first).includes('127.0.0.1'))
 if(desktop){
  assert.equal(first.providerUI,3)
  assert.equal(initial.provider,ext==='mp4'?'Nyaa':'TsukiHime + Nyaa + nekoBT + AniRena')
  assert.equal(initial.partial,true)
  assert.equal(initial.seeders,null)
  const modules=execFileSync('powershell.exe',['-NoProfile','-Command','(Get-Process -Id '+app.pid+').Modules.ModuleName'],{windowsHide:true}).toString()
  assert.match(modules,/libmpv-2.dll/i)
  t.diagnostic('MPV loaded in desktop PID '+app.pid)
 }
 t.diagnostic(JSON.stringify({first:first.position,duration:first.duration,...initial}))
 assert(initial.downloaded<data.length&&first.duration>95&&initial.peers>0)
 const forward=performance.now()
 await post('seek',78)
 const sought=await until(s=>s.position>=78.5)
 const forwardMs=Math.round(performance.now()-forward)
 const after=sought.transfer
 t.diagnostic(JSON.stringify({sought:sought.position,...after}))
 assert(after.requests>initial.requests&&after.downloaded<data.length)
 const backward=performance.now()
 await post('seek',12)
 const back=await until(s=>s.position>=12.5&&s.position<16)
 if(mono){
  t.diagnostic(JSON.stringify({ext,startup,forwardMs,backwardMs:Math.round(performance.now()-backward),
   initial:first.mono,sought:sought.mono,back:back.mono,requests:back.transfer.requests}))
  if(process.env.DEKOY_DISABLE_MONO)assert.equal(back.mono.frames,0)
  else{
   assert(back.mono.ready&&back.mono.signal>10)
   assert(back.mono.epoch>sought.mono.epoch&&sought.mono.epoch>first.mono.epoch)
   assert(back.mono.frames>sought.mono.frames&&sought.mono.frames>first.mono.frames)
  }
 }
 assert.equal(back.subtitleId,2)
 assert(back.transfer.downloaded<data.length)
 t.diagnostic('Backward seek reached '+back.position+' seconds before completion')
 if(desktop){
  const began=performance.now()
  await new Promise((resolve,reject)=>seeder.remove(seed.infoHash,e=>e?reject(e):resolve()))
  const retry=await until(s=>s.attempt===2&&s.state==='playing'&&s.position>=0.6)
  assert.equal(retry.subtitleId,2)
  assert.equal(retry.transfer.provider,ext==='mp4'?'nekoBT':'AnimeTosho')
  assert.equal(retry.transfer.partial,false)
  assert(retry.transfer.downloaded<retry.transfer.length&&retry.transfer.peers>0)
  t.diagnostic(initial.provider+' -> '+retry.transfer.provider+' after peer loss: '+Math.round(performance.now()-began)+' ms')
 }
 await post('pause',true)
 await until(s=>s.state==='paused')
 if(desktop){
  await post('stop')
  await until(s=>s.state==='stopped')
  assert.deepEqual(await readdir(root),[])
  return
 }
 const url=stream.url
 const head=await fetch(url,{method:'HEAD'})
 assert.equal(head.status,200)
 assert.equal(+head.headers.get('content-length'),data.length)
 assert.equal((await fetch(url+'bad')).status,404)
 assert.equal((await fetch(url,{headers:{origin}})).status,404)
 assert.equal((await fetch(url,{method:'POST'})).status,405)
 const invalid=await fetch(url,{headers:{range:'bytes='+data.length+'-'}})
 assert.equal(invalid.status,416)
 assert.equal(invalid.headers.get('content-range'),'bytes */'+data.length)
 await post('stop')
 await until(s=>s.state==='stopped')
 assert.deepEqual(await readdir(root),[])
 await assert.rejects(fetch(url))
 const http=await prepare(null,value,new AbortController().signal)
 for(const [range,start,end] of [['0-0',0,0],['4096-92000',4096,92000],
  ['-500',data.length-500,data.length-1],[(data.length-100)+'-',data.length-100,data.length-1]]){
  const res=await fetch(http.url,{headers:{range:'bytes='+range}})
  assert.equal(res.status,206)
  assert.equal(res.headers.get('content-range'),'bytes '+start+'-'+end+'/'+data.length)
  assert.deepEqual(Buffer.from(await res.arrayBuffer()),data.subarray(start,end+1))
 }
 assert(!(await http.close()).cleanupError)
 await post('torrent',value)
 await until(s=>s.state==='playing'&&s.position>0)
 await post('seek',98)
 await until(s=>s.state==='ended')
 assert.deepEqual(await readdir(root),[])
 t.diagnostic('Native EOF released torrent and server')
 await post('torrent',value)
 await post('stop')
 await until(s=>s.state==='stopped')
 assert.deepEqual(await readdir(root),[])
})
