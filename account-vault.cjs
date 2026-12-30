'use strict'
const fs=require('node:fs/promises'), path=require('node:path'),crypto=require('node:crypto')
const {protectSession,unprotectSession}=require('./streaming/subtitle-keys.cjs')
function vault(root,device){
 if(process.platform!=='win32'||!path.isAbsolute(root)||!/^[a-f0-9]{64}$/.test(device))throw Error('Invalid vault')
 const dir=path.join(root,'Dekoy','Sessions'),file=path.join(dir,device+'.dpapi')
 async function check(){
  for(const item of [path.dirname(dir),dir,file]){
   try{if((await fs.lstat(item)).isSymbolicLink())throw Error('Invalid session file')}
   catch(e){if(e.code!=='ENOENT')throw e}
  }
 }
 async function read(){
  await check()
  let encrypted
  try{encrypted=await fs.readFile(file)}catch(e){if(e.code==='ENOENT')return null;throw e}
  if(encrypted.length>65536)throw Error('Invalid session')
  const plain=await unprotectSession(encrypted)
  try{
   const record=JSON.parse(plain.toString())
   if(record.device!==device)throw Error('Session mismatch')
   return record.session
  }finally{plain.fill(0)}
 }
 async function write(session){
  await check()
  if(!session)return fs.rm(file,{force:true})
  const plain=Buffer.from(JSON.stringify({device,session}))
  let encrypted
  try{encrypted=await protectSession(plain)}finally{plain.fill(0)}
  await fs.mkdir(dir,{recursive:true})
  const tmp=file+'.'+crypto.randomUUID()
  try{
   await fs.writeFile(tmp,encrypted,{flag:'wx',mode:0o600})
   await fs.rename(tmp,file)
  }finally{await fs.rm(tmp,{force:true})}
 }
 return {read,write}
}
module.exports={vault}
