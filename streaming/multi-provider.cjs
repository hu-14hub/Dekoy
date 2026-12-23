const {createDiscovery}=require('./release-discovery.cjs')
const {createAnimeToshoDiscovery}=require('./animetosho-discovery.cjs')
const {ProviderError}=require('./json-client.cjs')
const {episodeKey}=require('../media-sources.cjs')

function failure(error){
 const status=error?.name==='TimeoutError'?504:
  [404,409,429,502,503,504].includes(error?.status)?error.status:502
 return {status,retryAt:error?.retryAt||0}
}

// Keep provider IDs separate. Only the v1 info hash identifies the same torrent.
function merge(unique,source,row){
 const key=row.infoHash.toLowerCase()
 const existing=unique.get(key)
 if(!existing){
  unique.set(key,{...row,infoHash:key,provider:source,providerIds:{[source]:row.id}})
  return
 }
 existing.providerIds[source]??=row.id
 for(const field of ['group','bytes','fileCount'])existing[field]??=row[field]
 if(row.tracker&&(!existing.tracker||row.tracker.at>existing.tracker.at))existing.tracker=row.tracker
}

function createMultiProvider({tsukihime=createDiscovery(),animetosho=createAnimeToshoDiscovery()}={}){
 const sources={tsukihime,animetosho}
 async function discover(value,{signal}={}){
  if(!episodeKey(value))throw RangeError('Invalid episode')
  signal?.throwIfAborted()
  const deadline=AbortSignal.timeout(25000)
  const combined=signal?AbortSignal.any([signal,deadline]):deadline
  // Await both independently. Process results in stable priority order regardless of arrival.
  let numbering
  const results=await Promise.all(Object.entries(sources).map(async ([source,provider])=>{
   try{
    const data=await provider.discover(value,{signal:combined,onMapping:ids=>{numbering=ids}})
    return {source,data}
   }catch(error){return {source,error:failure(error)}}
  }))
  signal?.throwIfAborted()
  const providers={},unique=new Map(),anime={aniId:value.aniId}
  let scanned=0,truncated=false,duplicates=0,eid
  const errors=[]
  const extra=/(?:^|[\s._\[\]()-])(?:ova|oad|specials?|recap|bonus|ncop|nced|s0{1,2}[ ._-]*e)\d*(?=$|[\s._\[\]()-])/i
  for(const {source,data,error} of results){
   if(error){
    errors.push(error)
    providers[source]=error
    continue
   }
   Object.assign(anime,data.anime)
   if(data.eid)eid=data.eid
   scanned+=data.scanned
   truncated||=data.truncated
   let accepted=0
   for(const row of data.releases){
    // Some regular episode buckets contain mislabeled season-zero recaps.
    if(value.episode>0&&extra.test(row.name))continue
    accepted++
    const before=unique.size
    merge(unique,source,row)
    if(unique.size===before)duplicates++
   }
   providers[source]={status:200,scanned:data.scanned,accepted,truncated:data.truncated}
  }
  if(errors.length===results.length){
   const retryAt=Math.max(...errors.map(e=>e.retryAt))
   const status=errors.some(e=>e.status===429)?429:errors.find(e=>e.status!==404)?.status??404
   throw Object.assign(new ProviderError('Release discovery unavailable.',status,retryAt),{providers})
  }
  return {anime,episode:value.episode,eid,numbering,providers,partial:errors.length>0,
   total:unique.size,scanned,truncated,duplicates,releases:[...unique.values()]}
 }
 return {discover}
}
module.exports={createMultiProvider}
