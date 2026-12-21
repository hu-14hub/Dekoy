const {createClient,ProviderError}=require('./tsukihime-client.cjs')
const {episodeKey}=require('../media-sources.cjs')
const validId=n=>Number.isSafeInteger(n)&&n>0
const languages=list=>Array.isArray(list)?list.filter(v=>typeof v==='string'&&v.length<=32):[]
const count=n=>Number.isSafeInteger(n)&&n>=0?n:null
function check(ok){
 if(!ok)throw new ProviderError('Unexpected TsukiHime metadata.')
}
function candidate(row,episode,anime){
 if(!validId(row?.id)||row.episode_no!==episode||row.is_adult!==0||
    !['completed','processing','unprocessed','skipped'].includes(row.state)||
    typeof row.name!=='string'||!row.name.trim()||typeof row.btih!=='string'||
    !/^[a-f0-9]{40}$/i.test(row.btih)||/^0+$/.test(row.btih))return
 // Some episode buckets also include separately titled short spin-offs.
 const short=/\bmini[ ._-]+anime\b/i
 if(short.test(row.name)&&!short.test(anime.title))return
 return {id:row.id,name:row.name,infoHash:row.btih.toLowerCase(),state:row.state,
  group:typeof row.group?.name==='string'?row.group.name:null,
  bytes:count(row.totalsize),fileCount:count(row.filecount),
  audio:languages(row.audiolangs),subtitles:languages(row.sublangs)}
}

function createDiscovery(client=createClient()){
 async function mapAniList(aniId,{signal}={}){
  if(!validId(aniId)||aniId>2147483647)throw new RangeError('Invalid AniList ID')
  return client.get('/animes/anilist/'+aniId,data=>{
   check(validId(data?.id)&&data.anilist===aniId&&typeof data.title==='string')
   return {id:data.id,aniId,title:data.english_title||data.title,movie:data.is_movie===true||data.is_movie===1}
  },signal)
 }

 async function discover(value,{signal,pageSize=100,maxPages=5}={}){
  if(!episodeKey(value)||!validId(pageSize)||pageSize>100||!validId(maxPages)||maxPages>10)
   throw new RangeError('Invalid episode or page bounds')
  const {aniId,episode}=value
  const deadline=AbortSignal.timeout(25000)
  const combined=signal?AbortSignal.any([signal,deadline]):deadline
  const anime=await mapAniList(aniId,{signal:combined})
  const unique=new Map()
  let offset=0,total=0
  for(let page=0;page<maxPages;page++){
   const path='/animes/'+anime.id+'/episodes/'+episode+'?limit='+pageSize+'&offset='+offset
   const data=await client.get(path,d=>{
    check(d?.anime?.id===anime.id&&d.anime.anilist===aniId&&
     d.episode?.anime_id===anime.id&&d.episode.episode_num===episode&&
     d.error===false&&d.start===offset&&count(d.total)!==null&&
     Array.isArray(d.results)&&d.results.length<=pageSize&&
     (d.results.length>0||offset>=d.total))
    return {total:d.total,rows:d.results.length,
     items:d.results.map(row=>candidate(row,episode,anime)).filter(Boolean)}
   },combined)
   for(const item of data.items)if(!unique.has(item.infoHash))unique.set(item.infoHash,item)
   total=data.total
   offset+=data.rows
   if(offset>=total)break
  }
  return {anime,episode,total,scanned:offset,truncated:offset<total,releases:[...unique.values()]}
 }

 // Optional metadata lookup, never follow external links or download attachments.
 async function files(release,{signal}={}){
  if(!validId(release?.id))throw new RangeError('Invalid release')
  const detail=await client.get('/torrents/'+release.id,d=>{
   check(d?.id===release.id&&typeof d.btih==='string'&&Array.isArray(d.files))
   return {hash:d.btih.toLowerCase(),files:d.files.filter(f=>validId(f?.id)&&typeof f.filename==='string')
    .map(f=>({id:f.id,name:f.filename,bytes:count(f.size),audio:languages(f.audiolangs),subtitles:languages(f.sublangs)}))}
  },signal)
  check(detail.hash===release.infoHash)
  return detail.files
 }
 return {mapAniList,discover,files}
}
module.exports={createDiscovery}
