const {createNekoBTClient}=require('./nekobt-client.cjs')
const {ProviderError}=require('./json-client.cjs')
const {episodeKey}=require('../media-sources.cjs')

function unique(rows){
 if(!rows.length)throw new ProviderError('Missing nekoBT episode mapping.',404)
 if(rows.length!==1)throw new ProviderError('Ambiguous nekoBT episode mapping.',409)
 return rows[0]
}

// dst is AniList numbering. src is the season-local episode on nekoBT.
// An open-ended range still needs a concrete episode record before searching.
function mapEpisode(media,{aniId,episode}){
 const entry=unique(media.entries.filter(e=>e.aniId===aniId&&Number.isSafeInteger(e.start)&&
  e.start<=episode&&(e.end===null||Number.isSafeInteger(e.end)&&episode<=e.end)))
 if(!entry.allowed)throw new ProviderError('Unverified nekoBT media identity.',404)
 if(entry.ratio!=null||!Number.isSafeInteger(entry.source)||entry.source<0||
    (entry.last!==null&&!Number.isSafeInteger(entry.last)))
  throw new ProviderError('Unsupported nekoBT episode mapping.',409)
 if(media.movie){
  if(episode!==1||entry.season!==null)throw new ProviderError('Invalid movie mapping.',404)
  return {aniId,episode}
 }
 const season=entry.season,seasonEpisode=entry.source+episode-entry.start
 if(!Number.isSafeInteger(season)||season<0||entry.last!==null&&seasonEpisode>entry.last)
  throw new ProviderError('Invalid nekoBT season range.',409)
 const row=unique(media.episodes.filter(e=>e.season===season&&e.episode===seasonEpisode))
 if(media.episodes.some(e=>e!==row&&e.id===row.id))throw new ProviderError('Duplicate nekoBT episode ID.',409)
 return {aniId,episode,season,seasonEpisode,episodeId:row.id,
  absoluteEpisode:Number.isSafeInteger(row.absolute)&&row.absolute>0?row.absolute:null}
}

function createNekoBTDiscovery({client=createNekoBTClient()}={}){
 async function discover(value,{signal,onMapping,pageSize=50,maxPages=3}={}){
  if(!episodeKey(value)||!Number.isInteger(pageSize)||pageSize<1||pageSize>100||
     !Number.isInteger(maxPages)||maxPages<1||maxPages>5)throw RangeError('Invalid episode or page bounds')
  const {aniId,episode}=value
  const deadline=AbortSignal.timeout(25000)
  const combined=signal?AbortSignal.any([signal,deadline]):deadline
  combined.throwIfAborted()
  const id=await client.resolve(aniId,{signal:combined})
  const media=await client.media(id,{signal:combined})
  const numbering=mapEpisode(media,value)
  if(!media.movie)onMapping?.(numbering)
  const releases=new Map()
  let scanned=0,more=true
  for(let page=0;more&&page<maxPages;page++){
   const result=await client.search(id,numbering.episodeId,{signal:combined,limit:pageSize,offset:scanned})
   for(const row of result.items)if(!releases.has(row.infoHash))releases.set(row.infoHash,row)
   scanned+=result.scanned
   more=result.more
  }
  return {anime:{aniId,id,title:media.title,movie:media.movie},episode,numbering,
   scanned,truncated:more,releases:[...releases.values()]}
 }
 return {discover}
}
module.exports={createNekoBTDiscovery}
