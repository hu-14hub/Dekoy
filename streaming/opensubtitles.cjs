const {ProviderError}=require('./json-client.cjs')
// Never forward the video URL, torrent hash or local filename to a subtitle service.
const {normalize}=require('./media-identity.cjs')
const allowed=/^https:\/\/subs[0-9]*\.strem\.io\/en\/download\/subencoding-stremio-utf8\/src-api\/file\/[1-9]\d{0,14}$/
const {cleanSrt,releaseTags,aliases,compatible}=require('./subtitle-text.cjs')
function candidates(rows,identity,release={}){
 if(typeof release==='string')release={group:release}
 const group=normalize(release.group)
 const video=releaseTags(release.name||'')
 const names=aliases(identity.titles||[])
 const ranked=new Map()
 for(const row of rows){
  if(row?.lang!=='ara'||typeof row.url!=='string'||!allowed.test(row.url))continue
  if(identity.movie?row.season||row.episode:row.season!==identity.season||row.episode!==identity.episode)continue
  const labels=[row.subtitleFileName,row.movieReleaseName].filter(v=>typeof v==='string').map(v=>v.slice(0,512))
  if(!labels.every(v=>compatible(v,identity,names)))continue
  const label=labels.join(' ')
  const subtitle=releaseTags(label+' '+(row.releaseFormat||''))
  const normalized=normalize(label)
  let score=names.some(n=>normalized.includes(n))?8:0
  if(video.crc&&video.crc===subtitle.crc)score+=100
  if(group&&(group===normalize(row.releaseGroup)||labels.some(v=>normalize(v.match(/^\[([^\]]+)\]/)?.[1])===group)))score+=30
  if(video.source&&subtitle.source)score+=video.source===subtitle.source?18:-18
  if(subtitle.resolution===(release.resolution||video.resolution))score+=4
  if(video.codec&&video.codec===subtitle.codec)score+=2
  if(!ranked.has(row.url)||ranked.get(row.url).score<score)ranked.set(row.url,{row,score})
 }
 return [...ranked.values()].sort((a,b)=>b.score-a.score).map(r=>r.row)
}
const openSubtitles={
 id:'opensubtitles',
 create({client}){
  const index=client({base:'https://opensubtitles-v3.strem.io/subtitles/',name:'OpenSubtitles',
   accept:'application/json',format:'JSON',parse:JSON.parse})
  const files=client({base:'',name:'OpenSubtitles',format:'SRT',accept:'*/*',parse:cleanSrt})
  return {
   async search({identity,release},signal){
    const {movie,imdb,season,episode}=identity
    if(!/^tt[0-9]{7,12}$/.test(imdb)||(!movie&&![season,episode].every(n=>Number.isSafeInteger(n)&&n>0)))return []
    const key=movie?'movie/'+imdb:'series/'+imdb+':'+season+':'+episode
    const rows=await index.get(key+'.json',data=>{
     if(!Array.isArray(data?.subtitles))throw new ProviderError('Invalid OpenSubtitles index')
     return data.subtitles.filter(row=>row?.lang==='ara')
    },signal)
    return candidates(rows,identity,release).map(row=>({id:row.url,language:'ar',format:'srt',
     hint:{labels:[row.subtitleFileName,row.movieReleaseName],group:row.releaseGroup,source:row.releaseFormat}}))
   },
   async download({id},signal){
    if(typeof id!=='string'||!allowed.test(id))throw new ProviderError('Invalid subtitle URL',400)
    return files.get(id,v=>v,signal)
   }
  }
 }
}
module.exports={openSubtitles,cleanSrt,candidates}
