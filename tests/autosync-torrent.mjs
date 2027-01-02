// Run sequentially with the desktop closed. Only a private loopback swarm is used.
import {once} from 'node:events'
import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {join,resolve} from 'node:path'
import {mkdtemp,rm,readFile,writeFile,mkdir,rename} from 'node:fs/promises'
import {createEpisodeMapping} from '../streaming/episode-mapping.cjs'
import {existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {setTimeout as wait} from 'node:timers/promises'
import WebTorrent from '../streaming/node_modules/webtorrent/index.js'
const origin='http://127.0.0.1:4180'
const build=resolve('native/DekoyPlayer/build')
const ff=join(build,'ffmpeg/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe')
const stamp=t=>new Date(Math.round(t*1000)).toISOString().slice(11,23).replace('.',',')
const times=[2,3.8,6.5,8.6,12.2,14.1,17.3,19.7,23,25.3,28.8,31,34.6,36.5,39.8,42.3]
const wave=await readFile(join(build,'speech-test.wav'))
async function run(kind,offset,batch){
 assert(!await fetch(origin).catch(()=>null),'Close DEKOY before testing')
 const dir=await mkdtemp(join(tmpdir(),'dekoy-sync-')),marker=join(dir,'ready')
 const peer=new WebTorrent({dht:false,tracker:false,lsd:false,utp:false,natUpnp:false,natPmp:false,torrentPort:{host:'127.0.0.1',port:0}})
 let app
 try{
  const file=join(dir,'Test.S01E02.360p.H264.mkv'),pcm=Buffer.alloc(45*32000)
  for(const t of times)wave.copy(pcm,Math.round(t*32000),44,44+38400)
  await writeFile(join(dir,'speech.pcm'),pcm)
  for(const lang of ['eng','ara']){
   const d=lang==='ara'?offset:kind==='conflict'?1.6:0
   await writeFile(join(dir,lang+'.srt'),(kind==='sparse'&&lang==='eng'?times.slice(0,2):times).map((t,i)=>[i+1,stamp(t+d)+' --> '+stamp(t+d+1.2),(lang==='ara'?'مرحبا':'Hello')+i].join('\n')).join('\n\n'))
  }
  execFileSync(ff,['-v','error','-f','lavfi','-i','testsrc2=size=640x360:rate=24:duration=45','-f','s16le','-ar','16000','-ac','1','-i','speech.pcm','-i','ara.srt','-i','eng.srt','-map','0:v','-map','1:a','-map','2:s','-metadata:s:s:0','language=ara',...(kind!=='speech'?['-map','3:s','-metadata:s:s:1','language=eng']:[]),'-c:v','libx264','-preset','ultrafast','-g','24','-c:a','alac','-c:s','srt',file],{cwd:dir,windowsHide:true})
  let source=file,numbering
  const target=batch?{aniId:batch.id,episode:1}:{aniId:21,episode:2}
  if(batch){
   const mapper=createEpisodeMapping({request:async()=>Response.json({
    mappings:{anilist_id:batch.id,anidb_id:55,imdb_id:'tt1234567'},
    episodes:{1:{episode:1,anidbEid:101,seasonNumber:batch.season,episodeNumber:1,absoluteEpisodeNumber:batch.absolute}}
   })})
   numbering=await mapper.mapEpisode(target)
   source=join(dir,'Demo 360p')
   await mkdir(source)
   const episodeFile=n=>join(source,'Demo - '+String(n).padStart(2,'0')+' [360p].mkv')
   // Only the expected file contains the full episode and its paired subtitle tracks.
   execFileSync(ff,['-v','error','-i',file,'-t','7','-map','0:v','-c','copy',episodeFile(batch.wrong)],{windowsHide:true})
   await rename(file,episodeFile(batch.expected))
  }
  const seed=peer.seed(source,{private:true,announce:[],pieceLength:65536})
  await once(seed,'seed')
  app=spawn(resolve('DEKOY.exe'),[],{env:{...process.env,LOCALAPPDATA:dir,WEBVIEW2_USER_DATA_FOLDER:dir,NODE_OPTIONS:'--require=./tests/torrent-fixture.cjs',
   DEKOY_SWARM_FIXTURE:JSON.stringify({numbering,name:seed.name,infoHash:seed.infoHash,port:peer.address().port,root:join(dir,'cache'),marker})}})
  for(let i=0;i<120;i++){
   assert.equal(app.exitCode,null)
   if(existsSync(marker)&&await fetch(origin).catch(()=>null))break
   await wait(100)
  }
  assert(existsSync(marker))
  await wait(1000)
  const token=crypto.randomUUID()
  async function post(action,value){
   const res=await fetch(origin+'/player',{method:'POST',headers:{origin,'content-type':'application/json','x-dekoy-session':token},body:JSON.stringify({v:1,action,value})})
   assert.equal(res.status,200)
   return res.json()
  }
  const start=performance.now()
  await post('torrent',target)
  let first,lock,state,bytes=0
  while(performance.now()-start<45000){
   await wait(100)
   state=await post('state')
   assert.notEqual(state.state,'error',state.message)
   if(batch&&state.duration>0)assert(Math.abs(state.duration-45)<1,'Incorrect episode selected')
   bytes=Math.max(bytes,state.transfer?.downloaded||0)
   if(state.position>0)first??=Math.round(performance.now()-start)
   if(state.autoSync?.matches)lock??=state.position
   if(state.position>=(kind==='sparse'||kind==='conflict'?30:21))break
  }
  const errorMs=Math.round(Math.abs(offset+state.autoSyncSeconds)*1000)
  console.log({kind,offset,firstMs:first,lock,bytes,delay:state.autoSyncSeconds,errorMs,status:state.autoSync?.status})
  assert(bytes>0&&state.position>=21&&lock)
  if(kind==='conflict')assert.equal(state.autoSync.status,'Sync unavailable')
  if(kind==='sparse')assert.equal(state.autoSync.source,'Speech detection')
  await post('seek',6.5)
  for(let i=0;i<80;i++){
   await wait(100)
   const s=await post('state')
   if(s.position>=6.8&&s.position<9){assert.equal(s.autoSyncSeconds,state.autoSyncSeconds);break}
   assert(i<79)
  }
  await post('stop')
  if(!process.argv.includes('--baseline'))assert(errorMs<=(kind==='reference'?50:200))
 }finally{
  if(app&&app.exitCode===null){
   const ended=once(app,'exit')
   execFileSync('powershell.exe',['-NoProfile','-Command','(Get-Process -Id '+app.pid+').CloseMainWindow()'],{windowsHide:true})
   const timeout=setTimeout(()=>app.kill(),8000)
   await ended
   clearTimeout(timeout)
  }
  await new Promise(r=>peer.destroy(r))
  await rm(dir,{recursive:true,force:true,maxRetries:8})
 }
}
const cases=process.argv.includes('--episodes')?[
 ['first season',1.6,{id:2402,season:1,absolute:3,expected:1,wrong:3}],
 ['absolute',1.6,{id:20958,season:2,absolute:26,expected:26,wrong:1}]
]:process.argv.includes('--validation')?[['conflict',0],['sparse',1.6]]:
 [['reference',.3],['reference',1.6],['speech',1.6],['speech',0]]
for(const args of cases)await run(...args)
