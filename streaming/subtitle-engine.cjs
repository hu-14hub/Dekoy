const {createProviderClient,ProviderError}=require('./json-client.cjs')
const {createKeyStore}=require('./subtitle-keys.cjs')

const {releaseScore,dialogueScore,selectionScore}=require('./subtitle-selection.cjs')

// One provider per lookup. Each adapter gets its own queue, cooldown and key scope.
// search returns ordered {id, language, format} candidates. download returns clean SRT.
function createSubtitleEngine(factories,{keys=createKeyStore(),timeoutMs=16000,...deps}={}){
 const providers=new Map()
 for(const factory of factories){
  const {id,create}=factory
  if(!/^[a-z][a-z0-9-]{0,39}$/.test(id)||providers.has(id)||typeof create!=='function')
   throw TypeError('Invalid subtitle provider')
  const queue={next:0,until:0,tail:Promise.resolve()}
  const provider=create({
   apiKey:()=>keys.get(id),
   client:options=>createProviderClient({...options,queue},deps)
  })
  if(typeof provider?.search!=='function'||typeof provider.download!=='function')
   throw TypeError('Incomplete subtitle provider')
  providers.set(id,provider)
 }
 async function find(id,query,{signal:cancel,smart=false}={}){
  const provider=providers.get(id)
  if(!provider)throw RangeError('Unknown subtitle provider')
  const deadline=AbortSignal.timeout(timeoutMs)
  const signal=cancel?AbortSignal.any([cancel,deadline]):deadline
  signal.throwIfAborted()
  const rows=await provider.search(query,signal)
  signal.throwIfAborted()
  if(!Array.isArray(rows))throw new ProviderError('Invalid subtitle results')
  // AnimeTosho candidates are torrent metadata, often without Arabic attachments.
  const limit=id==='animetosho'?12:3
  const seen=new Set()
  let best
  const ranked=rows.map(row=>({row,match:smart?releaseScore(query.release,row?.hint):0}))
  if(smart)ranked.sort((a,b)=>b.match-a.match)
  for(const {row,match} of ranked){
   if(!row?.id||row.language!=='ar'||row.format!=='srt'||seen.has(row.id))continue
   seen.add(row.id)
   try{
    const text=await provider.download(row,signal)
    signal.throwIfAborted()
    if(typeof text==='string'&&text.trim()){
     const track={provider:id,language:'ar',format:'srt',text}
     if(!smart)return track
     const quality=dialogueScore(text)
     const score=selectionScore(match,quality)
     if(!best||score>best.score)best={...track,match,quality,score}
     // Retry sparse or suspect dialogue within the provider budget.
     if(quality>=0)return best
    }
   }catch(error){
    signal.throwIfAborted()
    if(error.retryAt||[401,403,429].includes(error.status)){
     if(best)return best
     throw error
    }
   }
   if(seen.size>=limit)break
  }
  return best
 }
 return {find}
}
module.exports={createSubtitleEngine}
