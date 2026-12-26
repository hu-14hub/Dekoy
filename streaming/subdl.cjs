const {ProviderError}=require('./json-client.cjs')
const {normalize}=require('./media-identity.cjs')
const {releaseTags}=require('./subtitle-text.cjs')
const {extract,matches}=require('./subtitle-archive.cjs')

const {titleMatches,valid}=require('./subtitle-identity.cjs')
const base='https://api.subdl.com/api/v2/subtitles/'
const validId=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(id)
const arabic=code=>/^(ar|ara|arabic)$/i.test(code)

function searchPath(identity){
 const {imdb,movie,season,episode}=identity
 const query=valid(imdb)?{imdb_id:imdb}:
  Number.isSafeInteger(identity.tmdbId)&&identity.tmdbId>0?{tmdb_id:identity.tmdbId}:
  identity.name&&identity.year?{film_name:identity.name}:null
 if(!query)return
 const params=new URLSearchParams({...query,type:movie?'movie':'tv',languages:'ar',unpack:1})
 if(!movie){
  if(![season,episode].every(v=>Number.isSafeInteger(v)&&v>0))return
  params.set('season',season)
  params.set('episode',episode)
 }
 return 'search?'+params
}
function rank(data,identity,release={}){
 const title=data.results?.[0]
 if(data.results?.length!==1||!title||title.type!==(identity.movie?'movie':'tv'))return []
 if(valid(identity.imdb)?title.imdb_id!==identity.imdb:
    identity.tmdbId?Number(title.tmdb_id)!==identity.tmdbId:
    !titleMatches(identity,title.name,title.year,title.tmdb_id))return []
 const video=releaseTags(release.name||'')
 const group=normalize(typeof release==='string'?release:release.group)
 const candidates=[]
 for(const row of data.subtitles){
  if(!validId(row?.n_id)||!arabic(row.language||row.lang))continue
  const files=Array.isArray(row.unpack_files)?row.unpack_files:[]
  const pack=!!row.full_season||files.length>1||Number(row.episode_end)>Number(row.episode_from)
  const labels=[row.name,row.release_name].filter(s=>typeof s==='string').map(s=>s.slice(0,512))
  if(identity.movie){
   if(pack||Number(row.episode)>0||Number(row.season)>0)continue
  }else{
   if(Number(row.season)!==identity.season)continue
   if(row.episode_from>identity.episode||row.episode_end>0&&row.episode_end<identity.episode)continue
   if(!pack&&Number(row.episode)!==identity.episode)continue
  }
  if(!pack&&labels.some(name=>!matches(name,identity,false)))continue
  if(files.length&&!files.some(f=>f&&(!f.language||arabic(f.language))&&
   (!f.season||Number(f.season)===identity.season)&&(!f.episode||Number(f.episode)===identity.episode)&&
   typeof f.name==='string'&&matches(f.name,identity,pack)))continue
  const tags=releaseTags(labels.join(' '))
  let score=pack?0:10
  if(group&&labels.some(s=>normalize(s).includes(group)))score+=35
  if(video.crc&&tags.crc===video.crc)score+=100
  if(tags.source&&video.source)score+=tags.source===video.source?15:-15
  if(tags.resolution===(release.resolution||video.resolution))score+=6
  if(tags.codec&&tags.codec===video.codec)score+=3
  candidates.push({id:row.n_id,language:'ar',format:'srt',identity,pack,score,hint:{labels}})
 }
 return candidates.sort((a,b)=>b.score-a.score)
}

// Build both destinations locally. No provider-supplied URL can receive a key.
const subdl={
 id:'subdl',
 create({client,apiKey}){
  let active
  const sessions=new WeakMap()
  function clients(key){
   const common={base,name:'SubDL',headers:{Authorization:'Bearer '+key}}
   const index=client({...common,accept:'application/json',parse:JSON.parse,format:'JSON'})
   const archives=client({...common,accept:'application/zip',decode:bytes=>bytes,format:'ZIP'})
   return {key,index,archives}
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
    const get=path=>index.get(path,data=>{
     if(data?.status!==true||!Array.isArray(data.subtitles))throw new ProviderError('Invalid SubDL results')
     return data
    },signal)
    let data=await get(path)
    if(!identity.imdb&&identity.tmdbId&&identity.name&&identity.year&&data.results?.length===0){
     const byName={...identity,tmdbId:null}
     data=await get(searchPath(byName))
     if(data.results?.some(t=>t?.tmdb_id&&Number(t.tmdb_id)!==identity.tmdbId))return []
     identity=byName
    }
    const candidates=rank(data,identity,release)
    for(const row of candidates)sessions.set(row,archives)
    return candidates
   },
   async download(row,signal){
    const {id,identity,pack}=row
    const archives=sessions.get(row)
    if(!validId(id)||!archives||archives!==active?.archives)return
    const bytes=await archives.get(id+'/download?format=zip',v=>v,signal)
    return extract(bytes,identity,pack,signal)
   }
  }
 }
}
module.exports={subdl,rank,searchPath}
