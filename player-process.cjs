const {spawn}=require('node:child_process')
const {createInterface}=require('node:readline')
const path=require('node:path')
const {accents}=require('./settings-schema.js')

const {createMultiProvider,providerNames,validProviders}=require('./streaming/multi-provider.cjs')
const {createResolver,episodeKey}=require('./media-sources.cjs')
const binary=path.join(__dirname,'native','DekoyPlayer','build','bin','DekoyPlayer.exe')
const active=new Set(['playing','paused'])
function validState(s){
 return s?.v===1&&(s.state==='loading'||s.state==='next'||s.state==='previous'||s.state==='completed'||s.state==='ended'||s.state==='stopped'||(
  active.has(s.state)&&[s.position,s.duration,s.volume].every(Number.isFinite)&&
  s.duration>=0&&typeof s.muted==='boolean'&&typeof s.fullscreen==='boolean'))
}
function control(action,value,state){
 if(action==='accent'&&Number.isInteger(state.accentRGB)&&typeof value==='string'&&Object.hasOwn(accents,value))
  return 'accent '+parseInt(accents[value].slice(1),16)
 if(action==='heading'&&state.headingUI===1&&Array.isArray(value)&&value.length===2&&
    value.every(v=>typeof v==='string'&&v.length&&Buffer.byteLength(v)<=200&&!/[\x00-\x1f\x7f]/.test(v)))
  return 'heading '+value.join('\t')
 if(action==='timing'&&['intro','outro'].includes(value?.kind)&&
    Number.isFinite(value.start)&&Number.isFinite(value.end)&&value.start>=0&&
    value.end>value.start&&value.end-value.start<=300&&value.end<=Math.min(state.duration,604800))
  return value.kind+' '+value.start+' '+value.end
 if(action==='cancel-next'&&value===true)return 'cancel-next 1'
 if(action==='countdown'&&typeof value==='boolean')return 'countdown '+Number(value)
 if(action==='navigation'&&Number.isInteger(value)&&value>=0&&value<=3)return 'navigation '+value
 if(['pause','mute','fullscreen'].includes(action)&&typeof value==='boolean')
  return action+' '+Number(value)
 if(Number.isFinite(value)&&value>=0&&(
   (action==='volume'&&value<=100)||(action==='seek'&&state.duration>0&&value<=Math.min(state.duration,604800))))
  return action+' '+value
}

