const {createSubtitleEngine}=require('./subtitle-engine.cjs')
const {openSubtitles,cleanSrt,candidates}=require('./opensubtitles.cjs')
const {createEpisodeMapping,sharedMapping}=require('./episode-mapping.cjs')
const {randomBytes}=require('node:crypto')
const fs=require('node:fs/promises')
const path=require('node:path')
const os=require('node:os')

function createArabicDiscovery(options={}){
 const mapping=options.request?createEpisodeMapping(options):sharedMapping
 const engine=createSubtitleEngine([openSubtitles],options)
 return async(value,release,cancel)=>{
  const deadline=AbortSignal.timeout(options.timeoutMs??16000)
  const signal=cancel?AbortSignal.any([cancel,deadline]):deadline
  const identity=await mapping.subtitleIdentity(value,signal)
  if(!identity)return
  const result=await engine.find(openSubtitles.id,{identity,release},{signal})
  return result?.text
 }
}
const discover=createArabicDiscovery()
function subtitleSession(value,release,send,lookup=discover){
 const controller=new AbortController()
 let task,file
 async function load(){
  const text=await lookup(value,release,controller.signal)
  if(!text||controller.signal.aborted)return
  const token=randomBytes(16).toString('hex')
  const target=path.join(os.tmpdir(),'dekoy-'+token+'.ar.srt')
  const handle=await fs.open(target,'wx',0o600)
  file=target
  try{await handle.writeFile(text)}finally{await handle.close()}
  if(!controller.signal.aborted)send('arabic '+token+'\n')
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
