const {createClient}=require('./animetosho-client.cjs')
const {normalize}=require('./media-identity.cjs')
const {cleanSrt,releaseTags}=require('./subtitle-text.cjs')
const {ProviderError}=require('./json-client.cjs')

// Requests are limited to individually compressed text attachments. Never
// follow a feed link to a video, torrent, archive or arbitrary mirror.
const storage=/^https:\/\/storage\.animetosho\.net\/attachments\/[a-f0-9]+\/[a-f0-9]+\.xz(?:\?filename=[^#&\s]*\.xz)?$/i
const partial=/\b(?:signs?|songs?|forced|commentary|karaoke|lyrics|trailer|sample|ncop|nced)\b/i
function acceptable(track){
 const info=track?.info
 return track?.type==='subtitle'&&/^(?:ara|ar|arabic)$/i.test(info?.language_code)&&
  !info.forced&&!partial.test(String(info.name||'').replaceAll('_',' '))&&
  /^(?:ass|ssa|srt|subrip|webvtt|vtt|utf-8)$/i.test(info.format)&&
  typeof track.url==='string'&&storage.test(track.url)
}

async function unpack(bytes,signal){
 if(!bytes.subarray(0,6).equals(Buffer.from('fd377a585a00','hex')))throw Error('Not XZ')
 const {XzReadableStream}=require('xz-decompress')
 const chunks=[]
 let size=0
 for await(const chunk of new XzReadableStream(new Response(bytes).body)){
  signal.throwIfAborted()
  size+=chunk.length
  if(size>4*1024*1024)throw Error('Subtitle too large')
  chunks.push(Buffer.from(chunk))
 }
 return convert(Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/,''))
}

function convert(raw){
 if(!raw||raw.includes('\0'))return
 const lines=raw.replace(/\r\n?/g,'\n').split('\n')
 if(/^WEBVTT\b/.test(raw)){
  raw=lines.map(line=>line.replace(/^((?:\d\d:)?\d\d:\d\d\.\d{3}) --> ((?:\d\d:)?\d\d:\d\d\.\d{3}).*$/,(_,a,b)=>
   [a,b].map(t=>(t.length===9?'00:':'')+t.replace('.',',')).join(' --> '))).join('\n')
  raw=raw.split(/\n\n+/).filter(b=>!b.startsWith('WEBVTT')&&b.includes(' --> '))
   .map(b=>b.slice(b.lastIndexOf('\n',b.indexOf(' --> '))+1)).join('\n\n')
 }else if(/^\[Events\]/im.test(raw)){
  const cues=[]
  const stamp=s=>s.trim().replace(/^(\d{1,2}):(\d\d:\d\d)\.(\d\d)$/,(_,h,t,f)=>h.padStart(2,'0')+':'+t+','+f+'0')
  let dialogue=0
  for(const line of lines){
   if(!/^Dialogue:/i.test(line)||line.length>16384)continue
   const fields=line.split(',')
   if(fields.length<10)continue
   const text=fields.slice(9).join(',')
   if(/\{[^}]*\\p[1-9]/.test(text))continue
   const body=text.replace(/\{[^}]*\}/g,'').replace(/\\[Nn]/g,'\n').replace(/\\h/g,' ').trim()
   if(!body)continue
   if(!/^(?:sign|song|op\b|ed\b|karaoke)/i.test(fields[3].trim())&&/[\u0621-\u064a]/.test(body))dialogue++
   cues.push(stamp(fields[1])+' --> '+stamp(fields[2])+'\n'+body)
  }
  if(dialogue<2)return
  raw=cues.join('\n\n')
 }
 return cleanSrt(raw)
}

