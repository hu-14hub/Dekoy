import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {mkdtemp,mkdir,readdir,readFile,writeFile,unlink,rmdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {execFileSync} from 'node:child_process'
import {buffer} from 'node:stream/consumers'
import {createTorrentEngine} from '../streaming/torrent-engine.mjs'
import {createMultiProvider} from '../streaming/multi-provider.cjs'
import {selectRelease,rankCandidates} from '../streaming/release-selector.mjs'
import {describe,weights,inspectSubtitles,scoreRelease,trackerEvidence} from '../streaming/release-score.mjs'
import {matchEpisode} from '../streaming/episode-matcher.mjs'
import WebTorrent from '../streaming/node_modules/webtorrent/index.js'
import Tracker from '../streaming/node_modules/bittorrent-tracker/server.js'

test('episode identity, seasons, ambiguity and extras',()=>{
 const pick=(names,options={})=>matchEpisode(names.map((path,index)=>({
  index,name:path.split('/').at(-1),path,length:100
 })),{episode:11,...options})?.index
 assert.equal(pick(['[AnimeRG] ERASED 01 - (Multiub) 1080p [Phr0stY].mkv'],{episode:1}),0)
 assert.equal(pick(['Boku Dake ga Inai Machi - 01 (1280x720 HEVC AAC).mkv'],{episode:1}),0)
 assert.equal(pick(['Show - 02 (1280x720 HEVC AAC).mkv','Show - 01-02 (Multiub).mkv'],{episode:1}),undefined)
 assert.equal(pick(['Show.S01E11.1080p.mkv','Show.S02E11.mkv'],{season:2}),1)
 assert.equal(pick(['Show.S01E11.1080p.mkv','Show.S02E11.mkv']),undefined)
 assert.equal(pick(['Season 1/11.mp4','Season 2/11.mkv'],{season:1}),0)
 assert.equal(pick(['Extras/11.mp4','Show.S01E11-E12.mkv','Show - 11.5.mkv','11.ass','Show - 11v2 [1080p].mkv']),4)
 assert.equal(pick(['[Subs] One Piece - 0892 [1080p].mkv'],{episode:892}),0)
 assert.equal(pick(['Show - 105.mkv'],{absoluteEpisode:105}),0)
 assert.equal(pick(['[Group] Show - 00.mkv'],{episode:0}),0)
 assert.equal(pick(['Show - 11 - Title.mkv']),0)
 assert.equal(pick(['Show Season 2 - 11.mkv','Show S01E11.S01E12.mkv'],{season:1}),undefined)
 assert.equal(pick(['Show Season 2 - 11.mkv'],{season:2}),0)
 assert.equal(pick(['Show 111.mkv','Show - 10-12.mkv','Sample - 11.mp4','Show.mkv']),undefined)
 const split={episode:1,season:1,seasonEpisode:12,absoluteEpisode:12}
 assert.equal(pick(['Show Part 2 - 01 [1080p].mkv'],split),0)
 assert.equal(pick(['Show S01E12 - 1080p WEB.mkv'],split),0)
 assert.equal(pick(['Show S01E01.mkv','Show S01E12.mkv'],split),1)
 assert.equal(pick(['Show - 01.mkv','Show - 12.mkv'],split),1)
 assert.equal(pick(['Show - 12.mkv','Show - 12v2.mkv'],split),undefined)
 assert.equal(pick(['Show S02E12.mkv','Show S01E12-13.mkv','Show OVA01.mkv','Show - 01-12.mkv'],split),undefined)
 assert.equal(pick(['Show Part 2 - 01.mkv','Show Part 2 - 12.mkv'],split),0)
 assert.equal(pick(['Film [2024].mp4'],{movie:true,episode:1}),0)
})

test('score weights, language aliases, resolution, codec and size constraints',()=>{
 assert.equal(Object.values(weights).reduce((a,b)=>a+b),100)
 const a=describe({name:'Film.1080p.x265.mkv',audio:['jpn'],subtitles:['eng'],bytes:800000000})
 const b=describe({name:'Film.720p.AV1.mp4',audio:['en'],subtitles:['es'],bytes:400000000})
 assert.equal(a.codec,'hevc')
 assert(scoreRelease(a).score>scoreRelease(b).score)
 const p={resolution:720,audio:'eng',subtitles:'es'}
 assert(scoreRelease(b,{},p).score>scoreRelease(a,{},p).score)
 const sd=describe({name:'Film.480p.AV1.mp4',audio:['en'],subtitles:['es'],bytes:400000000})
 assert(scoreRelease(sd,{},{resolution:480}).score>scoreRelease(b,{},{resolution:480}).score)
 assert.equal(scoreRelease(a,{}, {codecs:['h264']}),null)
 assert.equal(scoreRelease(b,{}, {maxBytes:100}),null)
 assert.equal(scoreRelease(a).points.tracker,0)
})

test('Arabic preference works for each indexer and respects explicit language overrides',()=>{
 for(const provider of ['tsukihime','animetosho','nyaa','nekobt']){
  const base={provider,name:'Demo 01 1080p',infoHash:'a'.repeat(40),subtitles:['eng']}
  const ar={...base,infoHash:'b'.repeat(40),subtitles:[]}
  if(provider==='tsukihime')ar.subtitles=['ARA']
  if(provider==='nekobt')ar.subtitles=['ar-SA']
  if(provider==='nyaa')ar.name+=' [Arabic Subs]'
  if(provider==='animetosho')ar.name+=' [ترجمة عربية]'
  assert.equal(rankCandidates([base,ar])[0].release,ar)
  assert.equal(rankCandidates([base,ar],{subtitles:'en'})[0].release,base)
  const live={state:'complete'}
  assert(scoreRelease(describe(ar),live).score>scoreRelease(describe(base),live).score)
  assert(scoreRelease(describe(ar),{peers:1,coverage:1,verifiedBps:1024}).score<scoreRelease(describe(base),live).score)
 }
})
test('subtitle evidence excludes audio, generic multilingual labels and unrelated files',()=>{
 for(const name of ['Arabic Dub','AR Audio','Multi-Subs','No Arabic Subs','Arabic Signs & Songs','Star Subs']){
  assert.equal(describe({name,audio:['ar']}).arabic,'unknown')
 }
 assert.equal(describe({name:'Demo',subtitles:['ar'],episodeSubtitles:['en']}).arabic,'other')
 assert.equal(describe({name:'Demo',forcedSubtitles:['ara']}).arabic,'partial')
 assert.equal(describe({name:'Demo',otherNames:['Demo [Sub Arabic]']}).arabic,'title')
 assert.equal(describe({name:'Demo'},{name:'Demo [Arabic Subs].mkv'}).arabic,'title')
 const media=describe({name:'Demo',subtitles:['ar']})
 for(const header of [Buffer.alloc(0),Buffer.alloc(65536),Buffer.from('1a45dfa3ffff','hex'),Buffer.from('0000003c6d6f6f76','hex')]){
  inspectSubtitles(media,header)
  assert.equal(media.arabic,'listed')
 }
})

test('fresh tracker evidence is bounded, fades, and never double counts the same swarm',()=>{
 const now=Date.now()
 const fresh={at:now,seeders:8,leechers:1}
 for(const invalid of [{at:now-300000},{at:now+1},{seeders:-1},{leechers:null},{at:NaN}]){
  assert.equal(trackerEvidence({...fresh,...invalid},null,now),null)
 }
 assert.equal(trackerEvidence(null,fresh,now).confidence,0.75)
 assert.equal(trackerEvidence({...fresh,at:now-150000},null,now).confidence,0.5)
 const noSeeds={...fresh,seeders:0}
 assert.equal(trackerEvidence(noSeeds,fresh,now).seeders,0)
 const base={name:'Demo 1080p',infoHash:'a'.repeat(40)}
 const indexed={...base,infoHash:'b'.repeat(40),tracker:fresh}
 const ranked=rankCandidates([base,indexed])
 assert.equal(ranked[0].release,indexed)
 assert.equal(ranked[0].trackerSource,'provider')
 assert(ranked[0].prior-ranked[1].prior<=weights.tracker)
 const media=describe(indexed)
 const backed=scoreRelease(media,{providerTracker:fresh})
 assert(backed.points.tracker>0)
 assert.equal(scoreRelease(media,{providerTracker:fresh,tracker:noSeeds}).points.tracker,0)
 assert(scoreRelease(media,{providerTracker:{...fresh,leechers:20}}).points.tracker<backed.points.tracker)
})

test('delivering peers, continuity and faster startup outweigh idle connections',()=>{
 const media=describe({name:'Demo 720p'})
 const live={peers:1,contributors:1,startupMs:100,connectedFraction:1}
 const points=sample=>scoreRelease(media,sample).points.connectivity
 assert(points(live)>points({...live,contributors:0,peers:40}))
 assert(points(live)>points({...live,connectedFraction:0.5}))
 assert(points(live)>points({...live,startupMs:5000}))
 assert.equal(points({state:'complete'}),weights.connectivity)
})

test('one provider cannot exhaust the probe budget before the other gets a chance',async()=>{
 const seen=[]
 const engine={open(release){seen.push(release.provider);throw Error('Unreachable')}}
 const releases=['tsukihime','tsukihime','tsukihime','animetosho'].map((provider,i)=>({
  provider,id:i+1,name:'Demo 1080p',infoHash:String(i+1).repeat(40)
 }))
 await assert.rejects(selectRelease(engine,{episode:1,anime:{},releases},{maxCandidates:3}),/No suitable/)
 assert.deepEqual(seen,['tsukihime','tsukihime','animetosho'])
})

test('sustained delivery beats a startup burst and respects the media bitrate',()=>{
 const media=describe({name:'Demo 1080p',bytes:100*1024*1024})
 const steady={verifiedBps:1024*1024,postHeaderBps:1024*1024}
 const burst={verifiedBps:2*1024*1024,postHeaderBps:0}
 const speed=(live,durationSeconds)=>scoreRelease(media,live,{durationSeconds}).points.throughput
 assert(speed(steady)>speed(burst))
 assert(speed(steady,200)>speed(steady,50))
 assert.equal(speed({...burst,state:'complete'}),weights.throughput)
})

test('four providers share a limited probe budget and merged releases use one slot',async()=>{
 const releases=['tsukihime','tsukihime','tsukihime','tsukihime','animetosho','nyaa','nekobt'].map((provider,i)=>({
  provider,name:'Demo 1080p',infoHash:String(i+1).repeat(40)
 }))
 const seen=[]
 const engine={maxSessions:2,open(r){seen.push(r.provider);throw Error('Offline')}}
 const run=async maxCandidates=>{
  seen.length=0
  await assert.rejects(selectRelease(engine,{episode:1,anime:{},releases},{maxCandidates}),/No suitable/)
 }
 await run(4)
 assert.deepEqual(seen,['tsukihime','animetosho','nyaa','nekobt'])
 engine.maxSessions=4
 releases.push({provider:'anirena',name:'Demo 1080p',infoHash:'b'.repeat(40)})
 await run(5)
 assert.deepEqual(seen,['tsukihime','animetosho','nyaa','nekobt','anirena'])
 engine.maxSessions=2
 releases[0].providerIds={tsukihime:1,nyaa:12}
 await run(3)
 assert.deepEqual(seen,['tsukihime','animetosho','nekobt'])
})

test('preferred resolution orders probes and uses the matched file for the final choice',async()=>{
 const releases=[480,720,1080].map((height,i)=>({
  name:'Demo '+height+'p',infoHash:String(i).repeat(40),provider:'nyaa',
  subtitles:i===2?['ara']:[],height
 }))
 const engine={open:r=>({
  state:'downloading',ready:Promise.resolve([{name:'Demo '+r.height+'p.mp4',index:0,length:65536}]),
  select(){},read:()=>[Buffer.from('0000ftypisom')],stop(){},
  stats:()=>({state:'complete',peers:0,downloaded:65536}),
  availability:()=>({verified:65536,coverage:1})
 })}
 const pick=async(preferences,maxCandidates=3)=>(await selectRelease(engine,
  {episode:1,anime:{movie:true},releases},{preferences,maxCandidates})).media.resolution
 for(const resolution of [480,720,1080]){
  assert.equal(await pick({resolution},1),resolution)
  assert.equal(await pick({resolution}),resolution)
 }
 assert.equal(await pick({adaptiveQuality:true}),1080)
 releases[0].name='Demo 1080p'
 releases[2].name='Demo 480p'
 assert.equal(await pick({resolution:480}),480)
 releases.shift()
 assert.equal(await pick({resolution:480}),1080)
})

test('movie waits for a late peer bitfield and confirmed delivery',async()=>{
 const file={name:'A Silent Voice (2016) 1080p DTS-HD MA 5.1.mp4',index:0,length:3500000000}
 let samples=0
 const session={
  state:'downloading',ready:Promise.resolve([file]),select(){},
  read:()=>[Buffer.from('0000ftypisom')],
  stats:()=>({state:'downloading',peers:1,downloaded:++samples*65536}),
  availability:()=>({verified:Math.max(1,samples)*65536,coverage:samples>=5?1:0.9}),
  stop(){}
 }
 const releases=[{name:file.name,infoHash:'a'.repeat(40),provider:'nyaa'}]
 const result=await selectRelease({open:()=>session},{episode:1,anime:{movie:true},releases},
  {sampleMs:60,preferences:{durationSeconds:7800}})
 assert.equal(result.file,file)
 assert.equal(result.live.coverage,1)
 assert(result.live.postHeaderBps>0)
})

test('a connected peer delivering only a valid header cannot win',async()=>{
 const file={name:'Demo.S01E02.mp4',path:'Demo.S01E02.mp4',index:0,length:1048576}
 let stopped=false
 const engine={open:()=>({
  state:'downloading',ready:Promise.resolve([file]),select(){},
  read:()=>[Buffer.from('0000ftypisom')],
  stats:()=>({state:'downloading',peers:1,downloaded:65536}),
  availability:()=>({verified:65536,coverage:1,contributors:1}),
  stop(){stopped=true}
 })}
 const releases=[{name:file.name,infoHash:'a'.repeat(40),provider:'nyaa'}]
 await assert.rejects(selectRelease(engine,{episode:2,anime:{},releases},{season:1,sampleMs:1000}),
  e=>e.summary==='1 transfer stalled'&&e.attempts[0].live.postHeaderBps===0)
 assert(stopped)
})

test('live tracker, four competing swarms, unresponsive torrent and batch selection',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'dekoy-rank-'))
 const root=join(dir,'cache'),batch=join(dir,'batch')
 await mkdir(batch)
 const fast=join(batch,'Demo.S01E02.720p.H264.mkv')
 const wrong=join(batch,'Demo.S01E01.720p.H264.mkv')
 const slow=join(dir,'Demo.S01E02.1080p.H264.mp4')
 const medium=join(dir,'Demo.S01E02.720p.H264.mp4')
 const otherVideo=join(dir,'Demo.S01E02.1080p.H264.mkv')
 const arVideo=join(dir,'Arabic.S01E02.720p.H264.mkv')
 const bad=join(dir,'Fake.S01E02.mkv')
 const hevc=join(dir,'Demo [S01E02] [480p] [HEVC].mkv')
 const ffmpeg=resolve('native/DekoyPlayer/build/ffmpeg/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe')
 const tracker=new Tracker({udp:false,ws:false,stats:false})
 tracker.listen(0,'127.0.0.1')
 await once(tracker,'listening')
 const trackers=['http://127.0.0.1:'+tracker.http.address().port+'/announce']
 const clients=[]
 const engine=createTorrentEngine({root,discovery:false,trackers})
 t.after(async()=>{
  await engine.close()
  await Promise.all(clients.map(c=>new Promise(r=>c.destroy(r))))
  await new Promise(r=>tracker.close(r))
  for(const path of [fast,wrong,slow,hevc,bad,medium,otherVideo,arVideo])await unlink(path).catch(e=>{if(e.code!=='ENOENT')throw e})
  assert.deepEqual(await readdir(root),[])
  await rmdir(root);await rmdir(batch);await rmdir(dir)
 })
 function generate(file,size,seconds){
  execFileSync(ffmpeg,['-nostdin','-v','error','-f','lavfi','-i','testsrc2=size='+size+':rate=24',
   '-t',String(seconds),'-c:v','libx264','-preset','ultrafast',file],{windowsHide:true})
 }
 generate(fast,'1280x720',9)
 generate(wrong,'1280x720',2)
 generate(medium,'1280x720',6)
 generate(otherVideo,'1920x1080',5)
 generate(slow,'1920x1080',5)
 async function seed(path,limit){
  const client=new WebTorrent({uploadLimit:limit,dht:false,lsd:false,utp:false,natUpnp:false,natPmp:false,
   torrentPort:{host:'127.0.0.1',port:0}})
  clients.push(client)
  const announced=once(tracker,'start')
  const torrent=client.seed(path,{private:true,announce:trackers,pieceLength:32768})
  await once(torrent,'seed')
  await announced
  return {id:clients.length,name:torrent.name,infoHash:torrent.infoHash}
 }
 const low=await seed(slow,128*1024)
 const high=await seed(batch,1536*1024)
 const dead={id:3,name:'Demo 02',infoHash:'c'.repeat(40)}
 // Inject only the catalog entries. All tracker and wire measurements come
 // from the two real WebTorrent seeders and the loopback tracker above.
 const catalog=releases=>({discover:async()=>({anime:{aniId:1,movie:false},
  episode:2,releases,scanned:releases.length,truncated:false})})
 const request=await createMultiProvider({
  tsukihime:catalog([low,dead]),animetosho:catalog([high,{...low,id:99}])
 }).discover({aniId:1,episode:2})
 assert.equal(request.duplicates,1)
 const start=performance.now()
 const result=await selectRelease(engine,request,{season:1,probeMs:9000,sampleMs:1250})
 const elapsed=performance.now()-start
 t.diagnostic('Selection with an unreachable candidate: '+Math.round(elapsed)+' ms')
 for(const a of result.attempts)t.diagnostic(JSON.stringify(a))
 assert.equal(result.attempts.length,3)
 assert.equal(result.release.id,high.id)
 assert.equal(result.file.name,'Demo.S01E02.720p.H264.mkv')
 const other=result.attempts.find(a=>a.id===low.id)
 assert(other.live.verifiedBps>0&&result.live.verifiedBps>other.live.verifiedBps)
 assert(result.score>other.score)
 assert.equal(result.live.coverage,1)
 assert.equal(result.release.provider,'animetosho')
 assert.deepEqual(other.providerIds,{tsukihime:low.id,animetosho:99})
 for(const probe of [other,result]){
  assert(probe.live.contributors>=1&&probe.live.contributors<=probe.live.peers)
  assert(probe.live.connectedFraction>0&&probe.live.connectedFraction<=1)
  assert(probe.live.startupMs>0)
  assert.equal(probe.trackerSource,'announce')
 }
 assert(result.live.tracker?.seeders>=1)
 assert.equal(result.attempts.find(a=>a.id===3).error,'Metadata grace expired')
 assert(elapsed<8000)
 assert.equal(engine.size,1)
 const old={...result.live.tracker,at:Date.now()-600000}
 assert.equal(scoreRelease(result.media,{...result.live,tracker:old}).points.tracker,0)
 assert(result.points.tracker>0)
 const bytes=await readFile(fast)
 assert(result.session.stats().downloaded<bytes.length)
 assert.deepEqual(await buffer(result.session.read(0,65535)),bytes.subarray(0,65536))
 await result.session.stop()
 assert.equal(engine.size,0)
 const middle=await seed(medium,256*1024)
 const upper=await seed(otherVideo,384*1024)
 const four=await createMultiProvider({
  tsukihime:catalog([low]),animetosho:catalog([middle]),
  nyaa:catalog([upper]),nekobt:catalog([high])
 }).discover({aniId:1,episode:2})
 const race=await selectRelease(engine,four,{season:1,sampleMs:1250})
 assert.equal(race.attempts.length,4)
 assert.equal(engine.size,1)
 for(const {provider,live,score} of race.attempts){
  assert(live.contributors>0&&live.coverage===1&&live.measuredMs>=1250)
  assert(live.postHeaderBps>0&&live.verifiedBps>0)
  t.diagnostic(provider+' verified after header '+Math.round(live.postHeaderBps/1024)+' KiB/s, score '+score.toFixed(2))
 }
 assert.equal(race.release.provider,'nekobt')
 assert.deepEqual(await buffer(race.session.read(0,65535)),bytes.subarray(0,65536))
 await race.session.stop()
 assert.equal(engine.size,0)
 // Actual subtitle tracks take priority over an incorrect catalog tag.
 execFileSync(ffmpeg,['-nostdin','-v','error','-i',fast,'-f','srt','-i','pipe:0',
  '-map','0:v','-map','1:s','-c','copy','-metadata:s:s:0','language=ara',arVideo],
  {windowsHide:true,input:'1\n00:00:00,000 --> 00:00:08,000\n\u0645\u0631\u062d\u0628\u0627\n'})
 const arabicSeed=await seed(arVideo,1024*1024)
 const compared=await selectRelease(engine,{...request,releases:[{...high,subtitles:['ara']},arabicSeed]},
  {season:1,sampleMs:1250})
 assert.equal(compared.release.id,arabicSeed.id)
 assert.equal(compared.media.arabic,'embedded')
 assert.equal(compared.attempts.find(a=>a.id===high.id).arabic,'other')
 await compared.session.stop()
 assert.equal(engine.size,0)
 // A connected swarm can provide metadata but take seconds to deliver a
 // verified header. Once another strong choice exists it must not block startup.
 clients[0].throttleUpload(8192)
 const began=performance.now()
 const raced=await selectRelease(engine,{...request,releases:[low,high]},
  {probeMs:2000,maxProbeMs:6000,sampleMs:650})
 const raceMs=Math.round(performance.now()-began)
 await raced.session.stop()
 clients[0].throttleUpload(128*1024)
 const delayed=raced.attempts.find(a=>a.id===low.id)
 t.diagnostic('Slow header alongside ready swarm: '+raceMs+' ms, '+delayed.error)
 assert.equal(raced.release.id,high.id)
 assert.equal(engine.size,0)
 assert(raceMs<4000)
 assert.equal(delayed.error,'Header grace expired')
 await assert.rejects(selectRelease(engine,{...request,episode:9,releases:[high,low]}),
  e=>e.message==='No suitable release'&&e.summary==='2 no exact episode match')
 assert.equal(engine.size,0)
 const unreachable=['a','b','c','d','e','f','1','2'].map((c,i)=>({id:i+10,name:'Demo 1080p H264',infoHash:c.repeat(40)}))
 const recovered=await selectRelease(engine,{...request,releases:[...unreachable,high]},
  {probeMs:1600,sampleMs:400})
 assert.equal(recovered.attempts.length,9)
 assert.ok(recovered.attempts.slice(0,8).every(a=>a.reason==='no peers connected'))
 assert.equal(recovered.release.id,high.id)
 await recovered.session.stop()
 t.diagnostic('Fallback probe group succeeded after eight unreachable hashes')
 await writeFile(bad,Buffer.alloc(70000))
 const offlineBatch=Array.from({length:24},(_,i)=>({...unreachable[0],id:i+50,infoHash:(i+1).toString(16).padStart(40,'0')}))
 const extended=await selectRelease(engine,{...request,releases:[...offlineBatch,high]},
  {probeMs:500,maxProbeMs:5000,sampleMs:400})
 await extended.session.stop()
 assert.equal(extended.attempts.length,25)
 assert.equal(extended.release.id,high.id)
 assert.equal(engine.size,0)
 const invalid=await seed(bad,512*1024)
 await assert.rejects(selectRelease(engine,{...request,releases:[invalid]}),
  e=>e.summary==='1 invalid media'&&e.attempts[0].error==='Unexpected container header')
 execFileSync(ffmpeg,['-nostdin','-v','error','-i',fast,'-t','2','-vf','scale=854:480',
  '-c:v','libx265','-preset','ultrafast','-x265-params','log-level=error',hevc],{windowsHide:true})
 const alternate=await seed(hevc,1024*1024)
 const alternateRequest={...request,releases:[alternate]}
 await assert.rejects(selectRelease(engine,alternateRequest,{preferences:{codecs:['h264']}}),
  e=>e.summary==='1 incompatible codec or size'&&e.attempts[0].error==='Incompatible codec or size')
 const accepted=await selectRelease(engine,{...request,releases:[high,alternate]},
  {preferences:{resolution:480,durationSeconds:1440}})
 assert.equal(accepted.media.codec,'hevc')
 assert.equal(accepted.media.resolution,480)
 await accepted.session.stop()
 t.diagnostic('Invalid container rejected, HEVC restriction and selection passed')
 const abort=new AbortController()
 const waiting=selectRelease(engine,request,{signal:abort.signal})
 setTimeout(()=>abort.abort(),150)
 await assert.rejects(waiting,{name:'AbortError'})
 assert.equal(engine.size,0)
 assert.deepEqual(await readdir(root),[])
})

// Only inspect provider metadata here. The tests above exercise actual isolated swarms.
if(process.env.DEKOY_LIVE_METADATA==='1')test('rank merged live release metadata',async t=>{
 const service=createMultiProvider()
 for(const [aniId,episode] of [[21234,1],[21,892],[154587,1]]){
  const result=await service.discover({aniId,episode})
  t.diagnostic(JSON.stringify(result.providers))
  assert.equal(Object.keys(result.providers).length,5)
  assert.equal(result.partial,false)
  const ranked=rankCandidates(result.releases)
  assert.equal(ranked.length,result.total)
  assert(ranked.length>0&&ranked.every(r=>Number.isFinite(r.prior)))
  assert.equal(new Set(ranked.map(r=>r.release.infoHash)).size,result.total)
  for(let i=1;i<ranked.length;i++){
   const prev=ranked[i-1],next=ranked[i]
   assert(prev.confidence>next.confidence||prev.confidence===next.confidence&&prev.prior>=next.prior)
  }
  const observed=ranked.filter(r=>r.release.tracker).length
  const fresh=ranked.filter(r=>r.trackerSource==='provider').length
  t.diagnostic(JSON.stringify({aniId,episode,unique:ranked.length,observed,fresh}))
 }
})
