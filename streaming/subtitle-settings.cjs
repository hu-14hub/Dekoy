const fs=require('node:fs/promises')
const path=require('node:path')
const {randomUUID}=require('node:crypto')
const {createKeyStore}=require('./subtitle-keys.cjs')

const providers=[
 ['opensubtitles','OpenSubtitles',false],['animetosho','AnimeTosho',false],
 ['subdl','SubDL',true],['subsource','SubSource',true],['wyzie','Wyzie',true]
]
function createSubtitleSettings(root=process.env.LOCALAPPDATA,keys=createKeyStore(root)){
 const file=path.join(root,'Dekoy','subtitle-providers.json')
 const ids=providers.map(([id])=>id)
 async function enabled(){
  try{
   const list=JSON.parse(await fs.readFile(file,'utf8'))
   if(!Array.isArray(list)||list.some(id=>!ids.includes(id)))throw Error('Invalid preferences')
   return list
  }catch(error){if(error.code==='ENOENT')return [...ids];throw error}
 }
 async function update(action,value){
  const list=await enabled()
  if(action!=='subtitle-settings'){
   const provider=providers.find(([id])=>id===value?.id)
   if(!provider)throw Error('Unknown provider')
   const [id,,requiresKey]=provider
   if(action==='subtitle-enabled'&&typeof value.enabled==='boolean'){
    if(value.enabled&&!list.includes(id))list.push(id)
    if(!value.enabled&&list.includes(id))list.splice(list.indexOf(id),1)
    await fs.mkdir(path.dirname(file),{recursive:true})
    const tmp=file+'.'+randomUUID()
    try{
     await fs.writeFile(tmp,JSON.stringify(list),{flag:'wx',mode:0o600})
     await fs.rename(tmp,file)
    }finally{await fs.rm(tmp,{force:true})}
   }else if(requiresKey&&action==='subtitle-key')await keys.set(id,value.key)
   else if(requiresKey&&action==='subtitle-remove')await keys.remove(id)
   else throw Error('Invalid provider action')
  }
  return Promise.all(providers.map(async([id,name,requiresKey])=>({
   id,name,requiresKey,enabled:list.includes(id),saved:requiresKey&&await keys.has(id)
  })))
 }
 let queue=Promise.resolve()
 return {enabled,run(action,value){
  const result=queue.then(()=>update(action,value))
  queue=result.catch(()=>{})
  return result
 }}
}
module.exports={createSubtitleSettings}
