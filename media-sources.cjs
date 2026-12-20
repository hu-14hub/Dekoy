const fs=require('node:fs/promises')
const os=require('node:os')
const path=require('node:path')
const {createHmac,randomBytes}=require('node:crypto')

function episodeKey(value,play=false){
 if(!value||!Number.isSafeInteger(value.aniId)||value.aniId<1||value.aniId>2147483647||
    !Number.isSafeInteger(value.episode)||value.episode<0||value.episode>100000||
    Object.keys(value).some(k=>!['aniId','episode',...(play?['source']:[])].includes(k))||
    (play&&!/^[a-f0-9]{32}$/.test(value.source)))return null
 return value.aniId+':'+value.episode
}

function streamURL(value){
 if(typeof value!=='string'||value.length>16000||/[\x00-\x20]/.test(value))return
 try{
  const url=new URL(value)
  if(url.username||url.password||url.hash)return
  if(url.protocol==='https:'||(url.protocol==='http:'&&['127.0.0.1','[::1]','localhost'].includes(url.hostname)))
   return url.href
 }catch{}
}

async function localFile(file){
 if(typeof file!=='string'||!path.isAbsolute(file)||/^[\\/]{2}|[\0\r\n]/.test(file)||!/\.(mp4|mkv)$/i.test(file))return
 try{
  const full=await fs.realpath(file)
  if(!/^[\\/]{2}/.test(full)&&/\.(mp4|mkv)$/i.test(full)&&(await fs.stat(full)).isFile())return full
 }catch{}
}

// Only the server reads trusted configuration. No browser-provided path or URL is resolved.
function createResolver({
 library=process.env.DEKOY_LIBRARY||path.join(os.homedir(),'Videos','Dekoy'),
 config=process.env.DEKOY_SOURCES||path.join(process.env.LOCALAPPDATA||os.homedir(),'Dekoy','sources.json')
}={}){
 const secret=randomBytes(32)
 return async function resolve(value){
  const key=episodeKey({aniId:value.aniId,episode:value.episode})
  if(!key)throw Error('Invalid episode')
  const sources=[]
  let warning=''
  function add(location,label){
   if(!location||sources.some(s=>s.location===location))return
   const id=createHmac('sha256',secret).update(key+'\0'+location).digest('hex').slice(0,32)
   sources.push({id,label,location})
  }
  const base=path.join(library,String(value.aniId),String(value.episode))
  for(const ext of ['mp4','mkv'])add(await localFile(base+'.'+ext),'Local '+ext.toUpperCase())
  let entries=[]
  try{
   const manifest=JSON.parse((await fs.readFile(config,'utf8')).replace(/^\uFEFF/,''))
   if(!manifest||typeof manifest!=='object'||Array.isArray(manifest))throw Error('Invalid manifest')
   entries=manifest[key]??[]
   if(!Array.isArray(entries))throw Error('Invalid sources')
  }catch(error){
   if(error.code!=='ENOENT')warning='Check the local sources.json configuration.'
   entries=[]
  }
  for(const item of entries){
   if(!item||typeof item!=='object'||Boolean(item.file)===Boolean(item.url)){
    warning='Invalid source configuration.'
    continue
   }
   if(item.expiresAt!==undefined&&!(Date.parse(item.expiresAt)>Date.now())){
    warning='A stream has expired. Refresh its link in sources.json.'
    continue
   }
   const location=item.file?await localFile(item.file):streamURL(item.url)
   if(!location){warning='A configured source is unavailable.';continue}
   const label=typeof item.label==='string'?item.label.trim().slice(0,64):''
   add(location,label||((item.file?'Local file ':'Stream ')+(sources.length+1)))
  }
  return {sources,warning}
 }
}
module.exports={createResolver,episodeKey}
