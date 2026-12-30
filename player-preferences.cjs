// Only exchange known values. Never return INI contents, paths or credentials.
const fs=require('node:fs/promises')
const path=require('node:path')
const modes=['Show skip button','Skip automatically','Always play']
const seconds=['5 seconds','10 seconds','15 seconds','30 seconds']
const video={
 hdr:['HDR',[false,null,null,true]],anime:['Preset',['Off','Performance','Balanced','Quality','Ultra','Automatic']],
 fit:['Fill',['Fit','Fill']],skip:['Seek',seconds,1],count:['Countdown',seconds],
 intro:['Opening',modes],ending:['Ending',modes],audio:['Audio',['Original','Japanese','English','Arabic']]
}
const subtitles={
 sub:['Preferred language',['Automatic','English','Japanese','Arabic','Spanish','Portuguese','French','German','Italian','Chinese','Korean','Russian','Hindi','Turkish','Indonesian','Thai','Vietnamese','Dutch','Polish','Persian']],
 font:['Font',['Segoe UI','Arial','Georgia','Consolas']],size:['Text size',['Medium','Large','Extra large','Small']],
 color:['Text color',['White','Yellow','Cyan','Ivory']],outline:['Outline',['Medium','Heavy','None','Thin']],
 bg:['Background',[false,true]],position:['Position',['Bottom','Raised','Middle','High']]
}
async function preferences(change={},root=process.env.LOCALAPPDATA){
 if(!root||!change||typeof change!=='object'||Array.isArray(change))throw Error()
 const fields={...video,...subtitles}
 for(const [id,value] of Object.entries(change)){
  if(id==='sub'&&value==='Off')continue
  if(!Object.hasOwn(fields,id)||value===null||!fields[id][1].includes(value))throw Error()
 }
 const dir=path.join(root,'Dekoy')
 const result={}
 for(const [section,map] of [['Video',{...video,off:['CaptionsOff',[false,true]]}],['Subtitles',subtitles]]){
  const file=path.join(dir,section.toLowerCase()+'.ini')
  let bytes
  try{bytes=await fs.readFile(file)}catch(e){if(e.code!=='ENOENT')throw e;bytes=Buffer.alloc(0)}
  const encoding=bytes[0]===255&&bytes[1]===254?'utf16le':'latin1'
  const lines=bytes.length?bytes.toString(encoding).trimEnd().split(/\r?\n/):[]
  let header=lines.findIndex(l=>l.trim().toLowerCase()==='['+section.toLowerCase()+']')
  let dirty=false
  for(const [id,[key,options,fallback=0]] of Object.entries(map)){
   let end=header+1
   while(end<lines.length&&!lines[end].trim().startsWith('['))end++
   const i=lines.findIndex((l,n)=>header>=0&&n>header&&n<end&&l.split('=')[0].trim().toLowerCase()===key.toLowerCase())
   let next=id==='off'?(change.sub===undefined?undefined:change.sub==='Off'):change[id]
   if(id==='sub'&&next==='Off')next=undefined
   result[id]=next??options[Number.parseInt(lines[i]?.split('=')[1],10)]??options[fallback]
   if(next===undefined)continue
   if(header<0){header=lines.length;lines.push('['+section+']');end=lines.length}
   const pair=key+'='+options.indexOf(next)
   if(i<0)lines.splice(end,0,pair)
   else lines[i]=pair
   dirty=true
  }
  if(dirty){
   await fs.mkdir(dir,{recursive:true})
   const tmp=file+'.'+require('node:crypto').randomUUID()
   try{
    await fs.writeFile(tmp,lines.join('\r\n').replace(/(\r\n)+$/,'')+'\r\n',{encoding,flag:'wx'})
    await fs.rename(tmp,file)
   }finally{await fs.rm(tmp,{force:true})}
  }
 }
 if(result.off)result.sub='Off'
 delete result.off
 return result
}
module.exports={preferences}