function valid(row,ids){
 return row.anidb_aid===ids.aid&&row.anidb_eid===ids.eid&&['complete','unknown'].includes(row.status)&&
  !row.deleted&&!row.is_adult&&row.nyaa_subdom!=='sukebei'&&!partial.test(row.title)
}
function rank(row,release){
 if(typeof release==='string')release={group:release}
 const title=row.title
 const video=releaseTags(release.name||''),other=releaseTags(title)
 const group=normalize(release.group||release.name?.match(/^\[([^\]]+)\]/)?.[1])
 let score=release.animeToshoId===row.id?500:0
 if(normalize(release.name)&&normalize(release.name)===normalize(title))score+=200
 if(video.crc&&video.crc===other.crc)score+=100
 if(group&&group===normalize(title.match(/^\[([^\]]+)\]/)?.[1]))score+=55
 if(/\b(?:ara|arabic)\b/i.test(title))score+=20
 if(/multi(?:ple)?[ ._-]*sub/i.test(title))score+=8
 if((release.resolution||video.resolution)===other.resolution)score+=6
 if(video.source&&video.source===other.source)score+=8
 if(video.codec&&video.codec===other.codec)score+=4
 if(row.num_files>1)score-=25
 return score
}

function videoFile(files,ids,release){
 const numbers=[ids.episode,ids.seasonEpisode,ids.absoluteEpisode].filter(Number.isSafeInteger)
 const videos=files.filter(f=>/\.(?:mkv|mp4|webm)$/i.test(f.filename)&&!partial.test(f.filename))
 const matches=videos.filter(f=>{
  const name=f.filename.split(/[\\/]/).pop().replaceAll('_',' ')
  if(/(?:\bS\d{1,2}E|\bEp?\s*| - )\d+(?:E\d|\s*[-~+&]\s*E?\d{1,3}\b)/i.test(name))return false
  const marker=name.match(/\bS(\d{1,2})[ .-]*E(\d{1,5})\b/i)
  if(marker)return (!ids.season||+marker[1]===ids.season)&&+marker[2]===(ids.seasonEpisode||ids.episode)
  const number=name.match(/(?:\bep?(?:isode)?[ .-]*|\s-\s)(\d{1,5})(?:v\d+)?\b/i)
  if(number)return numbers.includes(+number[1])
  const bare=name.match(/^(?:\[[^\]]+\]\s*)?(\d{1,5})(?:v\d+)?\.(?:mkv|mp4|webm)$/i)
  return bare?numbers.includes(+bare[1]):videos.length===1
 })
 if(matches.length!==1)return
 const file=matches[0]
 const crc=releaseTags(release.name||'').crc
 if(crc&&file.crc32&&crc!==String(file.crc32).toLowerCase())return
 return file
}
const animeTosho={
 id:'animetosho',
 create({client}){
  const feed=createClient({client})
  const files=client({base:'',name:'AnimeTosho subtitles',format:'XZ',accept:'application/octet-stream',
   spacing:1000,decode:unpack})
  return {
   async search({ids,release={}},signal){
    const rows=await feed.episode(ids.eid,{limit:100,signal})
    return rows.filter(row=>valid(row,ids)).map(row=>({row,score:rank(row,release)}))
     .sort((a,b)=>b.score-a.score).map(({row})=>({id:row.id,language:'ar',format:'srt',ids,release,hash:row.info_hash}))
   },
   async download({id,ids,release,hash},signal){
    const row=await feed.torrent(id,{signal})
    if(!valid(row,ids)||hash&&row.info_hash!==hash)return
    const file=videoFile(row.files,ids,release)
    const tracks=(Array.isArray(file?.attachments)?file.attachments:[]).filter(acceptable)
     .sort((a,b)=>Number(!!b.info.default)-Number(!!a.info.default))
    for(const track of tracks.slice(0,2)){
     try{
      const text=await files.get(track.url,v=>v,signal)
      if(text)return text
     }catch(error){
      signal.throwIfAborted()
      if(!(error instanceof ProviderError)||error.retryAt||[401,403,429].includes(error.status))throw error
     }
    }
   }
  }
 }
}
module.exports={animeTosho,convert,unpack,videoFile}
