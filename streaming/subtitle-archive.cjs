const {fromBufferPromise}=require('yauzl')
const {crc32}=require('node:zlib')
const {convert,compatible,aliases}=require('./subtitle-text.cjs')

function decode(bytes){
 const encoding=bytes[0]===255&&bytes[1]===254?'utf-16le':bytes[0]===254&&bytes[1]===255?'utf-16be':'utf-8'
 try{return new TextDecoder(encoding,{fatal:true}).decode(bytes)}
 catch{return new TextDecoder('windows-1256').decode(bytes)}
}

// A pack requires an explicit episode, even if only one archive member is readable.
function matches(name,identity,pack){
 const stem=name.replace(/\.(srt|ass|ssa|vtt|zip)$/i,'').replaceAll('_',' ')
 if(!compatible(stem,identity,aliases(identity.titles||[])))return false
 const number=stem.match(/^(?:\[[^\]]+\]\s*)?(\d{1,5})(?:v\d+)?(?:[ .-](?:ara?|arabic))?$/i)
 if(number&&!identity.movie)return [+identity.episode,identity.absoluteEpisode].includes(+number[1])
 if(/(?:\bS\d{1,2}E|\bEp?|\s-\s)\d+(?:E\d|[ .]*[-~+&][ .]*E?\d{1,3}\b)/i.test(stem))return false
 if(identity.movie||!pack)return true
 return /\b(?:s\d{1,2}[ .-]*e|\d{1,2}x|season[ .-]*\d{1,2}[ .-]*episode[ .-]*|ep?(?:isode)?[ .-]*)\d{1,5}\b/i.test(stem)||
  /\s-\s\d{1,5}(?:v\d+)?\b/i.test(stem)
}

async function extract(data,identity,pack,signal){
 signal.throwIfAborted()
 const zip=await fromBufferPromise(Buffer.from(data),{strictFileNames:true,validateEntrySizes:true})
 try{
  if(zip.entryCount>400)return
  const files=[]
  for await(const entry of zip.eachEntry()){
   signal.throwIfAborted()
   if(!/\.(?:srt|ass|ssa|vtt)$/i.test(entry.fileName))continue
   if(entry.isEncrypted()||entry.uncompressedSize>4*1024*1024||
      (entry.externalFileAttributes>>>16&0xf000)===0xa000)continue
   files.push(entry)
  }
  const possible=files.filter(entry=>{
   const parts=entry.fileName.split('/')
   const name=parts.pop()
   if(!identity.movie){
    for(const part of parts){
     const season=part.match(/(?:^|[ ._-])(?:season[ ._-]*|s)(\d{1,2})(?:$|[ ._-])/i)
     if(season&&+season[1]!==identity.season)return false
    }
   }
   return matches(name,identity,pack||files.length>1)
  })
  if(possible.length!==1)return
  const entry=possible[0]
  const stream=await zip.openReadStreamPromise(entry)
  let size=0
  const chunks=[]
  for await(const chunk of stream){
   signal.throwIfAborted()
   size+=chunk.length
   if(size>entry.uncompressedSize)return
   chunks.push(chunk)
  }
  const bytes=Buffer.concat(chunks)
  if(size!==entry.uncompressedSize||crc32(bytes)!==entry.crc32)return
  return convert(decode(bytes))
 }finally{zip.close()}
}
module.exports={extract,matches}
