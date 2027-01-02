const {createJsonClient,ProviderError}=require('./json-client.cjs')
const {episodeKey}=require('../media-sources.cjs')

const {normalize,releaseAbsolute}=require('./media-identity.cjs')
const {createRecovery,valid,createSeriesLookup}=require('./subtitle-identity.cjs')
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
 return {aid,entries,absolute,prologue,tvdb:positive(raw.mappings.thetvdb_id),tmdbId:positive(raw.mappings.themoviedb_id),
  name:[raw.titles?.en,raw.titles?.['x-jat'],raw.titles?.ja].find(t=>typeof t==='string'&&t.trim()&&t.length<=180),
  year:positive(entries.get('1')?.date?.slice?.(0,4)),imdb:raw.mappings.imdb_id,movie:raw.mappings.type==='MOVIE',titles:Object.values(raw.titles||{}).filter(t=>typeof t==='string')}
}

// Keep explicit absolute lookup intact. Only expose safe aliases to video
// and subtitle searches, using the same regular episode key for both.
function releaseNumber(entry,absolute){
 if(absolute.get(entry.absoluteEpisode)!==entry)return null
 return releaseAbsolute(Number(entry.key),entry.season,entry.seasonEpisode,entry.absoluteEpisode)
}

function createEpisodeMapping(options){
 const recover=createRecovery(options)
 const seriesLookup=createSeriesLookup(options)
 const {get}=createJsonClient({base:'https://api.ani.zip/mappings',name:'AniZip',spacing:1000,timeoutMs:12000},options)
 async function lookup(aniId,signal,requireAniDB=true){
  if(!episodeKey({aniId,episode:1}))throw RangeError('Invalid AniList ID')
  const anime=await get('?anilist_id='+aniId,raw=>indexAnime(raw,aniId),signal)
  if(requireAniDB&&!anime.aid)throw missing('anime')
  return anime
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
  const {aid,entries,absolute,prologue,movie}=await lookup(aniId,signal)
  const shifted=numbering==='local'&&prologue&&typeof episode==='number'
  const key=String(numbering==='zero-based'||shifted?episode+1:episode)
  const entry=numbering==='absolute'?absolute.get(episode):entries.get(key)
  if(entry===null||entry?.conflict)throw new ProviderError('Ambiguous AniZip episode mapping.',409)
  if(!entry?.eid)throw missing('episode')
  return {aniId,episode,aid,...(movie&&episode===1?{movie:true}:{}),...(shifted?{fileEpisode:episode}:{}),eid:entry.eid,key:entry.key,
   absoluteEpisode:releaseNumber(entry,absolute),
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
 async function subtitleIdentity(value,signal,onAlternatives){
  if(!episodeKey(value))return
  const anime=await lookup(value.aniId,signal,false)
  const {movie,entries,prologue,titles,absolute,tmdbId,name,year}=anime
  const entry=entries.get(String(value.episode+Number(prologue)))
  if(movie?value.episode!==1:!entry||entry.conflict||!entry.season||!entry.seasonEpisode)return
  const imdb=valid(anime.imdb)?anime.imdb:await recover(anime,value.aniId,signal)
  if(!imdb&&!tmdbId&&!(name&&year))return
  const identity=imdb?{imdb,titles}:{titles,name,year,tmdbId}
  if(movie)return {...identity,movie}
  const primary={...identity,season:entry.season,episode:entry.seasonEpisode,
    absoluteEpisode:releaseNumber(entry,absolute)}
  if(entry.season>1||entry.seasonEpisode!==value.episode)
   onAlternatives?.(()=>seriesLookup(primary,name,entry,signal))
  return primary
 }
 return {mapAnime,mapEpisode,parentSpecial,seriesTitles,subtitleIdentity}
}
module.exports={createEpisodeMapping,sharedMapping:createEpisodeMapping()}