// The browser selects an opaque ID. Only Node can supply a player path or media URL.
function launchPlayer(resolved){
 return spawn(binary,[resolved?'--bridge-source':'--bridge'],{windowsHide:false,stdio:['pipe','pipe','pipe']})
}
// Match the native SubtitlePrefs language order. Automatic prefers Arabic.
async function preferredSubtitles(){
 const codes=['ar','en','ja','ar','es','pt','fr','de','it','zh','ko','ru','hi','tr','id','th','vi','nl','pl','fa']
 if(!process.env.LOCALAPPDATA)return 'ar'
 try{
  const ini=await require('node:fs/promises').readFile(path.join(process.env.LOCALAPPDATA,'Dekoy','subtitles.ini'),'utf8')
  return codes[Number(ini.match(/^Preferred language\s*=\s*(\d+)\s*$/im)?.[1])]??'ar'
 }catch{return 'ar'}
}
// Load the P2P dependencies only on an explicit torrent request.
async function prepareTorrent(discovery,value,signal,{enabled,engineOptions,selectionOptions,durationSeconds,bufferSeconds,movie=false,resumeFraction,preloading=false,excluded=new Set(),stage=()=>{}}={}){
 const started=performance.now()
 const [{createTorrentEngine},{selectRelease},{openStream}]=await Promise.all([
  import('./streaming/torrent-engine.mjs'),import('./streaming/release-selector.mjs'),import('./streaming/stream-server.mjs')
 ])
 const {trackerEvidence,describe}=await import('./streaming/release-score.mjs')
 const lookup=(discovery.progressive??discovery.discover).bind(discovery)
 const result=await lookup(value,{signal,enabled,movie,excluded,cache:engineOptions?.cache,
  resolution:selectionOptions?.preferences?.resolution})
 signal.throwIfAborted()
 let releases=result.releases.filter(r=>!excluded.has(r.infoHash))
 if(!result.total&&result.providers){
  const failure=[result.providers.animetosho?.batchError,...Object.values(result.providers)]
   .find(p=>p?.status===429||p?.status>=500)
  if(failure)throw Object.assign(Error('Source lookup incomplete'),failure)
 }
 if(!releases.length)throw Object.assign(Error('No remaining releases'),{code:excluded.size?'EXHAUSTED':'NO_RELEASES'})
 const connecting=performance.now()
 stage('Connecting to peers')
 const engine=createTorrentEngine({...engineOptions,preloading})
 try{
  const subtitles=await preferredSubtitles()
  if(preloading)resumeFraction=undefined
  const select=(pool,cached=false)=>selectRelease(engine,{...result,excluded,releases:pool},{...selectionOptions,signal,
   preferences:{history:result.history,durationSeconds,subtitles,resumeFraction,cached,rateLimit:engineOptions?.downloadLimit>0?engineOptions.downloadLimit:undefined,
    preloadSeconds:preloading?bufferSeconds||10:0,...selectionOptions?.preferences},
   onBatch(first,last,total){stage('Connecting to peers ('+first+'-'+last+' of '+total+')')}
  })
  let choice
  // A previous quality must not bypass selection after a settings change.
  const height=selectionOptions?.preferences?.resolution
  const matches=height&&releases.filter(r=>describe(r).resolution===height)
  const prior=result.next?null:await engineOptions?.cache?.newest(matches?.length?matches:releases).catch(()=>null)
  try{
   if(prior){
    const previous=releases.find(r=>r.infoHash===prior)
    try{choice=await select([previous],true)}
    catch(error){
     signal.throwIfAborted()
     if(releases.length===1)throw error
     releases=releases.filter(r=>r!==previous)
    }
   }
   choice??=await select(releases,!!result.cached)
  }
  catch(error){
   signal.throwIfAborted()
   if(!error.attempts)throw error
   const tried=new Set(result.releases.map(r=>r.infoHash))
   const remaining=Math.max(0,(selectionOptions?.maxCandidates??60)-error.attempts.length)
   for(const attempt of error.attempts)tried.add(attempt.hash)
   if(!remaining||result.anime?.movie||result.expanded||!result.numbering?.aid||result.numbering.specialTitles)throw error
   stage('Finding best release')
   const extra=await discovery.discover(value,{signal,enabled,expand:true,resolution:height})
   const batches=extra.releases.filter(r=>r.batch&&!tried.has(r.infoHash)&&!excluded.has(r.infoHash)).slice(0,remaining)
   if(!batches.length)throw error
   choice=await select(batches)
  }
  result.cancel?.()
  excluded.add(choice.release.infoHash)
  const selected=performance.now()
  stage('Buffering')
  const group=choice.release.group?.replace(/[\x00-\x1f\x7f-\x9f]/g,' ').trim().slice(0,48)
  const resolution=choice.media.resolution
  const ids=Object.keys(providerNames)
  const providers=ids.filter(id=>Object.hasOwn(choice.release.providerIds??{},id)||choice.release.provider===id)
  const providerMask=providers.reduce((mask,id)=>mask|(1<<ids.indexOf(id)),0)
  const provider=providers.map(id=>providerNames[id]).join(' + ')
  function metrics(stats){
   const tracker=trackerEvidence(stats.tracker,choice.release.tracker)
   const {peers,bytesPerSecond,downloaded,length}=stats
   return {provider,providers,arabic:choice.media.arabic,arabicTrackIds:choice.media.arabicTrackIds,group,resolution,peers,bytesPerSecond,downloaded,length,
    seeders:tracker?.seeders??null,leechers:tracker?.leechers??null,
    trackerSource:tracker?.source??null,partial:!!result.partial}
  }
  const stream=await openStream(choice,{signal,durationSeconds,bufferSeconds,resumeFraction,onBuffer(stats,target){
   stage('Buffering',{...metrics(stats),buffered:stats.buffered,target})
  }})
  result.history?.success(choice.release,choice.headroom)
  if(result.history&&!preloading)await engineOptions?.cache?.remember?.(value,choice,result).catch(()=>{})
  if(preloading)stream.session.hold(true)
  const times={connecting,selected,...choice.session.timings,playable:performance.now()}
  const timing=Object.fromEntries(Object.entries(times).map(([k,v])=>[k+'Ms',Math.round(v-started)]))
  timing.rebufferMs=0
  let starving
  function sampleFrame(update){
   const now=performance.now()
   if(update.frameAgeMs>=0)timing.firstFrameMs??=Math.max(0,Math.round(now-started-update.frameAgeMs))
   if(starving!=null)timing.rebufferMs+=Math.round(now-starving)
   starving=timing.firstFrameMs!=null&&update.state==='playing'&&update.starved?now:null
  }
  return {...stream,duration:choice.media.duration,timing,sampleFrame,headroom:choice.headroom,group,resolution,providerMask,metrics,subtitleRelease:{name:choice.file.name,group,resolution,animeToshoId:choice.release.providerIds?.animetosho}}
 }catch(error){
  result.cancel?.()
  await engine.close()
  throw error
 }
}
// Share the native player's [Subtitles] preference without changing its other rows.
// Windows profile files are either single-byte or BOM-prefixed UTF-16LE.
async function syncPreference(enabled,root){
 if(enabled!==undefined&&typeof enabled!=='boolean')throw Error('Invalid AutoSync preference')
 const fs=require('node:fs/promises')
 const dir=path.join(root,'Dekoy')
 const file=path.join(dir,'subtitles.ini')
 let bytes
 try{bytes=await fs.readFile(file)}catch(error){
  if(error.code!=='ENOENT')throw error
  bytes=Buffer.alloc(0)
 }
 const encoding=bytes[0]===255&&bytes[1]===254?'utf16le':'latin1'
 const lines=bytes.toString(encoding).split(/\r?\n/)
 const header=lines.findIndex(line=>line.trim().toLowerCase()==='[subtitles]')
 let end=header+1
 if(header<0)end=lines.length
 else while(end<lines.length&&!lines[end].trim().startsWith('['))end++
 const find=key=>lines.findIndex((line,i)=>i>header&&header>=0&&i<end&&line.split('=')[0].trim().toLowerCase()===key)
 const index=find('autosync'),prior=find('previousautosync')
 const read=i=>Number.parseInt(lines[i]?.split('=')[1],10)
 const mode=[1,2].includes(read(index))?read(index):0
 if(enabled===undefined||enabled===(mode!==2))return mode
 const next=enabled?(read(prior)===1?1:0):2
 if(header<0)lines.splice(end++,0,'[Subtitles]')
 if(index>=0)lines[index]='AutoSync='+next
 else lines.splice(end++,0,'AutoSync='+next)
 if(!enabled){
  if(prior>=0)lines[prior]='PreviousAutoSync='+mode
  else lines.splice(end,0,'PreviousAutoSync='+mode)
 }
 await fs.mkdir(dir,{recursive:true})
 const tmp=file+'.'+require('node:crypto').randomUUID()
 try{
  await fs.writeFile(tmp,lines.join('\r\n').replace(/(?:\r\n)+$/,'')+'\r\n',{encoding,flag:'wx'})
  await fs.rename(tmp,file)
 }finally{await fs.rm(tmp,{force:true})}
 return next
}
// Use decoder time, not total bytes downloaded: a seek can leave holes in the file.
function streamHealth(update,stats){
 const remaining=update.duration-update.position
 const complete=stats.state==='complete'
 const playing=update.state==='playing'&&update.position>0
 const ahead=update.cacheSeconds||0
 const predicted=stats.risk>=.35&&ahead<9&&stats.speed<stats.rate&&stats.buffered<stats.rate*4
 const slow=playing&&!complete&&remaining>8&&(update.starved||predicted||
  (ahead<3&&stats.speed<stats.rate*.75&&stats.buffered<stats.rate*2))
 const spare=playing&&remaining>0&&remaining<=90&&!update.starved&&
  (complete||ahead>=Math.min(25,remaining)&&stats.speed>=stats.rate*1.5)
 return {slow,spare,complete,predicted}
}

