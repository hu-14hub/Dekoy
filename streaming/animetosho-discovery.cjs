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

function createAnimeToshoDiscovery({client=createClient(),mapping=createEpisodeMapping()}={}){
 async function discover(value,{signal,onMapping}={}){
  if(!episodeKey(value))throw RangeError('Invalid episode')
  const ids=await mapping.mapEpisode(value,{signal})
  onMapping?.(ids)
  const rows=await client.episode(ids.eid,{limit:100,signal})
  return {anime:{aniId:value.aniId,aid:ids.aid},episode:value.episode,eid:ids.eid,
   scanned:rows.length,truncated:rows.length===100,
   releases:rows.map(row=>candidate(row,ids)).filter(Boolean)}
 }
 return {discover}
}
module.exports={createAnimeToshoDiscovery}
