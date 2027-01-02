import identity from './media-identity.cjs'
// Match numbers in the file itself. Never pick the largest file in a batch.
const video=/\.(mkv|mp4|m4v|webm)$/i
const extra=/(?:^|[\s._/\\\[-])(?:samples?|trailers?|extras?|creditless|ncop|nced|op|ed|pv|recap|s0{1,2}[ ._-]*e|specials?|ova|oad|bonus|menu)(?:\d+)?(?=$|[\s._/\\\]-])/i
function identify(file,movie){
 let name=file.name.replace(video,'').replace(/_/g,' ')
 // Channel layouts in film releases aren't fractional episode numbers.
 if(movie)name=name.replace(/\b(?:DTS|FLAC|TrueHD|AAC|E?AC3|DDP?)?(?:[12]\.0|[57]\.1)(?:ch)?\b/gi,' ')
 const stem=name.replace(/\[((?:s\d{1,2})?e\d{1,5}(?:v\d+)?)\]/gi,' $1 ').replace(/\[[^\]]*\]|\([^)]*(?:\d{3,4}p|\d{3,4}\s*x\s*\d{3,4}|x26[45]|bit|audio|\b(?:hevc|aac|multi[- ._]?(?:s?ubs?|dub))\b)[^)]*\)/gi,' ').trim()
 const dir=file.path?.slice(0,-file.name.length)||''
 const folder=dir.match(/(?:^|[\\/])(?:season[ ._-]*|s)(\d{1,2})(?=[\\/])/i)
 const tagged=stem.match(/(?:^|[\s.-])(?:season\s*|s)(\d{1,2})(?=$|[\s.-])/i)
 if(tagged&&folder&&+tagged[1]!==+folder[1])return null
 const season=tagged?.[1]||folder?.[1]
 const markers=[...stem.matchAll(/(?:^|[\s.-])(?:s(\d{1,2})[ .-]*e|(\d{1,2})x|ep(?:isode)?[ .-]*|e)(\d{1,5})(?:v\d+)?(?!\d)/gi)]
 if(markers.length>1)return null
 const explicit=markers[0]
 if(explicit){
  const after=stem.slice(explicit.index+explicit[0].length).replace(/^[ .-]+\d{3,4}p\b/i,'')
  if(/^(?:e\d|[ .]*[-+&][ .]*(?:s\d+)?e?\d|\.\d(?!\d{2,3}p))/i.test(after))return null
  if(season&&(explicit[1]||explicit[2])&&+season!==Number(explicit[1]||explicit[2]))return null
  return {episode:+explicit[3],season:Number(explicit[1]||explicit[2]||season),explicit:true}
 }
 const clean=stem.replace(/\b(?:part|cour|p)[ ._-]*\d{1,2}\b/gi,' ').replace(tagged?.[0]||'',' ').replace(/\b(?:\d{3,4}p|[xh][ .]?26[45]|av1|hevc|aac|flac|opus|blu[ .-]?ray|web[ .-]?dl|\d+bit)\b/gi,' ').trim()
 if(/\d\s*[-+&]\s*\d|\d\.\d/.test(clean))return null
 const number=clean.match(/\s-\s*(\d{1,5})(?:v\d+)?(?=\s+-\s+|[ .-]*$)/i)||
  clean.match(/(?:^|\s|\.)(\d{1,5})(?:v\d+)?[ .-]*$/i)
 const bracket=name.match(/\[(\d{1,4})(?:v\d+)?\]/i)
 const value=number?.[1]??bracket?.[1]
 return {episode:value===undefined?null:+value,season:Number(season)}
}

export function matchEpisode(files,{episode,season,movie=false,absoluteEpisode,seasonEpisode,fileEpisode,specialTitles,batch=false}){
 const videos=files.filter(f=>f.length>0&&video.test(f.name))
 if(specialTitles){
  const matches=videos.filter(f=>identity.containsTitle(f.name,specialTitles)&&
   !/(?:^|[\s._-])(?:sample|trailer|pv|ncop|nced|bonus|preview)(?:\d+)?\b/i.test(f.name))
  return matches.length===1?matches[0]:null
 }
 const eligible=videos.filter(f=>!extra.test(f.path||f.name))
 const matches=[]
 // Fallback indexes can supply their own numbering without AniZip.
 absoluteEpisode=identity.releaseAbsolute(episode,season,seasonEpisode,absoluteEpisode)
 const offset=absoluteEpisode!=null&&absoluteEpisode!==episode
 for(const file of eligible){
  const parsed=identify(file,movie)
  if(!parsed)continue
  const path=file.path||file.name
  const split=/(?:^|[ (._\/\\-])(?:part|cour|p)[ ._-]*\d{1,2}\b/i.test(path)
  if(season!=null&&Number.isFinite(parsed.season)&&season!==parsed.season)continue
  if(movie){
   if(eligible.length===1&&episode===1&&(!parsed.explicit||parsed.episode===1))matches.push(file)
  }else if(fileEpisode!=null){
   // A verified prologue shifts subsequent episodes as well.
   if(parsed.episode===fileEpisode||(fileEpisode===0&&parsed.episode==null&&/\bprologue\b/i.test(file.name)))matches.push(file)
  }else if(parsed.season===season&&seasonEpisode!=null){
   if(parsed.episode===seasonEpisode||(!parsed.explicit&&split&&
     (parsed.episode===episode||parsed.episode===absoluteEpisode)))matches.push(file)
  }else if(split){
   if(parsed.episode===episode||parsed.episode===absoluteEpisode&&eligible.length===1)matches.push(file)
  }else if(offset){
   if(parsed.episode===absoluteEpisode||!batch&&eligible.length===1&&parsed.episode===episode)matches.push(file)
  }else if(parsed.episode===episode)matches.push(file)
 }
 return matches.length===1?matches[0]:null
}
