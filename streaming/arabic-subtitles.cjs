const {createJsonClient,createProviderClient}=require('./json-client.cjs')
const {createEpisodeMapping,sharedMapping}=require('./episode-mapping.cjs')
const {randomBytes}=require('node:crypto')
const fs=require('node:fs/promises')
const path=require('node:path')
const os=require('node:os')

// Never forward the video URL, torrent hash or local filename to a subtitle service.
function candidates(rows,identity,group){
 const score=row=>Number(Boolean(group)&&typeof row.releaseGroup==='string'&&row.releaseGroup.toLowerCase()===group.toLowerCase())
 return rows.filter(row=>row?.lang==='ara'&&
  /^https:\/\/subs[0-9]*\.strem\.io\/en\/download\/subencoding-stremio-utf8\/src-api\/file\/[1-9]\d{0,14}$/.test(row.url)&&
  (identity.movie?!row.season&&!row.episode:row.season===identity.season&&row.episode===identity.episode)&&
  !/\b(forced|signs|songs|commentary)\b/i.test(row.subtitleFileName||''))
  .sort((a,b)=>score(b)-score(a))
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
 return async(value,group,cancel)=>{
  const signal=AbortSignal.any([cancel,AbortSignal.timeout(16000)])
  const identity=await mapping.subtitleIdentity(value,signal)
  if(!identity)return
  const {movie,imdb,season,episode}=identity
  const key=movie?'movie/'+imdb:'series/'+imdb+':'+season+':'+episode
  const rows=await index.get(key+'.json',data=>Array.isArray(data?.subtitles)?data.subtitles:[],signal)
  for(const row of candidates(rows,identity,group).slice(0,3)){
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
function subtitleSession(value,group,send,lookup=discover){
 const controller=new AbortController()
 let task,file
 async function load(){
  const text=await lookup(value,group,controller.signal)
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
