import {buffer} from 'node:stream/consumers'
import {setTimeout as wait} from 'node:timers/promises'
import {mediaDuration} from './subtitle-tracks.mjs'
import {matchEpisode} from './episode-matcher.mjs'
import {describe,scoreRelease,inspectSubtitles} from './release-score.mjs'

function containerMatches(file,bytes){
 if(/\.(mkv|webm)$/i.test(file.name))return bytes.readUInt32BE(0)===0x1a45dfa3
 return bytes.toString('ascii',4,8)==='ftyp'
}

// All providers share the same ranking. Metadata only orders probe batches.
export function rankCandidates(releases,preferences={}){
 const seen=new Set(),candidates=[]
 for(const release of releases){
  const hash=release.infoHash?.toLowerCase()
  if(!hash||seen.has(hash))continue
  seen.add(hash)
  const hints=describe(release)
  // Batch codec and size can refer to other files. Apply hard limits later.
  const evidence=preferences.history?.evidence(release)
  const prior=scoreRelease(hints,{providerTracker:release.tracker,history:evidence?.score},
   {...preferences,maxBytes:Infinity,codecs:[hints.codec]})
  const preferred=!!preferences.resolution&&hints.resolution===preferences.resolution&&release.fileMatch!==false
  candidates.push({release,preferred,cooling:!!evidence?.cooling,arabic:hints.arabic,prior:prior.score,trackerSource:prior.trackerSource})
 }
 function confidence({release:r,arabic}){
  if(r.fileMatch!==undefined)return r.fileMatch?2:-2
  // A generic season label must not put an unconfirmed batch ahead of
  // a single episode advertising Arabic. Keep exact file evidence first.
  if(!r.batch)return /^(ar|ara|arabic)([-_]|$)/i.test(preferences.subtitles??'ar')&&
   ['listed','title'].includes(arabic)?1:0
  if(/\bvol(?:ume)?[ ._-]*\d+/i.test(r.name))return -1
  return /\b(?:batch|complete|season[ ._-]*\d+|s\d+|0*[01]\s*[-~]\s*\d+)\b/i.test(r.name)?1:0
 }
 for(const candidate of candidates)candidate.confidence=confidence(candidate)
 return candidates.sort((a,b)=>a.cooling-b.cooling||b.preferred-a.preferred||b.confidence-a.confidence||b.prior-a.prior)
}

