const {createClient}=require('./animetosho-client.cjs')
const {createEpisodeMapping}=require('./episode-mapping.cjs')
const {episodeKey}=require('../media-sources.cjs')

const count=n=>Number.isSafeInteger(n)&&n>=0?n:null
function candidate(row,{aid,eid}){
 if(row.anidb_aid!==aid||row.anidb_eid!==eid||row.deleted||row.is_adult||
    row.nyaa_subdom==='sukebei'||!['complete','unknown','processing','pending'].includes(row.status)||
    typeof row.info_hash!=='string'||!/^[a-f0-9]{40}$/i.test(row.info_hash)||/^0+$/.test(row.info_hash))return
 const name=row.title.trim()
 // Indexer observations are optional, not live transfer measurements.
 const at=count(row.tracker_updated),seeders=count(row.seeders),leechers=count(row.leechers)
 const tracker=at&&Number.isSafeInteger(at*1000)&&seeders!==null&&leechers!==null?
  {at:at*1000,seeders,leechers}:null
 return {id:row.id,name,infoHash:row.info_hash.toLowerCase(),state:row.status,
  group:name.match(/^\[([^\]]{1,48})\]/)?.[1]??null,bytes:count(row.total_size),
  fileCount:count(row.num_files),audio:[],subtitles:[],tracker}
}

const {createIdentityClient,containsTitle}=require('./media-identity.cjs')
function createAnimeToshoDiscovery({client=createClient(),mapping=createEpisodeMapping(),identity=createIdentityClient()}={}){
 async function discover(value,{signal,onMapping}={}){
  if(!episodeKey(value))throw RangeError('Invalid episode')
  let ids
  try{ids=await mapping.mapEpisode(value,{signal})}
  catch(error){
   if(error.status!==404||value.episode!==1||!mapping.parentSpecial)throw error
   const media=await identity(value.aniId,signal)
   if(!media.parent||media.count!==1||!['OVA','SPECIAL','ONA','TV_SPECIAL'].includes(media.format))throw error
   ids=await mapping.parentSpecial(media,{signal})
  }
  onMapping?.(ids)
  const rows=await client.episode(ids.eid,{limit:100,signal})
  return {anime:{aniId:value.aniId,aid:ids.aid},episode:value.episode,eid:ids.eid,
   scanned:rows.length,truncated:rows.length===100,
   releases:rows.map(row=>candidate(row,ids)).filter(r=>r&&(!ids.specialTitles||containsTitle(r.name,ids.specialTitles)))}
 }
 async function batches(ids,signal){
  if(!ids?.aid||ids.specialTitles||!client.anime||!mapping.seriesTitles)return []
  const titles=await mapping.seriesTitles(ids.aniId,signal)
  const rows=await client.anime(ids.aid,{limit:100,signal})
  return rows.filter(row=>{
   if(row.anidb_eid||row.num_files<=1||!containsTitle(row.title,titles))return false
   if(/\b(?:NC)?(?:OP|ED)\d*\b|\b(?:soundtrack|OST|movie|recap|trailer)\b/i.test(row.title))return false
   const season=row.title.match(/\b(?:season[ ._-]*|s)(\d{1,2})\b/i)
   return !season||!ids.season||Number(season[1])===ids.season
  })
   .map(row=>candidate(row,{aid:ids.aid,eid:row.anidb_eid})).filter(Boolean)
   .map(row=>({...row,batch:true}))
 }
 async function files(release,{signal}={}){
  const row=await client.torrent(release.id,{signal})
  if(row.deleted||row.is_adult||row.info_hash?.toLowerCase()!==release.infoHash)return []
  return row.files.map(f=>({name:f.filename,bytes:f.size}))
 }
 return {discover,batches,files}
}
module.exports={createAnimeToshoDiscovery}
