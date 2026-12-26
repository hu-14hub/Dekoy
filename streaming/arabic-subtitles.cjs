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

function createArabicDiscovery(options={}){
 const mapping=options.request?createEpisodeMapping(options):sharedMapping
 const engine=createSubtitleEngine([subdl,subsource,wyzie,animeTosho,openSubtitles],options)
 return async(value,release,cancel)=>{
  const deadline=AbortSignal.timeout(options.timeoutMs??16000)
  const signal=cancel?AbortSignal.any([cancel,deadline]):deadline
  const fallback=AbortSignal.any([signal,AbortSignal.timeout(12500)])
  const resolveIdentity=s=>mapping.subtitleIdentity(value,s)
  const keyed=AbortSignal.any([signal,AbortSignal.timeout(10000)])
  for(const provider of [subdl,subsource,wyzie])try{
   const budget=AbortSignal.any([keyed,AbortSignal.timeout(6000)])
   const result=await engine.find(provider.id,{resolveIdentity,release},{signal:budget})
   if(result)return options.includeProvider?result:result.text
  }catch{
   signal.throwIfAborted()
  }
  // Reserve part of the playback deadline for the existing IMDb fallback.
  // A valid AniDB episode can have no IMDb mapping at all.
  const budget=AbortSignal.any([fallback,AbortSignal.timeout(9000)])
  try{
   const ids=await mapping.mapEpisode(value,{signal:budget})
   const result=await engine.find(animeTosho.id,{ids,release},{signal:budget})
   if(result)return options.includeProvider?result:result.text
  }catch{
   signal.throwIfAborted()
  }
  const identity=await mapping.subtitleIdentity(value,signal)
  if(!identity)return
  const result=await engine.find(openSubtitles.id,{identity,release},{signal})
  return options.includeProvider?result:result?.text
 }
}
const discover=createArabicDiscovery({includeProvider:true})
function subtitleSession(value,release,send,lookup=discover){
 const controller=new AbortController()
 let task,file
 async function load(){
  const result=await lookup(value,release,controller.signal)
  const text=typeof result==='string'?result:result?.text
  if(!text||controller.signal.aborted)return
  const token=randomBytes(16).toString('hex')
  const target=path.join(os.tmpdir(),'dekoy-'+token+'.ar.srt')
  const handle=await fs.open(target,'wx',0o600)
  file=target
  try{await handle.writeFile(text)}finally{await handle.close()}
  if(!controller.signal.aborted)send('arabic '+token+'\n',result.provider)
 }
 return {
  request(){task??=load().catch(()=>{})}, // Subtitle outages must never interrupt playback.
  async close(){
   controller.abort()
   await task
   if(file)await fs.unlink(file).catch(()=>{})
  }
 }
}
module.exports={createArabicDiscovery,subtitleSession,cleanSrt,candidates}