// One engine per service. Caller owns the winning session and must stop it.
export async function selectRelease(engine,discovery,{
 preferences={},season=discovery.numbering?.season,absoluteEpisode=discovery.numbering?.absoluteEpisode,signal,peersFor=()=>[],
 probeMs=9000,maxProbeMs=Math.min(60000,probeMs*3),sampleMs=1500,maxCandidates=60,onBatch=()=>{}
}={}){
 const {episode,anime,releases}=discovery
 if([season,absoluteEpisode].some(v=>v!=null&&(!Number.isSafeInteger(v)||v<0))||
    [preferences.durationSeconds,preferences.maxBytes].some(v=>v!=null&&(!Number.isFinite(v)||v<=0))||
    [preferences.audio,preferences.subtitles].some(v=>v!=null&&typeof v!=='string')||
    (preferences.codecs!=null&&!Array.isArray(preferences.codecs))||
    !Number.isSafeInteger(episode)||episode<0||!Number.isSafeInteger(maxCandidates)||maxCandidates<1||
    maxCandidates>60||!Number.isSafeInteger(maxProbeMs)||maxProbeMs<probeMs||maxProbeMs>60000||!Number.isSafeInteger(probeMs)||probeMs<100||probeMs>60000||
    !Number.isSafeInteger(sampleMs)||sampleMs<1||sampleMs>=probeMs||
    !(Number.isFinite(preferences.resolution??1080)&&(preferences.resolution??1080)>0))
  throw RangeError('Invalid selection request')
 signal?.throwIfAborted()
 const attempts=[]
 let candidates=rankCandidates(releases,preferences)
 const width=Math.min(maxCandidates,4,engine.maxSessions??4)
 if(!Number.isSafeInteger(width)||width<1)throw RangeError('Invalid probe capacity')
 // Give each indexer a turn, including across batches on smaller engines.
 // One merged swarm represents every provider that listed it.
 const represented=new Set()

 function takeBatch(count){
  const batch=[]
  while(batch.length<count){
   const index=candidates.findIndex(({release:r})=>r.provider&&
    (!represented.has(r.provider)||Object.keys(r.providerIds??{}).some(id=>!represented.has(id))))
   if(index<0)represented.clear()
   const [candidate]=candidates.splice(Math.max(0,index),1)
   batch.push(candidate)
   const {provider,providerIds}=candidate.release
   represented.add(provider)
   for(const source of Object.keys(providerIds??{}))represented.add(source)
  }
  return batch.sort((a,b)=>a.order-b.order)
 }
 candidates.forEach((candidate,i)=>candidate.order=i)
 async function probe({release,prior},cutoff,shortenWait){
  // Give competing swarms time to connect. Once we have a viable choice,
  // don't let a dead hash hold playback until the full metadata timeout.
  const attempt={id:release.id,provider:release.provider,providerIds:release.providerIds,prior}
  Object.defineProperty(attempt,'hash',{value:release.infoHash})
  attempts.push(attempt)
  let session,keep=false
  const deadline=new AbortController(),timeout=deadline.signal
  const startedAt=performance.now()
  let timer,metadata=false
  const skip=()=>{
   attempt.reason='faster release available'
   attempt.error=metadata?'Header grace expired':'Metadata grace expired'
   session.stop(cutoff.signal.reason)
  }
  function checkDeadline(){
   if(session.verifying){
    timer=setTimeout(checkDeadline,1000)
    return
   }
   const {peers,downloaded}=session.stats()
   const remaining=maxProbeMs-(performance.now()-startedAt)
   if(remaining>0&&!metadata&&!peers&&!downloaded&&!candidates.length&&active.size<=1&&performance.now()-startedAt<probeMs){
    timer=setTimeout(checkDeadline,Math.ceil(probeMs-(performance.now()-startedAt)))
    return
   }
   if(remaining>0&&(metadata||peers||downloaded)){
    timer=setTimeout(checkDeadline,Math.ceil(remaining))
    return
   }
   attempt.reason=metadata||peers||downloaded?'timed out':'no peers connected'
   deadline.abort(Error('Probe timeout'))
   session.stop(timeout.reason)
  }
  try{
   signal?.throwIfAborted()
   session=engine.open(release,{signal,peers:peersFor(release)})
   const alternatives=candidates.length>0||active.size>0||attempts.length>1
   const initialMs=probeMs===9000&&!preferences.cached&&(alternatives||update)?4000:probeMs
   timer=setTimeout(checkDeadline,initialMs)
   // Metadata alone is not a usable stream. Keep the grace deadline active
   // until verified opening bytes arrive, then let the transfer sample finish.
   cutoff.signal.addEventListener('abort',skip,{once:true})
   const files=await session.ready
   metadata=true
   const mapping=discovery.numbering
   const file=matchEpisode(files,{...mapping,episode,season:season??mapping?.season,
    absoluteEpisode:absoluteEpisode??mapping?.absoluteEpisode,movie:anime.movie,batch:release.batch})
   if(!file||release.cachedFile&&release.cachedFile!==file.name)throw Error('Missing or ambiguous episode')
   const media=describe(release,file)
   if(!scoreRelease(media,{},preferences))throw Error('Incompatible codec or size')
   const started=performance.now()
   const rate=preferences.durationSeconds?file.length/preferences.durationSeconds:512*1024
   const prefix=preferences.preloadSeconds?Math.max(65536,Math.ceil(rate*preferences.preloadSeconds)):undefined
   session.select(file.index,prefix,preferences.resumeFraction)
   const header=await buffer(session.read(0,Math.min(file.length,65536)-1))
   cutoff.signal.removeEventListener('abort',skip)
   if(header.length<12||!containerMatches(file,header))throw Error('Unexpected container header')
   media.duration=mediaDuration(header)
   if(preferences.recovery&&!(Math.abs(media.duration-preferences.durationSeconds)<=1.5))
    throw Error('Unverified release cut')
   inspectSubtitles(media,header)
   attempt.arabic=media.arabic
   const sampling=AbortSignal.any([timeout,...(signal?[signal]:[])])
   const startupMs=performance.now()-startedAt
   const initial=session.availability().verified
   const resumeAt=Math.floor(file.length*(preferences.resumeFraction||0))
   const reusable=preferences.cached&&session.stats(resumeAt).buffered>=Math.min(file.length-resumeAt,rate*2)
   const sampleStart=performance.now()
   let samples=0,connected=0,stats,firstDownloaded
   for(;;){
    stats=session.stats()
    firstDownloaded??=stats.downloaded
    samples++
    if(stats.peers>0)connected++
    const elapsed=performance.now()-sampleStart
    if(stats.state==='complete'||(prefix&&stats.buffered>=prefix))break
    if(reusable&&stats.peers&&session.availability().coverage===1)break
    // Shorten the default probe only after sustained verified delivery well
    // above the required bitrate and enough contiguous data for startup.
    const fastStart=preferences.durationSeconds&&elapsed>=850&&stats.buffered>=rate*2&&
       stats.buffered-initial>=rate*3*elapsed/1000
    if(elapsed>=sampleMs||fastStart){
     // Large movie pieces and late peer bitfields can outlast the normal sample.
     // Give a connected candidate a bounded grace period, never relax validation.
     if((!anime.movie&&!preferences.cached)||(!stats.peers&&!preferences.cached)||cutoff.signal.aborted||elapsed>=sampleMs+3000)break
     const current=session.availability()
     if(current.coverage===1&&(current.verified>initial||stats.downloaded>firstDownloaded))break
    }
    if(session.state!=='downloading')throw Error('Session ended')
    await wait(50,undefined,{signal:sampling})
   }
   const availability=session.availability()
   const end=performance.now()
   const elapsedMs=end-started
   const measuredMs=Math.max(1,end-sampleStart)
   const postHeaderBps=Math.max(0,availability.verified-initial)*1000/measuredMs
   const live={...stats,...availability,history:preferences.history?.evidence(release).score,measuredMs,postHeaderBps,elapsedMs,startupMs,connectedFraction:connected/samples,
    providerTracker:release.tracker,verifiedBps:availability.verified*1000/elapsedMs}
   attempt.live=live
   if(!live.verified||(!live.peers&&live.verified!==file.length))throw Error('No active transfer')
   // A large piece can still be in flight. Raw traffic counts only as
   // liveness, never as verified speed.
   if(!reusable&&!(prefix&&stats.buffered>=prefix)&&live.verified<file.length&&!postHeaderBps&&stats.downloaded<=firstDownloaded&&measuredMs>=1000)
    throw Error('No active transfer')
   if(live.coverage<1)throw Error('Incomplete piece coverage')
   const ranking=scoreRelease(media,live,preferences)
   attempt.score=ranking.score
   attempt.points=ranking.points
   attempt.trackerSource=ranking.trackerSource
   const fast=preferences.durationSeconds?ranking.headroom>=1.3&&postHeaderBps>0:
    Math.min(live.verifiedBps,postHeaderBps)>=512*1024
   if(stats.state==='complete'||fast)shortenWait()
   keep=true
   return {release,file,media,live,...ranking,session,numbering:mapping}
  }catch(error){
   const reasons=new Map([
    ['Missing or ambiguous episode','no exact episode match'],
    ['Incompatible codec or size','incompatible codec or size'],
    ['Unexpected container header','invalid media'],
    ['No active transfer','transfer stalled'],
    ['Incomplete piece coverage','incomplete file availability'],
    ['Metadata timeout','timed out']
   ])
   attempt.reason??=reasons.get(error.message)||'connection failed'
   if(!signal?.aborted&&['no peers connected','transfer stalled','timed out'].includes(attempt.reason))
    preferences.history?.failed(release)
   attempt.error??=timeout.aborted?'Probe timeout':error.message
   return null
  }finally{
   clearTimeout(timer)
   cutoff.signal.removeEventListener('abort',skip)
   if(session&&!keep)await session.stop()
  }
 }
 const active=new Set(),known=new Map(candidates.map(c=>[c.release.infoHash,c.release]))
 const pending=()=>discovery.next?.().then(data=>({data}),error=>({error}))
 let update=pending()
 function accept(data){
  if(!data){update=null;return}
  discovery.numbering=data.numbering??discovery.numbering
  discovery.expanded=data.expanded
  if(data.anime?.movie)anime.movie=true
  for(const row of data.releases){
   if(discovery.excluded?.has(row.infoHash))continue
   const prior=known.get(row.infoHash)
   if(prior){
    Object.assign(prior.providerIds??={},row.providerIds)
    for(const key of ['fileMatch','episodeSubtitles','tracker','group','bytes'])prior[key]??=row[key]
    for(const key of ['audio','subtitles','forcedSubtitles','otherNames']){
     if(row[key]?.length)prior[key]=[...new Set([...(prior[key]??[]),...row[key]])]
    }
    continue
   }
   known.set(row.infoHash,row)
   candidates.push({release:row})
  }
  candidates=rankCandidates(candidates.map(c=>c.release),preferences)
  candidates.forEach((c,i)=>c.order=i)
  update=pending()
 }
 while(attempts.length<maxCandidates&&(candidates.length||update)){
  signal?.throwIfAborted()
  const cutoff=new AbortController()
  let timer
  const shortenWait=()=>{
   timer??=setTimeout(()=>cutoff.abort(Error('Metadata grace expired')),750)
  }
  const results=[]
  let challenged=false
  for(;;){
   // Keep one extra chance for a stronger source if the current result
   // cannot sustain playback. Held winners count against the session cap.
   const challenge=!challenged&&results.length===1&&preferences.durationSeconds&&results[0].headroom<1&&!active.size
   const slots=Math.min(width-active.size-results.length,maxCandidates-attempts.length,candidates.length,challenge?1:width)
   if(slots>0&&(!results.length||challenge)&&!signal?.aborted&&!cutoff.signal.aborted){
    if(challenge)challenged=true
    onBatch(attempts.length+1,attempts.length+slots,Math.min(maxCandidates,attempts.length+candidates.length))
    for(const candidate of takeBatch(slots)){
     const task=probe(candidate,cutoff,shortenWait).then(result=>({task,result}),error=>({task,error}))
     active.add(task)
    }
   }
   if(!active.size&&(results.length||!update||attempts.length>=maxCandidates||signal?.aborted||cutoff.signal.aborted))break
   const event=await Promise.race(update&&!results.length?[...active,update]:active)
   if(event.task){
    active.delete(event.task)
    if(event.result)results.push(event.result)
   }else if(event.error)update=null
   else accept(event.data)
  }
  clearTimeout(timer)
  const valid=results.filter(Boolean).sort((a,b)=>{
   // Prefer a sustainable release before trading picture quality or language
   // against peers. With no episode duration the bitrate is only a guess.
   const tier=r=>r.live.state==='complete'||r.headroom>=1.2?2:r.headroom>=1?1:0
   // Recheck the matched file because a batch title may describe another episode.
   const preferred=r=>!!preferences.resolution&&r.media.resolution===preferences.resolution
   return (preferences.durationSeconds&&tier(b)-tier(a))||preferred(b)-preferred(a)||b.score-a.score
  })
  let winner
  try{
   signal?.throwIfAborted()
   winner=valid.find(({session})=>{
    if(session.state!=='downloading')return false
    const stats=session.stats()
    return stats.state==='complete'||stats.peers>0&&session.availability().coverage===1
   })
  }finally{
   await Promise.all(valid.filter(r=>r!==winner).map(r=>r.session.stop()))
  }
  if(signal?.aborted&&winner)await winner.session.stop()
  signal?.throwIfAborted()
  if(winner){
   await winner.session.retain?.()
   return {...winner,attempts}
  }
 }
 const counts=new Map()
 for(const {reason='lost connection'} of attempts)counts.set(reason,(counts.get(reason)||0)+1)
 const summary=[...counts].map(([reason,n])=>n+' '+reason).join(', ')
 throw Object.assign(Error('No suitable release'),{attempts,summary})
}