function createPlayer(launch=launchPlayer,resolve=createResolver(),discovery,prepareStream=prepareTorrent,{preferencesOnly=false,playbackCache}={}){
 const root=process.env.LOCALAPPDATA
 let cacheJob
 let network
 function cache(){
  return cacheJob??=playbackCache?Promise.resolve(playbackCache):
   import('./streaming/playback-cache.mjs').then(({createPlaybackCache})=>
    createPlaybackCache(path.join(root||require('node:os').homedir(),'Dekoy','PlaybackCache')))
 }
 const settings=process.argv.includes('--desktop')?require('./streaming/subtitle-settings.cjs').createSubtitleSettings(root):null
 let syncQueue=Promise.resolve()
 const releaseLookup=discovery??createMultiProvider()
 let torrent=null,warm
 const retiring=new Set()
 function discardNext(){
  if(!warm)return
  const entry=warm
  warm=null
  clearTimeout(entry.expiry)
  entry.controller.abort()
  const cleanup=entry.stream?entry.stream.close():entry.pending
  retiring.add(cleanup)
  cleanup.finally(()=>retiring.delete(cleanup)).catch(()=>{})
 }
 function preload(job,episode,durationSeconds){
  const value={aniId:job.value.aniId,episode}
  const controller=new AbortController(),excluded=new Set()
  const entry=warm={controller,excluded,value,owner:job.token,settings:job.settings}
  // Limit speculative traffic to a single candidate at a time and a short
  // prefix. Never queue another episode recursively or launch a second player.
  entry.expiry=setTimeout(discardNext,120000).unref()
  entry.pending=prepareStream(releaseLookup,value,controller.signal,{...job.options,enabled:job.enabled,excluded,
   preloading:true,durationSeconds,engineOptions:{...job.options.engineOptions,maxSessions:1},
   selectionOptions:{...job.options.selectionOptions,maxCandidates:3}
  }).then(stream=>{
   if(entry!==warm)return stream.close()
   entry.stream=stream
   stream.session.done.then(()=>{if(entry===warm)discardNext()})
  }).catch(()=>{if(entry===warm)discardNext()})
 }
 function monitor(job,update){
  if(update.nextCanceled){job.next=null;discardNext()}
  const now=performance.now()
  if(now<job.sampleAt)return
  job.sampleAt=now+500
  const stats=job.stream.stats()
  const {slow,spare,complete,predicted}=streamHealth(update,stats)
  if(warm&&(update.starved||update.duration-update.position>100||
     !complete&&update.cacheSeconds<8&&update.duration-update.position>10))discardNext()
  if(job.next!=null&&spare&&!warm&&(complete||!(job.options.engineOptions?.downloadLimit>0))){
   preload(job,job.next,update.duration)
   job.next=null
  }
  if(!slow){
   job.slowSince=null
   job.probe?.abort()
   return
  }
  job.slowSince??=now
  if(job.attempt>=3||job.probe||now<job.retryAt||now-job.slowSince<(update.starved?2000:predicted?2500:6000))return
  // Keep the original stream alive until a distinct, sustainable alternative
  // is ready. Cancel speculative work if the active playback recovers.
  const probe=job.probe=new AbortController()
  const excluded=new Set(job.excluded)
  const deadline=setTimeout(()=>probe.abort(),20000).unref()
  const signal=AbortSignal.any([probe.signal,job.controller.signal])
  job.probing=prepareStream(releaseLookup,job.value,signal,{...job.options,enabled:job.enabled,excluded,
   bufferSeconds:job.options.bufferSeconds||2,
   durationSeconds:update.duration,resumeFraction:update.position/update.duration,engineOptions:{...job.options.engineOptions,maxSessions:1},
   selectionOptions:{...job.options.selectionOptions,maxCandidates:3,
    preferences:{...job.options.selectionOptions?.preferences,recovery:true}}
  }).then(stream=>{
   if(signal.aborted||job!==torrent||!processHandle||job.failed||state.state!=='playing'||
      !(stream.headroom>=1.2)||Math.abs(state.position-update.position)>7||
      !(Math.abs(stream.duration-update.duration)<=1.5)||
      !streamHealth(state,job.stream.stats()).slow)return stream.close()
   job.replacement=stream
   job.excluded=excluded
   job.failed=true
   processHandle.kill()
  }).catch(()=>{}).finally(()=>{
   clearTimeout(deadline)
   job.retryAt=performance.now()+20000
   job.probe=null
  })
 }
 async function releaseTorrent(job){
  if(!job)return
  job.controller.abort()
  if(job.replacement)await job.replacement.close()
  if(job.stream)await job.stream.close()
  await Promise.allSettled([...retiring,job.probing])
  if(torrent===job)torrent=null
 }
 function startTorrent(token,value,prepare,enabled,options,previous){
  // Episode length can differ from the previous estimate without changing
  // the selected providers, language, resolution, cap or buffer preference.
  const settings=JSON.stringify([enabled,options.selectionOptions,options.engineOptions,options.bufferSeconds])
  let cached
  if(warm?.stream&&warm.owner===previous&&warm.settings===settings&&
     episodeKey(warm.value)===episodeKey(value)&&warm.stream.session.state==='downloading'){
   cached=warm
   clearTimeout(warm.expiry)
   warm=null
   cached.stream.session.hold(false)
  }else discardNext()
  const job=torrent={controller:cached?.controller??new AbortController(),excluded:cached?.excluded??new Set(),
   replacement:cached?.stream,settings,attempt:0,token,value,prepare,enabled,options}
  owner=token
  heartbeat()
  attemptTorrent(job)
 }
 async function attemptTorrent(job){
  const {signal}=job.controller
  const before=job.excluded.size
  const stage=(phase,transfer)=>{
   if(!signal.aborted)state={state:'loading',phase,attempt:job.attempt,transfer}
  }
  job.attempt++
  stage('Finding best release')
  try{
   const stream=job.stream=job.replacement??await prepareStream(releaseLookup,job.value,signal,{...job.options,enabled:job.enabled,excluded:job.excluded,stage})
   job.replacement=null
   signal.throwIfAborted()
   stream.session.done.then(()=>{
    if(torrent===job&&job.stream===stream&&!signal.aborted&&processHandle&&state.state!=='stopping'){
     job.failed=true
     processHandle.kill()
    }
   })
   start(job.token,stream.url,job.prepare||!!job.resume)
   if(processHandle)return
   job.message=state.message
  }catch(error){
   if(!signal.aborted&&job.excluded.size>before&&job.attempt<3)return attemptTorrent(job)
   if(!signal.aborted)job.message=error.status===429?'Release discovery is rate limited. Try again later.':
    error.status===404?'No episode mapping from the selected providers.':
    error.code==='ERR_MODULE_NOT_FOUND'?'Streaming dependencies are missing.':
    error.code==='NO_RELEASES'?'No playable releases listed for this episode.':
    error.code==='EXHAUSTED'?'All selected releases failed to start. Try another source.':
    error.summary?'No playable release found. '+error.summary+'.':
    error.name==='TimeoutError'||error.cause?.name==='TimeoutError'||error.status===504?
     (job.excluded.size>before?'Stream buffering timed out. Try another source.':'Release discovery timed out. Retry later.'):
    error.status?'Release discovery unavailable. Try again later.':
    'No playable release found. Retry or choose another source.'
  }
  clearTimeout(expiry)
  await releaseTorrent(job)
  state=job.message?{state:'error',message:job.message}:{state:'stopped'}
 }
 let processHandle=null,owner=null,state={state:'idle'},expiry,deadline,watchdog
 function failure(message){
  if(torrent&&processHandle){
   torrent.failed=true
   state={state:'loading',phase:'Buffering',attempt:torrent.attempt}
  }else state={state:'error',message}
  processHandle?.kill()
 }
 function stop(advancing=false){
  if(advancing!==true)discardNext()
  torrent?.probe?.abort()
  if(state.state==='stopping')return
  if(!processHandle){
   if(torrent){
    state={state:'stopping'}
    torrent.controller.abort()
   }
   return
  }
  clearTimeout(watchdog)
  state={state:'stopping'}
  processHandle.stdin.end('stop\n')
  deadline=setTimeout(()=>processHandle?.kill(),3000)
 }
 function heartbeat(){
  clearTimeout(expiry)
  expiry=setTimeout(stop,120000)
  expiry.unref()
 }
 function start(token,source,prepare=false,episode=torrent?.value){
  if(!torrent)discardNext()
  owner=token
  state=torrent?{state:'loading',phase:'Buffering',attempt:torrent.attempt}:{state:source?'loading':'opening'}
  let child
  try{child=launch(Boolean(source))}catch{return failure('Cannot launch Dekoy Player. Check the native build.')}
  const job=torrent
  let alternatives=false,searchStarted=false,providerAware=false,subdlSupported=false,subsourceSupported=false,wyzieSupported=false
  const subtitles=episode&&require('./streaming/arabic-subtitles.cjs').subtitleSession(episode,job?.stream?.subtitleRelease??{name:source&&path.isAbsolute(source)?path.basename(source):''},(line,provider,index)=>{
   if(index)line=line.replace(/^arabic /,'alternate-'+provider+' ')
   if(wyzieSupported&&provider==='wyzie')line=line.replace(/^arabic /,'arabic-wyzie ')
   if(subsourceSupported&&provider==='subsource')line=line.replace(/^arabic /,'arabic-subsource ')
   if(subdlSupported&&provider==='subdl')line=line.replace(/^arabic /,'arabic-subdl ')
   if(providerAware&&provider==='animetosho')line=line.replace(/^arabic /,'arabic-tosho ')
   if(child===processHandle&&child.stdin.writable&&!terminal&&!['stopping','error'].includes(state.state))child.stdin.write(line)
   return alternatives
  })
  processHandle=child
  heartbeat()
  let errorText='',terminal=null,nextStats=0
  let restored=false
  child.on('error',err=>failure(err.code==='ENOENT'?'Build Dekoy Player before opening a local video.':'Unable to start the native player.'))
  child.stdin.on('error',()=>{}) // close reports the final exit status, including broken pipes
  if(source){
   const bytes=Buffer.from(source,'utf8')
   const length=Buffer.alloc(4)
   length.writeUInt32LE(bytes.length)
   // Queue pause with the private source frame before loading a resumed episode.
   child.stdin.write(Buffer.concat([length,bytes,Buffer.from(prepare?'pause 1\n':'')]))
   watchdog=setTimeout(()=>failure('Player did not start. Check the media source.'),20000)
  }
  child.stderr?.setEncoding('utf8')
  child.stderr?.on('data',data=>{errorText=(errorText+data).slice(-512)})
  const lines=createInterface({input:child.stdout,crlfDelay:Infinity})
  lines.on('line',line=>{
   if(state.state==='error'||state.state==='stopping')return
   let update
   try{update=JSON.parse(line)}catch{}
   if(!validState(update))return failure('Unexpected player response. Rebuild Dekoy Player.')
   if(update.state!=='loading'&&!active.has(update.state)){
    terminal=update.state
    if(!job?.replacement)job?.probe?.abort()
    return
   }
   job?.stream.heartbeat(update.duration,update.position)
   job?.stream.sampleFrame?.(update)
   if(job){
    if(job.failed)return
    // Older native builds reject unknown commands. Only send to opt-in players.
    if(update.transferUI===1&&performance.now()>=nextStats&&job.stream.session.state==='downloading'&&
       child.stdin.writable&&child.stdin.writableLength<1024){
     nextStats=performance.now()+500
     const stats=job.stream.stats()
     const {peers,bytesPerSecond,downloaded,length}=stats
     const group=Array.from(job.stream.group||'').slice(0,18).join('')
     const percent=Math.min(100,Math.floor(100*downloaded/Math.max(1,length)))
     const fields=[peers,Math.round(bytesPerSecond/1024),percent]
     const extended=[1,2,3].includes(update.providerUI)&&job.stream.metrics
     if(extended){
      const {seeders}=job.stream.metrics(stats)
      const mask=job.stream.providerMask&(update.providerUI>=3?31:update.providerUI===2?15:3)
      fields.push(mask,seeders!=null&&seeders<=10000000?seeders+1:0,job.attempt)
     }
     child.stdin.write((extended?'transfer2 ':'transfer ')+fields.join(' ')+' '+group+'\n')
    }
    if(update.state==='loading'&&!job.started)return // keep the startup deadline
    if(active.has(update.state)){
     if(!job.started&&job.resume){
      if(update.state!=='paused')return
      const {position,muted,fullscreen,paused,audioLang,subLang,playbackSpeed,volume}=job.resume
      if(update.audioLang!==undefined){
       const restore=(key,value)=>child.stdin.write('resume-'+key+' '+value+'\n')
       if(/^[a-z]{2,3}$/.test(audioLang))restore('audio',audioLang)
       if(/^[a-z]{2,3}$/.test(subLang))restore('sub',subLang)
       if(playbackSpeed>=.1&&playbackSpeed<=4)restore('speed',playbackSpeed)
       if(volume>=0&&volume<=100)child.stdin.write('volume '+volume+'\n')
      }
      const seek=Math.max(0,Math.min(position,update.duration-.5))
      child.stdin.write('seek '+seek+'\nmute '+Number(muted)+'\nfullscreen '+Number(fullscreen)+'\npause '+Number(paused)+'\n')
      restored=true
      job.started=true
      return
     }
     job.started=true
     if(restored)update.restored=true
     job.resume={position:update.position,audioLang:update.audioLang,subLang:update.subtitleId===0&&update.subtitleSearchDone?'off':update.subLang,
      playbackSpeed:update.playbackSpeed,volume:update.volume,muted:update.muted,fullscreen:update.fullscreen,paused:update.state==='paused'}
     monitor(job,update)
    }
    update.attempt=job.attempt
    if(update.state==='loading')update.phase='Buffering'
   }
   providerAware=update.subtitleProviders===true
   subdlSupported=update.subdlSupported===true
   subsourceSupported=update.subsourceSupported===true
   wyzieSupported=update.wyzieSupported===true
   if(subtitles&&update.subtitleAlternates&&!alternatives){
    alternatives=true
    if(child.stdin.writable)child.stdin.write('arabic-search ready\n')
   }
   if(subtitles&&update.needsArabic===true&&!searchStarted){
    searchStarted=true
    subtitles.request().then(()=>{
     if(alternatives&&child===processHandle&&child.stdin.writable)child.stdin.write('arabic-search done\n')
    })
   }
   state=update
   clearTimeout(watchdog)
   watchdog=setTimeout(()=>failure('Player stopped responding.'),15000)
  })
  child.once('close',async code=>{
   clearTimeout(watchdog)
   clearTimeout(deadline)
   clearTimeout(expiry)
   if(subtitles)await subtitles.close()
   if(job){
    if(!job.replacement)job.probe?.abort()
    processHandle=null
    const stream=job.stream
    job.stream=null
    // A dropped HTTP connection can look like EOF to MPV before session.done resolves.
    const interrupted=stream.session.state!=='downloading'&&terminal==='ended'
    await stream.close()
    const failed=job.failed||interrupted||code!==0||!terminal
    // A UI "Next" stops the child before it can report a terminal snapshot.
    if(!job.advancing&&(failed||!(terminal==='next'||terminal==='ended')))discardNext()
    else if(warm){
     clearTimeout(warm.expiry)
     warm.expiry=setTimeout(discardNext,8000).unref()
    }
    if(failed&&state.state!=='stopping'&&job.attempt<3&&job.excluded.size){
     job.started=job.failed=false
     heartbeat()
     return attemptTorrent(job)
    }
    await releaseTorrent(job)
    if(failed&&state.state!=='stopping')state={state:'error',message:'Playback failed. Retry or choose another source.'}
   }
   processHandle=null
   if(state.state==='error')return
   if(state.state==='stopping')state={state:'stopped'}
   else if(code===0&&terminal)state={state:terminal}
   else state={state:'error',message:source?'Cannot play this source. Check the file or authorized URL and try again.':errorText.trim()||'Player exited unexpectedly. Check the native build and media file.'}
  })
 }
 async function handle(req,res){
  const reply=(code,data)=>{
   res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'})
   res.end(JSON.stringify(data))
  }
  const token=req.headers['x-dekoy-session']
  if(req.method!=='POST'||req.headers.origin!=='http://'+req.headers.host||
     req.headers['content-type']!=='application/json'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(token||''))
   return reply(403,{message:'Local session required.'})
  let body='',request
  try{
   for await(const chunk of req){
    if(body.length+chunk.length>(settings?4096:512))return reply(413,{message:'Request too large.'})
    body+=chunk
   }
   request=JSON.parse(body)
  }catch{return reply(400,{message:'Invalid player request.'})}
  if(request?.v!==1||Object.keys(request).some(k=>!['v','action','value'].includes(k)))
   return reply(400,{message:'Unsupported player request.'})
  const {action}=request
  if(preferencesOnly&&!['preferences','sync-preference','subtitle-settings','subtitle-enabled','state','sources'].includes(action))
   return reply(403,{message:'Account preview only. Playback and credentials are disabled.'})
  let {value}=request
  if(action!=='subtitle-key'&&body.length>512)return reply(413,{message:'Request too large.'})
  if(action==='playback-cache'){
   if(![2,5,10,20].includes(value?.limit)||!Number.isSafeInteger(value.other)||value.other<0||
      typeof value.clear!=='boolean')return reply(400,{message:'Invalid cache policy.'})
   try{
    const storage=await cache()
    if(value.clear)await storage.clear()
    const bytes=await storage.configure(Math.max(0,value.limit*1e9-value.other))
    return reply(200,{bytes})
   }catch{return reply(503,{message:'Playback cache unavailable.'})}
  }
  if(action==='network-cost'&&value===undefined){
   if(process.platform!=='win32')return reply(200,{metered:false,unmetered:true})
   const script='$p=[Windows.Networking.Connectivity.NetworkInformation,Windows.Networking.Connectivity,ContentType=WindowsRuntime]::GetInternetConnectionProfile(); if($p){$p.GetConnectionCost().NetworkCostType.ToString()}'
   return require('node:child_process').execFile('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,timeout:3500},(err,out)=>{
    const cost=err?'':out.trim()
    reply(200,{metered:/^(Fixed|Variable)$/i.test(cost),unmetered:/^Unrestricted$/i.test(cost)})
   })
  }
  if(action==='preferences'){
   const task=syncQueue.then(()=>require('./player-preferences.cjs').preferences(value,root))
   syncQueue=task.catch(()=>{})
   try{return reply(200,await task)}catch{return reply(400,{message:'Player settings unavailable.'})}
  }
  if(settings&&action==='sync-preference'){
   const task=syncQueue.then(()=>syncPreference(value,root))
   syncQueue=task.catch(()=>{})
   try{return reply(200,{mode:await task})}
   catch{return reply(400,{message:'AutoSync preference unavailable.'})}
  }
  if(settings&&['subtitle-settings','subtitle-enabled','subtitle-key','subtitle-remove'].includes(action)){
   try{return reply(200,{providers:await settings.run(action,value)})}
   catch{return reply(400,{message:'Could not update subtitle providers.'})}
  }
  let enabled
  if(['releases','torrent','torrent-prepare'].includes(action)&&value&&Object.hasOwn(value,'providers')){
   enabled=value.providers
   if(!validProviders(enabled))return reply(400,{message:'Select at least one valid provider.'})
   delete value.providers
  }
  if(value!==undefined&&(['stop','state'].includes(action)||(action==='open'&&!episodeKey(value))))return reply(400,{message:'Unexpected argument.'})
  if(action==='releases'){
   if(!episodeKey(value))return reply(400,{message:'Invalid episode request.'})
   const controller=new AbortController()
   res.once('close',()=>controller.abort())
   try{
    const result=await releaseLookup.discover(value,{signal:controller.signal,enabled})
    // Release metadata is not a playback source. Keep hashes on the Node side.
    return reply(200,{...result,releases:result.releases.map(({infoHash,...metadata})=>metadata)})
   }catch(error){
    if(res.destroyed)return
    if(error.retryAt)res.setHeader('Retry-After',Math.max(1,Math.ceil((error.retryAt-Date.now())/1000)))
    const code=error.name==='TimeoutError'?504:[404,429,503,504].includes(error.status)?error.status:502
    return reply(code,{message:code===404?'No episode mapping.':'Release discovery unavailable.'})
   }
  }
  if(action==='torrent'||action==='torrent-prepare'){
   const options={}
   const previous=value?.previous
   if(previous!==undefined){
    if(typeof previous!=='string'||previous!==owner)return reply(403,{message:'Invalid episode handoff.'})
    delete value.previous
   }
   if(value&&Object.hasOwn(value,'stream')){
    const opts=value.stream
    if(!opts||![0,480,720,1080].includes(opts.height)||![0,2,5,10].includes(opts.cap)||![0,10,20,30].includes(opts.buffer))
     return reply(400,{message:'Invalid stream options.'})
    options.engineOptions={downloadLimit:opts.cap?opts.cap*1000000:-1}
    const preferences=opts.height?{resolution:opts.height}:{adaptiveQuality:true}
    if(['ja','en','ar'].includes(opts.audio))preferences.audio=opts.audio
    options.selectionOptions={preferences}
    options.bufferSeconds=opts.buffer
    if(Number.isFinite(opts.resumeFraction)&&opts.resumeFraction>0&&opts.resumeFraction<1)
     options.resumeFraction=opts.resumeFraction
    if(opts.movie===true&&value.episode===1)options.movie=true
    if(Number.isInteger(opts.minutes)&&opts.minutes>0&&opts.minutes<=600)options.durationSeconds=opts.minutes*60
    delete value.stream
   }
   if(!episodeKey(value))return reply(400,{message:'Invalid episode request.'})
   if(prepareStream===prepareTorrent||playbackCache){
    options.engineOptions??={}
    options.engineOptions.cache=await cache()
    network??=require('./streaming/peer-network.mjs').createNetwork()
    options.engineOptions.network=network
   }
   if(processHandle||torrent)return reply(409,{message:'Player is busy.'})
   startTorrent(token,value,action==='torrent-prepare',enabled,options,previous)
   return reply(200,state)
  }
  if(action==='sources'||action==='play'||action==='prepare'){
   if(!episodeKey(value,action!=='sources'))return reply(400,{message:'Invalid episode request.'})
   let result
   try{result=await resolve(value)}catch{return reply(503,{message:'Source lookup failed.'})}
   if(action==='sources')return reply(200,{
    sources:result.sources.map(({id,label,location})=>({id,label,remote:/^https?:/i.test(location)})),warning:result.warning
   })
   if(processHandle||torrent)return reply(409,{message:'Stop the current video before playing another.'})
   const match=result.sources.find(s=>s.id===value.source)
   if(!match)return reply(410,{message:result.warning||'Source changed or unavailable. Refresh sources.'})
   if(res.destroyed)return
   start(token,match.location,action==='prepare',{aniId:value.aniId,episode:value.episode})
  }else if(action==='open'){
   if(processHandle||torrent)return reply(409,{message:'Dekoy Player is already open.'})
   start(token,undefined,false,value)
  }else{
   if(owner!==token)return reply(403,{message:'This playback session has ended.'})
   if((processHandle||torrent)&&state.state!=='stopping')heartbeat()
   if(action==='preload'){
    if(!torrent||!active.has(state.state)||!processHandle||!episodeKey(value)||
       value.aniId!==torrent.value.aniId||value.episode<=torrent.value.episode)
     return reply(409,{message:'Cannot preload this episode.'})
    if(!warm)torrent.next=value.episode
    return reply(200,{ok:true})
   }
   if(action==='stop-next'&&torrent&&processHandle&&active.has(state.state)){
    torrent.advancing=true
    stop(true)
   }else if(action==='stop')stop()
   else if(action!=='state'){
    const command=control(action,value,state)
    if(!command)return reply(400,{message:'Invalid playback control.'})
    if(!processHandle||!active.has(state.state))return reply(409,{message:'Player is not ready.'})
    if(processHandle.stdin.writableLength>4096)return reply(429,{message:'Player is busy.'})
    if(torrent&&action==='cancel-next'){torrent.next=null;discardNext()}
    processHandle.stdin.write(command+'\n')
   }
  }
  // Keep the bearer URL and peer addresses inside Node.
  if(action==='state'&&torrent?.stream?.session.state==='downloading'){
   const stats=torrent.stream.stats()
   const {downloaded,length,peers,bytesPerSecond,requests}=stats
   const metrics=torrent.stream.metrics?.(stats)??{group:torrent.stream.group,
    resolution:torrent.stream.resolution,downloaded,length,peers,bytesPerSecond}
   // Once the listener is open, the verified startup target has been met.
   // HTTP range probes can reset the read cursor while MPV opens the file.
   const {buffered,target}=torrent.started?stats:
    {buffered:torrent.stream.initialTarget,target:torrent.stream.initialTarget}
   return reply(200,{...state,transfer:{...metrics,requests,buffered,target,timing:torrent.stream.timing,
    preload:warm?.stream?'ready':warm?'loading':undefined,recovering:!!torrent.probe}})
  }
  reply(200,state)
 }
 return {handle,stop,shutdown(){network?.close();stop()}}
}
module.exports={createPlayer,prepareTorrent}
