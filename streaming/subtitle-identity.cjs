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
module.exports={createRecovery,titleMatches,valid}
