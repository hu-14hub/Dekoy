const {createProviderClient,ProviderError}=require('./json-client.cjs')
const {createKeyStore}=require('./subtitle-keys.cjs')
const {matches}=require('./subtitle-archive.cjs')
const {releaseScore,dialogueScore,selectionScore}=require('./subtitle-selection.cjs')

// AnimeTosho already scopes results to a single AniDB episode. Some of its
// attachments use the standalone series numbering rather than the parent.
async function mapAttachments(ranked,query,signal){
 const ids=query.ids
 if(!query.alternateSeries||!ids?.season||ids.season===1&&ids.episode===ids.seasonEpisode)return
 let alternatives
 for(const candidate of ranked){
  const label=candidate.row?.hint?.labels?.[0]
  const marker=label?.match(/\bS(\d{1,2})[ ._-]*E(\d{1,5})\b/i)
  if(!marker||(+marker[1]===ids.season&&+marker[2]===ids.seasonEpisode))continue
  try{alternatives??=await query.alternateSeries()}catch{signal.throwIfAborted();return}
  const mapped=alternatives.find(a=>a.season===+marker[1]&&a.episode===+marker[2]&&matches(label,a,true))
  if(!mapped)continue
  candidate.row={...candidate.row,ids:{...ids,season:mapped.season,seasonEpisode:mapped.episode}}
  // Put probable Arabic tracks within the existing bounded probe budget.
  // The adapter still verifies the actual attachment language and format.
  if(/\b(?:shahid|ara|arabic)\b/i.test(label))candidate.probePriority=60
 }
}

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
  if(smart&&id==='animetosho')await mapAttachments(ranked,query,signal)
  if(smart)ranked.sort((a,b)=>b.match+(b.probePriority||0)-a.match-(a.probePriority||0))
  for(const {row,match} of ranked){
   if(!row?.id||row.language!=='ar'||row.format!=='srt'||seen.has(row.id))continue
   // Alternate series searches must have episode evidence in a label or
   // in the archive member selected by the existing provider adapter.
   if(query.identity?.verifiedSeries&&!row.pack&&!row.requireEpisode&&
      !row.hint?.labels?.some(label=>typeof label==='string'&&matches(label,query.identity,true)))continue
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
