const {createSubtitleEngine}=require('./subtitle-engine.cjs')
const {openSubtitles,cleanSrt,candidates}=require('./opensubtitles.cjs')
const {wyzie}=require('./wyzie.cjs')
const {subsource}=require('./subsource.cjs')
const {subdl}=require('./subdl.cjs')
const {animeTosho}=require('./animetosho-subtitles.cjs')
const {createEpisodeMapping,sharedMapping}=require('./episode-mapping.cjs')
const {randomBytes}=require('node:crypto')
const fs=require('node:fs/promises')
const path=require('node:path')
const os=require('node:os')

// Providers already return plain timed SRT. Ignore numbering and wrapping,
// but preserve dialogue, punctuation and cue times (different cuts matter).
function mergeTracks(results){
 const unique=new Map()
 // Keep the strongest release attribution when providers share a track.
 for(const result of results.filter(Boolean).sort((a,b)=>(b.score??0)-(a.score??0))){
  if(!result?.text)continue
  const key=result.text.normalize('NFC').trim().replace(/\r\n?/g,'\n')
   .split(/\n[ \t]*\n+/).map(block=>block.replace(/^\d+\n/,'').replace(/\s+/gu,' ').trim()).join('\n')
  if(!key)continue
  const track=unique.get(key)
  if(!track)unique.set(key,{...result,providers:[result.provider]})
  else if(!track.providers.includes(result.provider))track.providers.push(result.provider)
 }
 return [...unique.values()]
}

function createArabicSearch(options={}){
 const mapping=options.request?createEpisodeMapping(options):sharedMapping
 const sources=[subdl,subsource,wyzie,animeTosho,openSubtitles]
 const engine=createSubtitleEngine(sources,options)
 return async(value,release,cancel,enabled)=>{
  cancel?.throwIfAborted()
  const stop=new AbortController()
  const deadline=AbortSignal.timeout(options.timeoutMs??16000)
  const signal=AbortSignal.any(cancel?[cancel,deadline,stop.signal]:[deadline,stop.signal])
  let identity,grace,lookupSeries,alternatives
  const resolveIdentity=()=>identity??=mapping.subtitleIdentity(value,signal,lookup=>{lookupSeries=lookup})
  async function alternateSeries(){
   await resolveIdentity()
   return alternatives??=lookupSeries?.()??[]
  }
  const results=[]
  const jobs=sources.map(async(provider,index)=>{
   if(enabled&&!enabled.includes(provider.id))return
   let query,usedIdentity=false
   if(provider===animeTosho){
    query={ids:await mapping.mapEpisode(value,{signal}),release,alternateSeries}
   }else if(provider===openSubtitles){
    const mapped=await resolveIdentity()
    if(!mapped)return
    usedIdentity=true
    query={identity:mapped,release}
   }else query={resolveIdentity:()=>{usedIdentity=true;return resolveIdentity()},release}
   // Keep each provider's ranked candidates and retry budget independent.
   let track=await engine.find(provider.id,query,{signal,smart:true})
   if(!track&&usedIdentity&&lookupSeries&&!signal.aborted){
    for(const alternate of await alternateSeries()){
     signal.throwIfAborted()
     track=await engine.find(provider.id,{identity:alternate,release},{signal,smart:true})
     if(track)break
    }
   }
   if(!track||signal.aborted)return
   results[index]=track
   // Allow slower providers to contribute without waiting out a stalled lookup.
   grace??=setTimeout(()=>stop.abort(),options.mergeWindowMs??3500)
  })
  let onAbort
  const stopped=new Promise(resolve=>{
   onAbort=resolve
   signal.addEventListener('abort',onAbort,{once:true})
  })
  try{
   await Promise.race([Promise.allSettled(jobs),stopped])
   cancel?.throwIfAborted()
   return mergeTracks(results)
  }finally{
   clearTimeout(grace)
   signal.removeEventListener('abort',onAbort)
   stop.abort()
  }
 }
}
function createArabicDiscovery(options={}){
 const search=createArabicSearch(options)
 return async(...args)=>{
  const [selected]=await search(...args)
  return options.includeProvider?selected:selected?.text
 }
}
const search=createArabicSearch()
async function discover(value,release,signal){
 const enabled=process.argv.includes('--desktop')?
  await require('./subtitle-settings.cjs').createSubtitleSettings().enabled():undefined
 return search(value,release,signal,enabled)
}
function subtitleSession(value,release,send,lookup=discover){
 const controller=new AbortController()
 let task
 const files=[]
 async function load(){
  const tracks=await lookup(value,release,controller.signal)
  for(const result of Array.isArray(tracks)?tracks:[tracks]){
   if(await attach(result)===false)break
  }
 }
 async function attach(result){
  const text=typeof result==='string'?result:result?.text
  if(!text||controller.signal.aborted)return
  const token=randomBytes(16).toString('hex')
  const target=path.join(os.tmpdir(),'dekoy-'+token+'.ar.srt')
  const handle=await fs.open(target,'wx',0o600)
  files.push(target)
  try{await handle.writeFile(text)}finally{await handle.close()}
  if(!controller.signal.aborted)return send('arabic '+token+'\n',result.provider,files.length-1)
 }
 return {
  request(){return task??=load().catch(()=>{})}, // Subtitle outages must never interrupt playback.
  async close(){
   controller.abort()
   await task
   await Promise.all(files.map(file=>fs.unlink(file).catch(()=>{})))
  }
 }
}
module.exports={createArabicSearch,mergeTracks,createArabicDiscovery,subtitleSession,cleanSrt,candidates}
