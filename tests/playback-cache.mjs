import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {mkdtemp,rm,writeFile,readdir,readFile} from 'node:fs/promises'
import {randomBytes} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {setTimeout as wait} from 'node:timers/promises'
import WebTorrent from '../streaming/node_modules/webtorrent/index.js'
import {createPlaybackCache} from '../streaming/playback-cache.mjs'
import {prepareTorrent} from '../player-process.cjs'

const piece=65536
const name='Fixture.S01E01.mp4'
const episode={aniId:42,episode:1}
async function open(dir,cache,hash,port,extra={}){
 const discovery={discover:async()=>({anime:{},episode:1,releases:[{name,infoHash:hash}]})}
 return prepareTorrent(discovery,episode,new AbortController().signal,{
  engineOptions:{cache,root:join(dir,'temp'),discovery:false},
  selectionOptions:{sampleMs:120,probeMs:3000,peersFor:()=>port?['127.0.0.1:'+port]:[]},
  durationSeconds:120,...extra})
}
async function range(stream,offset,end){
 const result=await fetch(stream.url,{headers:{Range:'bytes='+offset+'-'+end}})
 assert.equal(result.status,206)
 return Buffer.from(await result.arrayBuffer())
}
if(process.argv[2]==='reopen'){
 const [dir,hash]=process.argv.slice(3)
 const stream=await open(dir,createPlaybackCache(join(dir,'cache')),hash,0,{resumeFraction:0.6})
 try{
  assert.equal(stream.stats().peers,0)
  const data=await range(stream,20*piece,21*piece-1)
  assert.deepEqual(data,(await readFile(join(dir,name))).subarray(20*piece,21*piece))
 }finally{await stream.close()}
}else test('restart, verified reuse, changed release, LRU, pinning and clear',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'dekoy-pieces-'))
 const root=join(dir,'cache'),file=join(dir,name)
 const cache=createPlaybackCache(root)
 const seed=new WebTorrent({tracker:false,dht:false,lsd:false,utp:false,natUpnp:false,natPmp:false,
  torrentPort:{host:'127.0.0.1',port:0}})
 let stream
 t.after(async()=>{
  await stream?.close()
  await new Promise(done=>seed.destroy(done))
  await rm(dir,{recursive:true,force:true,maxRetries:5})
 })
 const data=randomBytes(32*piece)
 data.write('ftyp',4)
 await writeFile(file,data)
 const source=seed.seed(file,{private:true,announce:[],pieceLength:piece})
 await once(source,'seed')
 const port=seed.address().port,hash=source.infoHash
 const requests=[]
 source.on('wire',wire=>wire.on('request',i=>requests.push(i)))
 stream=await open(dir,cache,hash,port)
 assert.deepEqual(await range(stream,0,data.length-1),data)
 await stream.close()
 assert(!((await stream.session.done).cleanupError))
 assert.deepEqual(await readdir(join(dir,'temp')),[])
 const size=await cache.usage()
 assert(size>data.length)
 assert(requests.length>0)
 await promisify(execFile)(process.execPath,[import.meta.filename,'reopen',dir,hash],{timeout:15000,windowsHide:true})
 assert.equal(source.numPeers,0)
 requests.length=0
 await writeFile(join(root,hash,'20.piece'),Buffer.alloc(piece))
 await rm(join(root,hash,'21.piece'))
 stream=await open(dir,cache,hash,port,{resumeFraction:0.625})
 assert.deepEqual(await range(stream,20*piece,22*piece-1),data.subarray(20*piece,22*piece))
 await stream.close()
 assert.deepEqual([...new Set(requests)].sort(),[20,21])
 const alternate=randomBytes(data.length)
 alternate.write('ftyp',4)
 alternate.name=name
 const changed=seed.seed(alternate,{private:true,announce:[],pieceLength:piece})
 await once(changed,'seed')
 assert.notEqual(changed.infoHash,hash)
 stream=await open(dir,cache,changed.infoHash,port)
 assert.deepEqual(await range(stream,0,data.length-1),Buffer.from(alternate))
 await stream.close()
 // The most recently used cached hash should not override a new preference.
 const releases=[{name:'Fixture 480p',infoHash:hash},{name:'Fixture 1080p',infoHash:changed.infoHash}]
 for(const resolution of [480,1080]){
  stream=await prepareTorrent({discover:async()=>({anime:{},episode:1,releases})},episode,
   new AbortController().signal,{engineOptions:{cache,root:join(dir,'temp'),discovery:false},
    selectionOptions:{preferences:{resolution},maxCandidates:1},durationSeconds:120})
  assert.equal(stream.resolution,resolution)
  assert.equal(stream.stats().peers,0)
  assert.deepEqual(await range(stream,0,100),(resolution===480?data:alternate).subarray(0,101))
  await stream.close()
 }
 await cache.configure(size+1024)
 assert.deepEqual(await readdir(root),[changed.infoHash])
 stream=await open(dir,cache,changed.infoHash,0)
 const second=await open(dir,cache,changed.infoHash,0)
 await cache.clear()
 assert.deepEqual(await range(stream,0,100),alternate.subarray(0,101))
 await stream.close()
 stream=second
 assert((await cache.usage())>0)
 assert.deepEqual(await range(stream,100,200),alternate.subarray(100,201))
 await stream.close()
 assert.equal(await cache.usage(),0)
 assert.deepEqual(await readdir(root),[])
 await cache.configure(3*piece)
 stream=await open(dir,cache,hash,port)
 assert.deepEqual(await range(stream,0,data.length-1),data)
 stream.heartbeat(120,75)
 await stream.close()
 assert(await cache.usage()<=3*piece)
 assert.deepEqual((await readdir(join(root,hash))).sort(),['0.piece','20.piece','info'])
 assert.deepEqual(await readdir(join(dir,'temp')),[])
 await wait(100)
 assert.equal(source.numPeers,0)
})
