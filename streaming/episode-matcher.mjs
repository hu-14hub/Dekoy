// Match numbers in the file itself. Never pick the largest file in a batch.
const video=/\.(mkv|mp4|m4v|webm)$/i
const extra=/(?:^|[\s._/\\\[-])(?:samples?|trailers?|extras?|creditless|ncop|nced|op|ed|pv|specials?|ova|oad|bonus|menu)(?:\d+)?(?=$|[\s._/\\\]-])/i
function identify(file){
 const name=file.name.replace(video,'').replace(/_/g,' ')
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
  const after=stem.slice(explicit.index+explicit[0].length)
  if(/^(?:e\d|[ .]*[-+&][ .]*(?:s\d+)?e?\d|\.\d(?!\d{2,3}p))/i.test(after))return null
  if(season&&(explicit[1]||explicit[2])&&+season!==Number(explicit[1]||explicit[2]))return null
  return {episode:+explicit[3],season:Number(explicit[1]||explicit[2]||season),explicit:true}
 }
 const clean=stem.replace(tagged?.[0]||'',' ').replace(/\b(?:\d{3,4}p|[xh][ .]?26[45]|av1|hevc|aac|flac|opus|blu[ .-]?ray|web[ .-]?dl|\d+bit)\b/gi,' ').trim()
 if(/\d\s*[-+&]\s*\d|\d\.\d/.test(clean))return null
 const number=clean.match(/\s-\s*(\d{1,5})(?:v\d+)?(?=\s+-\s+|[ .-]*$)/i)||
  clean.match(/(?:^|\s|\.)(\d{1,5})(?:v\d+)?[ .-]*$/i)
 const bracket=name.match(/\[(\d{1,4})(?:v\d+)?\]/i)
 const value=number?.[1]??bracket?.[1]
 return {episode:value===undefined?null:+value,season:Number(season)}
}

export function matchEpisode(files,{episode,season,movie=false,absoluteEpisode}){
 const eligible=files.filter(f=>f.length>0&&video.test(f.name)&&!extra.test(f.path||f.name))
 const matches=[]
 for(const file of eligible){
  const parsed=identify(file)
  if(!parsed)continue
  if(season!=null&&Number.isFinite(parsed.season)&&season!==parsed.season)continue
  if(movie){
   if(eligible.length===1&&episode===1&&(!parsed.explicit||parsed.episode===1))matches.push(file)
  }else if(parsed.episode===episode||
    (absoluteEpisode!=null&&!Number.isFinite(parsed.season)&&parsed.episode===absoluteEpisode)){
   matches.push(file)
  }
 }
 return matches.length===1?matches[0]:null
}
