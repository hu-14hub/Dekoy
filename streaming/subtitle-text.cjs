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

module.exports={cleanSrt,releaseTags}
