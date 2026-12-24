const {createJsonClient,ProviderError}=require('./json-client.cjs')

const mediaId=id=>typeof id==='string'&&/^[sm][1-9]\d{0,18}$/.test(id)
const decimal=id=>typeof id==='string'&&/^[1-9]\d{0,19}$/.test(id)
function check(ok){
 if(!ok)throw new ProviderError('Unexpected nekoBT response.')
}
function count(value){
 if(typeof value==='string'&&/^\d+$/.test(value))value=Number(value)
 return Number.isSafeInteger(value)&&value>=0?value:null
}
function languages(...fields){
 const codes=fields.filter(v=>typeof v==='string').flatMap(v=>v.split(','))
  .map(v=>v.trim().toLowerCase()).filter(v=>/^[a-z]{2,3}(-[a-z0-9]{2,8})?$/.test(v))
 return [...new Set(codes)]
}

// Project public metadata only. Never use tracker credentials or URLs from search results.
function candidate(row,id,episodeId){
 if(row?.media_id!==id||!decimal(row.id)||row.hidden!==false||row.waiting_approve!==false||
    row.deleted||row.is_adult||typeof row.title!=='string'||!row.title.trim()||row.title.length>1024||
    typeof row.infohash!=='string'||!/^[0-9a-f]{40}$/i.test(row.infohash)||/^0+$/.test(row.infohash))return
 const ids=row.media_episode_ids
 if(!Array.isArray(ids)||!ids.every(decimal))return
 if(episodeId?!ids.includes(episodeId):ids.length>0)return
 const group=row.groups?.[0]?.display_name
 return {id:row.id,name:row.title.trim(),infoHash:row.infohash.toLowerCase(),
  bytes:count(row.filesize),fileCount:null,group:typeof group==='string'?group:null,
  audio:languages(row.audio_lang),subtitles:languages(row.sub_lang),forcedSubtitles:languages(row.fsub_lang),
  seeders:count(row.seeders),leechers:count(row.leechers),downloads:count(row.completed),
  batch:row.batch===true||ids.length>1}
}

function createNekoBTClient(deps={}){
 const {get}=createJsonClient({base:'https://nekobt.to/api/v1',name:'nekoBT',
  spacing:1000,timeoutMs:8000,attempts:2,backoff:1500},deps)
 function read(path,project,signal){
  return get(path,response=>{
   check(response?.error===false&&response.data)
   return project(response.data)
  },signal)
 }
 function resolve(aniId,{signal}={}){
  if(!Number.isSafeInteger(aniId)||aniId<1||aniId>2147483647)throw RangeError('Invalid AniList ID')
  return read('/media/resolve?id=anilist-'+aniId,data=>{
   check(data.anilist_id===aniId&&mediaId(data.media_id))
   return data.media_id
  },signal)
 }
 function media(id,{signal}={}){
  if(!mediaId(id))throw RangeError('Invalid nekoBT media ID')
  return read('/media/'+id,data=>{
   const movie=id.startsWith('m')
   check(data.id===id&&typeof data.title==='string'&&Array.isArray(data.anilist?.entries)&&
    (movie||Array.isArray(data.episodes)))
   const entries=data.anilist.entries.map(e=>{
    check(e&&Number.isSafeInteger(e.anilist_id))
    return {aniId:e.anilist_id,season:e.season,start:e.dst_start,end:e.dst_end,
     source:e.src_start,last:e.src_end,ratio:e.ratio,allowed:e.media?.id===e.anilist_id&&e.media.is_adult===false}
   })
   const episodes=movie?[]:data.episodes.map(e=>{
    check(e&&Number.isSafeInteger(e.id)&&e.id>0)
    return {id:String(e.id),season:e.season,episode:e.episode,absolute:e.absolute}
   })
   return {id,title:data.title,movie,entries,episodes}
  },signal)
 }
 function search(id,episodeId,{limit=50,offset=0,signal}={}){
  if(!mediaId(id)||(id.startsWith('s')?!decimal(episodeId):episodeId!=null)||
     !Number.isSafeInteger(limit)||limit<1||limit>100||!Number.isSafeInteger(offset)||offset<0)
   throw RangeError('Invalid nekoBT search')
  const params=new URLSearchParams({media_id:id,limit,offset,sort_by:'seeders'})
  if(episodeId)params.set('episode_ids',episodeId)
  return read('/torrents/search?'+params,data=>{
   check(Array.isArray(data.results)&&data.results.length<=limit&&typeof data.more==='boolean'&&
    (!data.more||data.results.length>0))
   return {more:data.more,scanned:data.results.length,
    items:data.results.map(row=>candidate(row,id,episodeId)).filter(Boolean)}
  },signal)
 }
 return {resolve,media,search}
}
module.exports={createNekoBTClient}
