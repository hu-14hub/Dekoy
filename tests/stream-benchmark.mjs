import {spawn,execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {join,resolve} from 'node:path'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
import WebTorrent from '../streaming/node_modules/webtorrent/index.js'
import {createPlayer,prepareTorrent} from '../player-process.cjs'
import {createPlaybackCache} from '../streaming/playback-cache.mjs'
import {createMultiProvider} from '../streaming/multi-provider.cjs'

// Run directly. No external trackers, metadata services, DHT or public peers.
const dir=await mkdtemp(join(tmpdir(),'dekoy-bench-'))
const build=resolve('native/DekoyPlayer/build')
const file=join(dir,'Bench.S01E01.mp4')
try{
 execFileSync(join(build,'ffmpeg/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe'),
  ['-v','error','-f','lavfi','-i','testsrc2=size=640x360:rate=24','-t','60','-c:v','libx264',
   '-g','24','-preset','ultrafast','-movflags','+faststart',file],{windowsHide:true})
 for(const mode of process.argv.slice(2).length?process.argv.slice(2):['fast','slow','fast','slow','fast','slow','unavailable']){
  const seed=new WebTorrent({tracker:false,dht:false,utPex:false,lsd:false,utp:false,natUpnp:false,natPmp:false,
   uploadLimit:mode==='slow'?320*1024:-1,torrentPort:{host:'127.0.0.1',port:0}})
  const src=seed.seed(file,{private:!process.env.DEKOY_BENCH_ANIRENA,announce:[],pieceLength:65536})
  await once(src,'seed')
  const fallback=process.env.DEKOY_BENCH_ANIRENA==='fallback'
  const fixture={discover:async()=>({episode:1,anime:{},releases:[{id:1,name:src.name,infoHash:fallback?'a'.repeat(40):src.infoHash}]})}
  const providers=Object.fromEntries(['tsukihime','animetosho','nyaa','nekobt'].map(id=>[id,fixture]))
  if(process.env.DEKOY_BENCH_ANIRENA){
   const {fixtureProvider}=await import('./anirena-fixture.mjs')
   providers.anirena=fixtureProvider(src)
   if(process.env.DEKOY_BENCH_ANIRENA==='only')for(const id of Object.keys(providers))if(id!=='anirena')delete providers[id]
  }
  if(mode==='delayed')providers.nyaa={async discover(_,options){
   await wait(2500,undefined,{signal:options.signal})
   return fixture.discover()
  }}
  const provider=createMultiProvider(providers)
  const player=createPlayer(()=>spawn(join(build,'bin/DekoyPlayer.exe'),['--bridge-source'],{env:{...process.env,LOCALAPPDATA:dir}}),
    undefined,provider,(discovery,value,signal,opts)=>prepareTorrent(discovery,value,signal,{...opts,durationSeconds:60,
     engineOptions:{...opts.engineOptions,discovery:false,root:join(dir,'temp')},
     selectionOptions:{peersFor:r=>mode==='unavailable'||r.infoHash!==src.infoHash?[]:['127.0.0.1:'+seed.address().port]}}),
    {playbackCache:createPlaybackCache(join(dir,crypto.randomUUID()))})
  const server=createServer(player.handle)
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const origin='http://127.0.0.1:'+server.address().port,token=crypto.randomUUID()
  async function post(action,value){
   const res=await fetch(origin+'/player',{method:'POST',headers:{origin,'x-dekoy-session':token,'content-type':'application/json'},
    body:JSON.stringify({v:1,action,value})})
   assert.equal(res.status,200)
   return res.json()
  }
  try{
   const cpu=process.cpuUsage()
   const start=performance.now()
   await post('torrent',{aniId:42,episode:1})
   let state
   do{
    await wait(80)
    state=await post('state')
    assert(performance.now()-start<30000,JSON.stringify(state))
   }while(state.state!=='error'&&!(state.transfer?.timing?.firstFrameMs&&state.position>=4))
   if(mode==='unavailable'){
    assert.match(state.message,/no peers connected/)
    console.log(JSON.stringify({mode,failedMs:Math.round(performance.now()-start)}))
   }else{
    assert.equal(state.state,'playing',state.message)
    if(fallback||process.env.DEKOY_BENCH_ANIRENA==='only')assert.equal(state.transfer.provider,'AniRena')
    const {user,system}=process.cpuUsage(cpu)
    console.log(JSON.stringify({mode,cpuMs:Math.round((user+system)/1000),rssMiB:Math.round(process.memoryUsage.rss()/1048576),source:state.transfer.provider,...state.transfer.timing,uploaded:src.uploaded}))
    await post('stop')
    while((await post('state')).state!=='stopped'){await wait(60);assert(performance.now()-start<35000)}
   }
  }finally{
   player.stop()
   server.close()
   await new Promise(done=>seed.destroy(done))
  }
 }
}finally{await rm(dir,{recursive:true,force:true,maxRetries:5})}
