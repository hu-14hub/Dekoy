const {episodeKey}=require('./media-sources.cjs')
const origin='https://reanime.cz'

// Read only public HTML, never follow redirects or pass through a supplied URL.
async function page(path,signal){
 const response=await fetch(origin+path,{signal,redirect:'error',headers:{Accept:'text/html'}})
 if(!response.ok||!/^text\/html\b/i.test(response.headers.get('content-type')||'')){
  await response.body?.cancel()
  throw Error('Re:ANIME unavailable')
 }
 let size=0
 const chunks=[]
 for await(const chunk of response.body){
  size+=chunk.length
  if(size>4*1024*1024)throw Error('Page too large')
  chunks.push(chunk)
 }
 return Buffer.concat(chunks).toString().replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,'')
}
function canonical(html,path){
 const links=html.match(/<link\b[^>]*\srel="canonical"[^>]*>/gi)||[]
 return links.length===1&&links[0].includes(' href="'+origin+path+'"')
}

async function resolveEpisode(value,signal,read=page){
 const {title, ...key}=value||{}
 if(!episodeKey(key)||!key.episode||typeof title!=='string'||!title.trim()||title.length>200)
  throw TypeError('Invalid episode')
 const {aniId,episode}=key
 const search=await read('/search?q='+encodeURIComponent(title.trim()),signal)
 // Cover IDs only prioritize candidates. The explicit AniList link on the
 // detail page identifies the season/cour, even for similarly named series.
 const candidates=new Map()
 for(const [,slug,card] of search.matchAll(/<a\b[^>]*\shref="\/anime\/([a-z0-9-]+)"[^>]*>([\s\S]*?)<\/a>/gi)){
  const cover=card.match(/https:\/\/s4\.anilist\.co\/file\/anilistcdn\/media\/anime\/cover\/\w+\/[a-z]*(\d+)[.-]/i)
  if(!cover||Number(cover[1])===aniId)candidates.set(slug,Boolean(cover))
 }
 const ranked=[...candidates].sort((a,b)=>Number(b[1])-Number(a[1]))
 for(const [slug] of ranked.slice(0,3)){
  const path='/anime/'+slug
  const detail=await read(path,signal)
  const ids=[...detail.matchAll(/<a\b[^>]*\shref="https:\/\/anilist\.co\/anime\/(\d+)\/?"/gi)]
  if(!canonical(detail,path)||!ids.length||ids.some(m=>Number(m[1])!==aniId)||
     !detail.includes('href="/watch/'+slug+'"'))continue
  // DEKOY stores AniList-local numbers. Broadcast season offsets are for display only.
  const watch='/watch/'+slug+'?ep='+episode
  const html=await read(watch,signal)
  if(!canonical(html,watch)||!html.includes(' - Episode '+episode+' | Re:ANIME</title>'))return null
  return origin+watch
 }
 return null
}
module.exports={resolveEpisode}
