const {createJsonClient,ProviderError}=require('./json-client.cjs')
const {episodeKey}=require('../media-sources.cjs')

const {normalize}=require('./media-identity.cjs')
const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const special=k=>typeof k==='string'&&/^S[1-9]\d{0,4}$/.test(k)
function positive(v){
 if(typeof v==='string'&&/^[1-9]\d*$/.test(v))v=Number(v)
 return Number.isSafeInteger(v)&&v>0?v:null
}
function missing(kind){
 return new ProviderError('No AniDB '+kind+' mapping.',404)
}

// Index episode identities and matching hints. TVDB season and episode numbers are not
// AniDB keys. Preserve conflicting entries so no other lookup can guess them.
function indexAnime(raw,aniId){
 if(!record(raw?.mappings)||positive(raw.mappings.anilist_id)!==aniId)
  throw new ProviderError('Unexpected AniZip anime identity.')
 const aid=positive(raw.mappings.anidb_id)
 if(!aid)throw missing('anime')
 if(raw.episodes!=null&&!record(raw.episodes))throw new ProviderError('Invalid AniZip episode table.')
 const entries=new Map(),absolute=new Map(),seen=new Map()
 for(const [key,row] of Object.entries(raw.episodes??{})){
  if(!/^(0|[1-9]\d{0,5})$/.test(key)&&!special(key))continue
  if(!record(row))continue
  const eid=positive(row.anidbEid)
  const absoluteEpisode=special(key)?null:positive(row.absoluteEpisodeNumber)
  const entry={key,eid,titles:Object.values(row.title||{}).filter(t=>typeof t==='string'),date:row.airDate,absoluteEpisode,season:positive(row.seasonNumber),seasonEpisode:positive(row.episodeNumber),conflict:row.episode!=null&&String(row.episode)!==key}
  entries.set(key,entry)
  if(eid){
   const previous=seen.get(eid)
   if(previous)previous.conflict=entry.conflict=true
   seen.set(eid,entry)
  }
  if(absoluteEpisode)absolute.set(absoluteEpisode,absolute.has(absoluteEpisode)?null:entry)
 }
 const prologue=raw.episodes?.[1]?.seasonNumber===0&&/^(?:episode\s*0+\b|prologue\b)/i.test(raw.episodes[1].title?.en||'')
 return {aid,entries,absolute,prologue,imdb:raw.mappings.imdb_id,movie:raw.mappings.type==='MOVIE',titles:Object.values(raw.titles||{}).filter(t=>typeof t==='string')}
}

function createEpisodeMapping(options){
 const {get}=createJsonClient({base:'https://api.ani.zip/mappings',name:'AniZip',spacing:1000,timeoutMs:12000},options)
 async function lookup(aniId,signal){
  if(!episodeKey({aniId,episode:1}))throw RangeError('Invalid AniList ID')
  return get('?anilist_id='+aniId,raw=>indexAnime(raw,aniId),signal)
 }
 async function mapAnime(aniId,{signal}={}){
  const {aid}=await lookup(aniId,signal)
  return {aniId,aid}
 }
 async function mapEpisode(value,{signal,numbering='local'}={}){
  const {aniId,episode}=value??{}
  if(!['local','absolute','zero-based'].includes(numbering)||
     !(episodeKey(value)||numbering==='local'&&special(episode))||
     numbering==='absolute'&&episode===0)throw RangeError('Invalid episode mapping request')
  const {aid,entries,absolute,prologue}=await lookup(aniId,signal)
  const shifted=numbering==='local'&&prologue&&typeof episode==='number'
  const key=String(numbering==='zero-based'||shifted?episode+1:episode)
  const entry=numbering==='absolute'?absolute.get(episode):entries.get(key)
  if(entry===null||entry?.conflict)throw new ProviderError('Ambiguous AniZip episode mapping.',409)
  if(!entry?.eid)throw missing('episode')
  return {aniId,episode,aid,...(shifted?{fileEpisode:episode}:{}),eid:entry.eid,key:entry.key,
   absoluteEpisode:entry.absoluteEpisode&&absolute.get(entry.absoluteEpisode)===entry?entry.absoluteEpisode:null,
   ...(entry.season&&entry.seasonEpisode?{season:entry.season,seasonEpisode:entry.seasonEpisode}:{})}
 }
 async function parentSpecial(identity,{signal}={}){
  const {aid,entries}=await lookup(identity.parent,signal)
  const names=new Set(identity.titles.map(normalize).filter(Boolean))
  const hits=[...entries.values()].filter(e=>special(e.key)&&e.eid&&!e.conflict&&identity.date&&e.date===identity.date&&e.titles.some(t=>names.has(normalize(t))))
  if(hits.length!==1)throw missing('special')
  return {aid,eid:hits[0].eid,specialTitles:identity.titles}
 }
 async function seriesTitles(aniId,signal){return (await lookup(aniId,signal)).titles}
 async function subtitleIdentity(value,signal){
  if(!episodeKey(value))return
  const {imdb,movie,entries,prologue,titles,absolute}=await lookup(value.aniId,signal)
  if(typeof imdb!=='string'||!/^tt[0-9]{7,12}$/.test(imdb))return
  if(movie)return value.episode===1?{movie,imdb,titles}:undefined
  const entry=entries.get(String(value.episode+Number(prologue)))
  if(entry&&!entry.conflict&&entry.season&&entry.seasonEpisode)
   return {imdb,titles,season:entry.season,episode:entry.seasonEpisode,
    absoluteEpisode:absolute.get(entry.absoluteEpisode)===entry?entry.absoluteEpisode:null}
 }
 return {mapAnime,mapEpisode,parentSpecial,seriesTitles,subtitleIdentity}
}
module.exports={createEpisodeMapping,sharedMapping:createEpisodeMapping()}
