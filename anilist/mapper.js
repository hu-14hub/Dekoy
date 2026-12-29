function safeURL(value){
 try{
  const url=new URL(value)
  if(/(^|\.)crunchyroll\.com$/i.test(url.hostname))return ''
  return url.protocol==='https:'?url.href:''
 }catch{return ''}
}
function plain(value){
 return String(value||'').replace(/<br\s*\/?>/gi,'\n').replace(/<[^>]*>/g,'')
  .replaceAll('&amp;','&').replaceAll('&quot;','"').replaceAll('&#039;',"'").replaceAll('&nbsp;',' ').trim()
}
function mapAnime(raw){
 const id=MediaModel.key(raw.id)
 const title=raw.title||{}
 const name=title.english||title.romaji||title.native||'Untitled'
 const date=raw.startDate
 const result={
  id,aniId:raw.id,name,title,genres:raw.genres||[],format:raw.format,
  type:raw.format==='MOVIE'?'Movie':'Series',status:raw.status,
  year:raw.seasonYear||date?.year,poster:safeURL(raw.coverImage?.extraLarge),score:raw.averageScore,
  banner:safeURL(raw.bannerImage),cover:safeURL(raw.coverImage?.large),
  logo:logos[raw.id],...playback(raw.id)
 }
 for(const key of ['season','popularity','trending'])if(raw[key]!=null)result[key]=raw[key]
 if(raw.episodes)result.episodes=raw.episodes
 if('trailer' in raw)result.trailer=raw.trailer
 if('description' in raw)Object.assign(result,{
  description:plain(raw.description),popularity:raw.popularity,season:raw.season,
  episodes:raw.episodes,duration:raw.duration,
  release:[date?.year,date?.month,date?.day].filter(Boolean).map(n=>String(n).padStart(2,'0')).join('-')
 })
 if(raw.characters)Object.assign(result,{
  streams:(raw.streamingEpisodes||[]).filter(Boolean).map(ep=>({name:plain(ep.title),still:safeURL(ep.thumbnail)})),
  nextEpisode:raw.nextAiringEpisode?.episode,
  characters:raw.characters.nodes.filter(Boolean).map(c=>({name:c.name.full,image:safeURL(c.image?.medium)})),
  directors:(raw.staff?.edges||[]).filter(e=>e?.role==='Director').map(e=>e.node?.name?.full).filter(Boolean),
  studios:raw.studios.nodes.filter(Boolean).map(s=>s.name),
  tags:raw.tags.filter(t=>!t.isAdult&&!t.isMediaSpoiler&&!t.isGeneralSpoiler).map(t=>t.name),
  links:raw.externalLinks.filter(l=>!/crunchyroll/i.test(l.site)).map(l=>({label:l.site,url:safeURL(l.url)})).filter(l=>l.url),
  relations:raw.relations.edges.filter(e=>e.node&&!e.node.isAdult).map(e=>({
   kind:e.relationType,name:e.node.title.english||e.node.title.romaji,
   id:MediaModel.valid(e.node)?registerAnime(e.node):null,
   url:'https://anilist.co/'+e.node.type.toLowerCase()+'/'+Number(e.node.id)
  })),
  recommendations:raw.recommendations.nodes.map(r=>r.mediaRecommendation).filter(MediaModel.valid).map(registerAnime)
 })
 return result
}
function registerAnime(raw){
 if(!MediaModel.valid(raw))throw new AniError('Invalid media')
 const model=mapAnime(raw)
 const old=catalog[model.id]
 catalog[model.id]={position:50,...old,...model,image:model.banner||old?.image||model.cover}
 return model.id
}
