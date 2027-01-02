// Read only the already verified startup buffer. A truncated table is unknown,
// never proof that a file lacks Arabic. Descend through fixed container paths.
function* elements(data,mkv){
 let pos=0
 function vint(id){
  const first=data[pos]
  if(!first)throw Error('Invalid EBML integer')
  const n=Math.clz32(first)-23
  if(pos+n>data.length||id&&n>4)throw Error('Incomplete EBML integer')
  let v=id?first:first&(255>>n)
  pos++
  for(let i=1;i<n;i++)v=v*256+data[pos++]
  return v
 }
 while(pos<data.length){
  let id,length
  if(mkv){
   id=vint(true)
   length=vint(false)
  }else{
   length=data.readUInt32BE(pos)-8
   id=data.toString('latin1',pos+4,pos+8)
   pos+=8
  }
  if(length<0||pos+length>data.length){
   // An MKV segment can contain a complete Tracks table in a partial segment.
   if(id===0x18538067&&length>0)yield [id,data.subarray(pos)]
   throw Error('Incomplete element')
  }
  yield [id,data.subarray(pos,pos+length)]
  pos+=length
 }
}
function child(data,id,mkv=false){
 for(const [key,bytes] of elements(data,mkv))if(key===id)return bytes
}
function matroska(data){
 const tracks=child(child(data,0x18538067,true),0x1654ae6b,true)
 const subs=[]
 for(const [id,entry] of elements(tracks,true)){
  if(id!==0xae)continue
  const fields=new Map(elements(entry,true))
  if(fields.get(0x83)?.at(-1)!==17||fields.get(0xb9)?.at(-1)===0)continue
  const code=(fields.get(0x22b59d)??fields.get(0x22b59c))?.toString()
  subs.push({code,title:fields.get(0x536e)?.toString()||'',forced:fields.get(0x55aa)?.at(-1)===1})
 }
 return subs
}
function mp4(data){
 const subs=[]
 for(const [type,track] of elements(child(data,'moov'),false)){
  if(type!=='trak')continue
  const media=child(track,'mdia')
  const handler=child(media,'hdlr').toString('latin1',8,12)
  if(!['sbtl','subt','text','clcp'].includes(handler))continue
  const mdhd=child(media,'mdhd')
  const packed=mdhd.readUInt16BE(mdhd[0]===1?32:20)
  const code=[10,5,0].map(n=>String.fromCharCode(96+((packed>>n)&31))).join('')
  subs.push({code,title:child(media,'hdlr').toString('utf8',24)})
 }
 return subs
}
// Probe only verified bytes. Unknown or truncated timing cannot justify a switch.
export function mediaDuration(header){
 try{
  let seconds
  if(header.readUInt32BE(0)===0x1a45dfa3){
   const info=child(child(header,0x18538067,true),0x1549a966,true)
   const scale=child(info,0x2ad7b1,true)
   const ticks=child(info,0x4489,true)
   const value=ticks.length===4?ticks.readFloatBE():ticks.readDoubleBE()
   seconds=value*(scale?scale.readUIntBE(0,scale.length):1000000)/1e9
  }else{
   const h=child(child(header,'moov'),'mvhd')
   const offset=h[0]===1?20:12
   seconds=(h[0]===1?Number(h.readBigUInt64BE(24)):h.readUInt32BE(16))/h.readUInt32BE(offset)
  }
  if(seconds>0&&seconds<604800)return seconds
 }catch{}
}
export function embeddedSubtitles(header){
 try{
  return header.readUInt32BE(0)===0x1a45dfa3?matroska(header):mp4(header)
 }catch{return null}
}
