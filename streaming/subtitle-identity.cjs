const {createJsonClient,ProviderError}=require('./json-client.cjs')
const {normalize}=require('./media-identity.cjs')
const fs=require('node:fs/promises')
const path=require('node:path')
const {randomUUID}=require('node:crypto')
const valid=id=>typeof id==='string'&&/^tt\d{7,12}$/.test(id)

// Cache successful mappings only, scoped to the original external IDs and media type.
function createRecovery(options={}){
 const {request=fetch,now=Date.now,tmdbToken=process.env.TMDB_READ_TOKEN,
  cacheRoot=process.argv.includes('--desktop')&&!options.request&&process.env.LOCALAPPDATA}=options
 const file=cacheRoot&&path.join(cacheRoot,'Dekoy','subtitle-id-cache.json')
 const cache=new Map()
 let loaded,writing=Promise.resolve()
 async function load(){
  if(!file)return
  try{
   const rows=JSON.parse(await fs.readFile(file,'utf8'))
   for(const [key,id,until] of rows.slice(-512)){
    if(valid(id)&&Number.isFinite(until)&&until>now())cache.set(key,{id,until})
   }
  }catch{} // Missing or invalid cache is a cold start.
 }
 function remember(key,id){
  cache.set(key,{id,until:now()+30*86400000})
  if(cache.size>512)cache.delete(cache.keys().next().value)
  if(file)writing=writing.then(async()=>{
   const tmp=file+'.'+randomUUID()
   await fs.mkdir(path.dirname(file),{recursive:true})
   try{
    await fs.writeFile(tmp,JSON.stringify(Array.from(cache,([k,v])=>[k,v.id,v.until])),{flag:'wx',mode:0o600})
    await fs.rename(tmp,file)
   }finally{await fs.rm(tmp,{force:true})}
  }).catch(()=>{})
  return writing
 }
 const config={attempts:2,timeoutMs:3500,backoff:250}
 const maze=createJsonClient({...config,base:'https://api.tvmaze.com/lookup/shows?thetvdb=',name:'TVmaze'},
  {...options,request:async(url,init)=>{
   const response=await request(url,{...init,redirect:'manual'})
   if(![301,302,307,308].includes(response.status))return response
   const target=new URL(response.headers.get('location'),url)
   await response.body?.cancel()
   if(!/^https:\/\/api\.tvmaze\.com\/shows\/\d+$/.test(target.href))throw new ProviderError('Unexpected TVmaze redirect')
   return request(target.href,init)
  }})
 const tmdb=tmdbToken&&createJsonClient({...config,base:'https://api.themoviedb.org/3/',name:'TMDB',
  headers:{Authorization:'Bearer '+tmdbToken}},options)
 return async({tvdb,tmdbId,movie},aniId,signal)=>{
  const key=[aniId,movie?'movie':'tv',tvdb,tmdbId].join(':')
  await (loaded??=load())
  signal?.throwIfAborted()
  const hit=cache.get(key)
  if(hit?.until>now())return hit.id
  let id
  if(!movie&&tvdb){
   try{
    const show=await maze.get(String(tvdb),v=>v.externals,signal)
    if(show?.thetvdb===tvdb)id=show.imdb
   }catch{signal?.throwIfAborted()}
  }
  if(!valid(id)&&tmdb&&tmdbId){
   try{
    const item=await tmdb.get((movie?'movie/':'tv/')+tmdbId+'/external_ids',v=>v,signal)
    if(item?.id===tmdbId&&(movie||!tvdb||!item.tvdb_id||item.tvdb_id===tvdb))id=item.imdb_id
   }catch{signal?.throwIfAborted()}
  }
  if(valid(id)){
   await remember(key,id)
   return id
  }
 }
}

// Fallback text searches require an exact alias and matching release year.
function titleMatches(identity,title,year,tmdb){
 return !!identity.year&&Number(year)===identity.year&&!!normalize(title||'')&&
  identity.titles.some(t=>normalize(t)===normalize(title))&&
  (!identity.tmdbId||!tmdb||Number(tmdb)===identity.tmdbId)
}
// A sequel may also have a standalone series ID. Require an independent
// episode title and air date match before using a different catalog.
function createSeriesLookup(options){
 const api=createJsonClient({base:'https://api.tvmaze.com/',name:'TVmaze',attempts:1,timeoutMs:3000},options)
 const rows=data=>Array.isArray(data)?data:[]
 return async function alternatives(primary,title,entry,signal){
  const date=Date.parse(entry.date)
  const names=entry.titles.map(normalize).filter(Boolean)
  if(!title||!Number.isFinite(date)||!names.length)return []
  const base=title.replace(/\s+(?:[-–—]\s+.*|(?:season|part|cour)\s+\d+.*)$/i,'').trim()
  for(const alias of new Set([title,base])){
   if(normalize(alias).length<4)continue
   const results=await api.get('search/shows?q='+encodeURIComponent(alias),rows,signal)
   const shows=results.map(r=>r?.show).filter(s=>s?.type==='Animation'&&Number.isSafeInteger(s.id)&&
    normalize(s.name)===normalize(alias)&&valid(s.externals?.imdb))
   if(shows.length!==1)continue
   const show=shows[0]
   const episodes=(await api.get('shows/'+show.id+'/episodes',rows,signal)).filter(e=>
    Number.isSafeInteger(e?.season)&&e.season>0&&Number.isSafeInteger(e.number)&&e.number>0)
   const hits=episodes.filter(e=>names.includes(normalize(e.name))&&Math.abs(Date.parse(e.airdate)-date)<=86400000)
   if(hits.length!==1)continue
   const hit=hits[0],season=hit.season,episode=hit.number
   if(show.externals.imdb===primary.imdb&&season===primary.season&&episode===primary.episode)continue
   if(episodes.filter(e=>e.season===season&&e.number===episode).length!==1)continue
   const titles=[...primary.titles,show.name]
   const [series,subtitle]=show.name.split(': ')
   if(subtitle)titles.push(series+' '+subtitle.split(/[\s-]+/).map(w=>w[0]).join(''))
   const mapped={imdb:show.externals.imdb,titles,season,episode,absoluteEpisode:primary.absoluteEpisode,verifiedSeries:true}
   const choices=[mapped]
   // Cumulative numbering must agree with the original season episode.
   const ordinal=episodes.indexOf(hit)+1
   if(ordinal===primary.episode&&ordinal!==episode){
    mapped.ordinal=ordinal
    const vacant=s=>!episodes.some(e=>e.season===s&&e.number===ordinal)
    if(vacant(season))mapped.cumulativeTag=true
    if(season!==1&&vacant(1)){
     mapped.firstSeasonTag=true
     choices.push({...mapped,season:1,episode:ordinal,cumulativeTag:false})
    }
   }
   return choices
  }
  return []
 }
}
module.exports={createRecovery,titleMatches,valid,createSeriesLookup}
