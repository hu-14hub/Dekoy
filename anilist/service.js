const Anime=(()=>{
 const client=new AniClient()
 const keys=items=>items.filter(MediaModel.valid).map(registerAnime)
 async function home(){
  const {data,stale}=await client.request('home',MediaModel.season())
  const featured=data.featured.media.filter(m=>MediaModel.valid(m)&&
   safeURL(m.bannerImage)&&plain(m.description)&&
   (m.title?.english||m.title?.romaji||m.title?.native)
  ).slice(0,5).map(registerAnime)
  const groups=['trending','popular','rated','seasonal','upcoming','series','movies'].map(k=>keys(data[k].media))
  return {groups,featured,stale}
 }
 async function search(options,page=1){
  const {data,stale}=await client.request('search',{...options,page})
  return {list:keys(data.Page.media),more:data.Page.pageInfo.hasNextPage,stale}
 }
 async function details(i){
  const {data,stale}=await client.request('detail',{id:catalog[i].aniId})
  registerAnime(data.Media)
  return {item:catalog[i],stale}
 }
 // Retain only card fields for titles the viewer explicitly saves or opens.
 function remember(i){
  if(ids.includes(i))return
  const c=catalog[i]
  try{ProfileCache.store.setItem('dekoy:card:'+i,JSON.stringify({
   id:c.aniId,title:c.title,type:'ANIME',genres:c.genres,format:c.format,
   episodes:c.episodes,bannerImage:c.banner,coverImage:{large:c.cover,extraLarge:c.poster},averageScore:c.score,status:c.status,seasonYear:c.year,season:c.season,popularity:c.popularity,trending:c.trending
  }))}catch{}
 }
 function restore(i){
  if(!Number.isSafeInteger(i)||i<0)return false
  if(catalog[i])return true
  try{
   const raw=JSON.parse(ProfileCache.store.getItem('dekoy:card:'+i))
   return MediaModel.valid(raw)&&MediaModel.key(raw.id)===i&&registerAnime(raw)===i
  }catch{return false}
 }
 async function calendar(ids,start,end){
  const rows=[]
  for(let page=1; ;page++){
   const {data}=await client.request('calendar',{ids,start,end,page})
   rows.push(...data.Page.airingSchedules)
   if(!data.Page.pageInfo.hasNextPage)return rows
  }
 }
 function clearCache(){client.cache.memory.clear();client.cache.bytes=0}
 return {home,search,details,remember,restore,calendar,clearCache}
})()
