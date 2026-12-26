const {ProviderError}=require('./json-client.cjs')
const {normalize}=require('./media-identity.cjs')
const {releaseTags}=require('./subtitle-text.cjs')
const {extract,matches}=require('./subtitle-archive.cjs')

const {titleMatches,valid}=require('./subtitle-identity.cjs')
const validId=id=>Number.isSafeInteger(id)&&id>0
function searchPath({imdb,movie,season,episode,name,year}){
 const query=valid(imdb)?'searchType=imdb&imdb='+imdb:
  name&&year?'searchType=text&q='+encodeURIComponent(name):null
 if(!query)return
 if(!movie&&(!validId(season)||!validId(episode)))return
 return 'movies/search?'+query+(movie?'&type=movie':'&type=series&season='+season)
}
function rows(data){
 if(data?.success!==true||!Array.isArray(data.data))throw new ProviderError('Invalid SubSource response')
 return data.data
}
function rank(list,movieId,identity,release={}){
 const video=releaseTags(release.name||'')
 const group=normalize(typeof release==='string'?release:release.group)
 const candidates=[]
 for(const item of list){
  if(!validId(item?.subtitleId)||item.movieId!==movieId||!/^arabic$/i.test(item.language)||item.foreignParts)continue
  const labels=Array.isArray(item.releaseInfo)?item.releaseInfo.filter(s=>typeof s==='string').map(s=>s.slice(0,512)):[]
  const pack=item.files>1
  if(identity.movie&&pack)continue
  // SubSource indexes seasons. Require episode evidence in the ZIP when
  // the listing has no explicit episode or contains multiple files.
  if(!pack&&labels.some(s=>!matches(s,identity,false)))continue
  const exact=!identity.movie&&!pack&&item.files===1&&labels.length>0&&labels.every(s=>matches(s,identity,true))
  const tags=releaseTags(labels.join(' ')+' '+(item.releaseType||''))
  let score=exact?12:pack?6:0
  if(group&&labels.some(s=>normalize(s).includes(group)))score+=35
  if(video.crc&&video.crc===tags.crc)score+=100
  if(video.source&&tags.source)score+=video.source===tags.source?15:-15
  if(tags.resolution===(release.resolution||video.resolution))score+=6
  if(tags.codec&&tags.codec===video.codec)score+=3
  candidates.push({id:item.subtitleId,language:'ar',format:'srt',identity,requireEpisode:!identity.movie&&!exact,score,hint:{labels,source:item.releaseType}})
 }
 return candidates.sort((a,b)=>b.score-a.score)
}
const subsource={
 id:'subsource',
 create({client,apiKey}){
  let active
  const sessions=new WeakMap()
  function clients(key){
   const common={base:'https://api.subsource.net/api/v1/',name:'SubSource',headers:{'X-API-Key':key},spacing:1050}
   return {key,index:client({...common,accept:'application/json',parse:JSON.parse,format:'JSON'}),
    archives:client({...common,accept:'application/zip',decode:bytes=>bytes,format:'ZIP'})}
  }
  return {
   async search({identity,resolveIdentity,release},signal){
    const key=await apiKey()
    signal.throwIfAborted()
    if(!key){active=undefined;return []}
    identity??=await resolveIdentity?.(signal)
    const path=identity&&searchPath(identity)
    if(!path)return []
    if(active?.key!==key)active=clients(key)
    const {index,archives}=active
    const titles=(await index.get(path,rows,signal)).filter(t=>validId(t?.movieId)&&
     (valid(identity.imdb)?t.imdbId===identity.imdb:titleMatches(identity,t.title,t.releaseYear,t.tmdbId))&&
     (identity.movie?t.type==='movie':t.type==='tvseries'&&t.season===identity.season))
    if(titles.length!==1)return []
    const movieId=titles[0].movieId
    const list=await index.get('subtitles?movieId='+movieId+'&language=arabic&sort=rating&limit=100',rows,signal)
    const candidates=rank(list,movieId,identity,release)
    for(const row of candidates)sessions.set(row,archives)
    return candidates
   },
   async download(row,signal){
    const archives=sessions.get(row)
    if(!archives||archives!==active?.archives||!validId(row.id))return
    const data=await archives.get('subtitles/'+row.id+'/download',v=>v,signal)
    return extract(data,row.identity,row.requireEpisode,signal)
   }
  }
 }
}
module.exports={subsource,rank,searchPath}
