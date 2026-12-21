import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {mkdtemp,readdir,readFile,mkdir,unlink,rmdir,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {execFileSync} from 'node:child_process'
import {buffer} from 'node:stream/consumers'
import {setTimeout as wait} from 'node:timers/promises'
import {createRequire} from 'node:module'
import {pathToFileURL} from 'node:url'
import {createTorrentEngine} from '../streaming/torrent-engine.mjs'
const require=createRequire(new URL('../streaming/package.json',import.meta.url))
const {default:WebTorrent}=await import(pathToFileURL(require.resolve('webtorrent')))
const ffmpeg=resolve('native/DekoyPlayer/build/ffmpeg/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe')

test('real private TCP swarm with generated video',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'dekoy-test-'))
 const root=join(dir,'client'),batch=join(dir,'episodes')
 await mkdir(batch)
 const file=join(batch,'02.mkv'),other=join(batch,'01.mp4')
 execFileSync(ffmpeg,['-nostdin','-v','error','-f','lavfi','-i','testsrc2=size=640x360:rate=24',
  '-t','15','-c:v','libx264','-preset','ultrafast',file],{windowsHide:true})
 execFileSync(ffmpeg,['-nostdin','-v','error','-i',file,'-c','copy','-t','3',other],{windowsHide:true})
 const bytes=await readFile(file)
 const {default:Tracker}=await import('../streaming/node_modules/bittorrent-tracker/server.js')
 const tracker=new Tracker({udp:false,ws:false,stats:false})
 tracker.listen(0,'127.0.0.1')
 await once(tracker,'listening')
 const announce=['http://127.0.0.1:'+tracker.http.address().port+'/announce']
 const seeder=new WebTorrent({dht:false,tracker:true,lsd:false,utp:false,natUpnp:false,natPmp:false,
  torrentPort:{host:'127.0.0.1',port:0}})
 const engine=createTorrentEngine({root,discovery:false,downloadLimit:512*1024,metadataMs:6000,stallMs:6000})
 t.after(async()=>{
  await engine.close()
  if(!seeder.destroyed)await new Promise(r=>seeder.destroy(r))
  await new Promise(r=>tracker.close(r))
  await unlink(file);await unlink(other);await rmdir(batch)
  assert.deepEqual(await readdir(root),[])
  await rmdir(root);await rmdir(dir)
 })
 const cancelled=new AbortController()
 const early=engine.open({infoHash:'a'.repeat(40)},{signal:cancelled.signal})
 cancelled.abort()
 await assert.rejects(early.ready,{name:'AbortError'})
 assert(!(await early.done).cleanupError)
 const seed=seeder.seed(batch,{private:true,announce:[],pieceLength:32768})
 await once(seed,'seed')
 const release={infoHash:seed.infoHash}
 const peers=['127.0.0.1:'+seeder.address().port]
 const session=engine.open(release,{peers})
 assert.throws(()=>engine.open(release),/already active/)
 const entries=await session.ready
 assert.equal(entries.length,2)
 session.select(entries.find(e=>e.name==='02.mkv').index)
 assert.throws(()=>session.read(-1),RangeError)
 const first=await buffer(session.read(0,65535))
 assert.deepEqual(first,bytes.subarray(0,65536))
 const stats=session.stats()
 t.diagnostic(JSON.stringify(stats))
 assert(stats.peers>0&&stats.buffered>=65536&&stats.downloaded<bytes.length)
 assert.deepEqual(await buffer(session.read(0,0)),bytes.subarray(0,1))
 const at=bytes.length-65536
 assert.deepEqual(await buffer(session.read(at)),bytes.subarray(at))
 t.diagnostic('Tail seek at '+session.stats().downloaded+' / '+bytes.length)
 assert(session.stats().downloaded<bytes.length)
 const before=session.stats().downloaded
 await wait(1100)
 assert(session.stats().downloaded>before)
 assert.deepEqual(await buffer(session.read()),bytes)
 assert.equal(session.stats().buffered,bytes.length)
 const result=await session.stop()
 assert(!result.cleanupError,result.cleanupError)
 assert.equal(engine.size,0)
 assert.deepEqual(await readdir(root),[])
 const abort=new AbortController()
 const again=engine.open(release,{peers,signal:abort.signal})
 await again.ready
 again.select(0)
 abort.abort()
 assert.equal((await again.done).reason.name,'AbortError')
 assert.deepEqual(await readdir(root),[])
 const tracked=createTorrentEngine({root,discovery:false,trackers:announce,metadataMs:5000})
 const announced=once(tracker,'start')
 const single=seeder.seed(other,{private:true,announce,pieceLength:32768})
 await once(single,'seed')
 await announced
 const movie=tracked.open({infoHash:single.infoHash})
 assert.equal((await movie.ready).length,1)
 movie.select(0)
 const previous=movie.read()
 const replaced=once(previous,'close')
 const sample=movie.read(5000,9000)
 await replaced
 assert.deepEqual(await buffer(sample),(await readFile(other)).subarray(5000,9001))
 assert(!(await movie.stop()).cleanupError)
 await tracked.close()
 t.diagnostic('Local HTTP tracker discovery passed without manually adding the seeder')
 const idle=createTorrentEngine({root,discovery:false,idleMs:200})
 const unused=idle.open(release,{peers})
 await unused.ready
 assert.match((await unused.done).reason.message,/idle/)
 await idle.close()
 t.diagnostic('Single-file MP4, superseded read and idle cleanup passed')
 const stalled=createTorrentEngine({root,discovery:false,metadataMs:4000,stallMs:900})
 const loss=stalled.open(release,{peers})
 await loss.ready
 await new Promise(r=>seeder.destroy(r))
 loss.select(1)
 const pending=loss.read()
 pending.resume()
 const ended=once(pending,'close')
 const failed=await loss.done
 await ended
 assert.match(failed.reason.message,/stalled/)
 assert(!failed.cleanupError)
 assert.equal(stalled.size,0)
 await stalled.close()
 const silent=createTorrentEngine({root,discovery:false,metadataMs:500})
 const offline=silent.open(release,{peers})
 await assert.rejects(offline.ready,/Metadata timeout/)
 assert(!(await offline.done).cleanupError)
 assert.equal(silent.size,0)
 await silent.close()
 t.diagnostic('Disconnected peer, pending read cleanup and unreachable peer timeout passed')
})

test('startup failure, stale session cleanup and shutdown',async()=>{
 const root=await mkdtemp(join(tmpdir(),'dekoy-clean-'))
 const dir=join(root,'session-9999999-ABC123')
 await mkdir(dir)
 await writeFile(join(dir,'0.part'),'incomplete')
 const engine=createTorrentEngine({root,discovery:false})
 const entry=engine.open({infoHash:'b'.repeat(40)})
 await engine.close()
 assert(!(await entry.done).cleanupError)
 assert.deepEqual(await readdir(root),[])
 await rmdir(root)
 const broken=createTorrentEngine({root:import.meta.filename,discovery:false})
 const failed=broken.open({infoHash:'d'.repeat(40)})
 await assert.rejects(failed.ready)
 assert((await failed.done).reason)
 assert.equal(broken.size,0)
 await broken.close()
})
