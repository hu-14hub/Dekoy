const {createJsonClient,createProviderClient}=require('./json-client.cjs')
const {createEpisodeMapping,sharedMapping}=require('./episode-mapping.cjs')
const {randomBytes}=require('node:crypto')
const fs=require('node:fs/promises')
const path=require('node:path')
const os=require('node:os')

// Never forward the video URL, torrent hash or local filename to a subtitle service.
const {normalize}=require('./media-identity.cjs')
const download=/^https:\/\/subs[0-9]*\.strem\.io\/en\/download\/subencoding-stremio-utf8\/src-api\/file\/[1-9]\d{0,14}$/
function releaseTags(name){
 const text=name.replaceAll('_',' ')
 const source=/blu[ .-]?ray|bd(?:rip|remux|mv)|brrip|\bbd\b/i.test(text)?'bd':
  /web[ .-]?(?:dl|rip)|\bweb\b/i.test(text)?'web':/\bhdtv\b/i.test(text)?'tv':null
 const codec=/hevc|[hx][ .-]?265/i.test(text)?'hevc':/avc|[hx][ .-]?264/i.test(text)?'avc':/\bav1\b/i.test(text)?'av1':null
 return {source,codec,resolution:Number(text.match(/(\d{3,4})p\b/i)?.[1]),
  crc:text.match(/\[([a-f0-9]{8})\]/i)?.[1].toLowerCase()}
}
function aliases(titles){
 return titles.map(t=>normalize(t.replace(/\s*\(\d{4}\)\s*$/,'').replace(/\s+(?:season\s*|s)\d+(?:p\d+)?$/i,''))).filter(t=>t.length>=4)
}
// The index is queried by IMDb ID. Explicit conflicting metadata always wins over release similarity.
function compatible(name,identity,names){
 const {movie,season,episode,absoluteEpisode}=identity
 const text=name.replaceAll('_',' ')
 if(/\b(forced|signs|songs|commentary|trailer|sample|ncop|nced)\b/i.test(text))return false
 const markers=[...text.matchAll(/\b(?:s(\d{1,2})[ .-]*e|(\d{1,2})x|season[ .-]*(\d{1,2})[ .-]*episode[ .-]*)(\d{1,5})(?:v\d+)?(?!\d)/gi)]
 if(movie&&names.length){
  const title=normalize(text.replace(/\[[^\]]*\]/g,'').split(/\b(?:19\d\d|20\d\d|\d{3,4}p|bluray|brrip|web)\b/i)[0])
  if(title.length>=5&&!names.some(n=>title.includes(n)||n.includes(title)))return false
 }
 if(markers.length){
  const [marker]=markers
  if(movie||markers.length>1||Number(marker[1]||marker[2]||marker[3])!==season||+marker[4]!==episode)return false
  if(/^(?:e\d|[ .]*[-+&][ .]*e?\d{1,3}\b)/i.test(text.slice(marker.index+marker[0].length)))return false
  const prefix=normalize(text.slice(0,marker.index).replace(/\[[^\]]*\]/g,'').replace(/\b(?:19|20)\d\d\b/g,''))
  if(names.length&&prefix.length>=5&&!names.some(n=>prefix.includes(n)||n.includes(prefix)))return false
 }else{
  const tagged=text.match(/\b(?:s|season[ .-]*)(\d{1,2})\b/i)
  if(tagged&&+tagged[1]!==season)return false
  const number=text.match(/(?:\bep?(?:isode)?[ .-]*|\s-\s)(\d{1,5})(?:v\d+)?\b/i)
  if(number&&(movie||(+number[1]!==episode&&+number[1]!==absoluteEpisode)))return false
 }
 return true
}
function candidates(rows,identity,release={}){
 if(typeof release==='string')release={group:release}
 const group=normalize(release.group)
 const video=releaseTags(release.name||'')
 const names=aliases(identity.titles||[])
 const ranked=new Map()
 for(const row of rows){
  if(row?.lang!=='ara'||typeof row.url!=='string'||!download.test(row.url))continue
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
function cleanSrt(text){
 // Rebuild plain UTF-8 SRT only. Reject HTML error pages, playlists and archives.
 if(text.includes('\0')||text.includes('\ufffd'))return
 // Some UTF-8 files were decoded as Windows-1252 and encoded a second time.
 if(/[\u00d8\u00d9]/.test(text)&&!/[\u0621-\u064a]/.test(text)){
  const table='\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178'
  const bytes=Array.from(text,c=>c.charCodeAt(0)<=255?c.charCodeAt(0):128+table.indexOf(c))
  text=Buffer.from(bytes).toString()
  if(text.includes('\ufffd'))return
 }
 const cues=[]
 let letters=0
 for(const block of text.trim().replace(/\r\n?/g,'\n').split(/\n[ \t]*\n+/)){
  const lines=block.trim().split('\n')
  if(/^\d+$/.test(lines[0]))lines.shift()
  const time=lines.shift()
  if(!/^\d\d:[0-5]\d:[0-5]\d,\d{3} --> \d\d:[0-5]\d:[0-5]\d,\d{3}$/.test(time)||time.slice(0,12)>=time.slice(-12))continue
  const body=lines.map(line=>line.slice(0,2048).replace(/<[^>]*>|\{[^}]*\}/g,'').trim()).filter(Boolean).join('\n')
  if(!body)continue
  letters+=(body.match(/[\u0621-\u064a]/g)||[]).length
  cues.push((cues.length+1)+'\n'+time+'\n'+body)
 }
 if(letters>=20&&cues.length>=2)return cues.join('\n\n')+'\n'
}
function createArabicDiscovery(options={}){
 const mapping=options.request?createEpisodeMapping(options):sharedMapping
 const index=createJsonClient({base:'https://opensubtitles-v3.strem.io/subtitles/',name:'OpenSubtitles'},options)
 const files=createProviderClient({base:'',name:'Arabic subtitles',format:'SRT',accept:'*/*',parse:cleanSrt},options)
 return async(value,release,cancel)=>{
  const signal=AbortSignal.any([cancel,AbortSignal.timeout(16000)])
  const identity=await mapping.subtitleIdentity(value,signal)
  if(!identity)return
  const {movie,imdb,season,episode}=identity
  const key=movie?'movie/'+imdb:'series/'+imdb+':'+season+':'+episode
  const rows=await index.get(key+'.json',data=>Array.isArray(data?.subtitles)?data.subtitles:[],signal)
  for(const row of candidates(rows,identity,release).slice(0,3)){
   try{
    const text=await files.get(row.url,v=>v,signal)
    if(text)return text
   }catch(error){
    if(signal.aborted||error.status===429)throw error
   }
  }
 }
}
const discover=createArabicDiscovery()
function subtitleSession(value,release,send,lookup=discover){
 const controller=new AbortController()
 let task,file
 async function load(){
  const text=await lookup(value,release,controller.signal)
  if(!text||controller.signal.aborted)return
  const token=randomBytes(16).toString('hex')
  const target=path.join(os.tmpdir(),'dekoy-'+token+'.ar.srt')
  const handle=await fs.open(target,'wx',0o600)
  file=target
  try{await handle.writeFile(text)}finally{await handle.close()}
  if(!controller.signal.aborted)send('arabic '+token+'\n')
 }
 return {
  request(){task??=load().catch(()=>{})}, // Subtitle outages must never interrupt playback.
  async close(){
   controller.abort()
   await task
   if(file)await fs.unlink(file).catch(()=>{})
  }
 }
}
module.exports={createArabicDiscovery,subtitleSession,cleanSrt,candidates}
