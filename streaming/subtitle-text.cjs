const {normalize}=require('./media-identity.cjs')
function releaseTags(name){
 const text=name.replaceAll('_',' ')
 const source=/blu[ .-]?ray|bd(?:rip|remux|mv)|brrip|\bbd\b/i.test(text)?'bd':
  /web[ .-]?(?:dl|rip)|\bweb\b/i.test(text)?'web':/\bhdtv\b/i.test(text)?'tv':null
 const codec=/hevc|[hx][ .-]?265/i.test(text)?'hevc':/avc|[hx][ .-]?264/i.test(text)?'avc':/\bav1\b/i.test(text)?'av1':null
 return {source,codec,resolution:Number(text.match(/(\d{3,4})p\b/i)?.[1]),
  crc:text.match(/\[([a-f0-9]{8})\]/i)?.[1].toLowerCase()}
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

function aliases(titles){
 return titles.map(t=>normalize(t.replace(/\s*\(\d{4}\)\s*$/,'').replace(/\s+(?:season\s*|s)\d+(?:p\d+)?$/i,''))).filter(t=>t.length>=4)
}
// The index is queried by IMDb ID. Explicit conflicting metadata always wins over release similarity.
function compatible(name,identity,names){
 const {movie,season,episode,absoluteEpisode}=identity
 const text=name.replaceAll('_',' ')
 const paired=text.match(/(?:^|\s-\s|\bep?\s*)(\d{1,5})\s*\((\d{1,5})\)/i)
 if(paired&&!movie&&(+paired[2]!==absoluteEpisode||![episode,identity.ordinal].includes(+paired[1])))return false
 if(/\b(forced|signs|songs|commentary|trailer|sample|ncop|nced)\b/i.test(text))return false
 const markers=[...text.matchAll(/\b(?:s(\d{1,2})[ .-]*e|(\d{1,2})x|season[ .-]*(\d{1,2})[ .-]*episode[ .-]*)(\d{1,5})(?:v\d+)?(?!\d)/gi)]
 if(movie&&names.length){
  const title=normalize(text.replace(/\[[^\]]*\]/g,'').split(/\b(?:19\d\d|20\d\d|\d{3,4}p|bluray|brrip|web)\b/i)[0])
  if(title.length>=5&&!names.some(n=>title.includes(n)||n.includes(title)))return false
 }
 if(markers.length){
  const [marker]=markers
  const s=Number(marker[1]||marker[2]||marker[3]),n=+marker[4]
  const cumulative=n===identity.ordinal&&((s===season&&identity.cumulativeTag)||(s===1&&identity.firstSeasonTag))
  if(movie||markers.length>1||(!cumulative&&(s!==season||n!==episode)))return false
  if(/^(?:e\d|[ .]*[-+&][ .]*e?\d{1,3}\b)/i.test(text.slice(marker.index+marker[0].length)))return false
  const prefix=normalize(text.slice(0,marker.index).replace(/\[[^\]]*\]/g,'').replace(/\b(?:19|20)\d\d\b/g,''))
  if(names.length&&prefix.length>=5&&!names.some(n=>prefix.includes(n)||n.includes(prefix)))return false
 }else{
  const tagged=text.match(/\b(?:s|season[ .-]*)(\d{1,2})\b/i)
  if(tagged&&+tagged[1]!==season)return false
  const number=text.match(/(?:\bep?(?:isode)?[ .-]*|\s-\s)(\d{1,5})(?:v\d+)?\b/i)||
   (!movie&&text.match(/^(?:\[[^\]]+\]\s*)?(\d{1,5})(?:v\d+)?(?:[ .-](?:ara?|arabic))?\.(?:srt|ass|ssa|vtt)$/i))
  if(number&&(movie||(+number[1]!==episode&&+number[1]!==absoluteEpisode&&
    !(paired&&+number[1]===+paired[1]))))return false
 }
 return true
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

module.exports={cleanSrt,releaseTags,aliases,compatible,convert}
