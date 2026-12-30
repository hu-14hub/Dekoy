const fs=require('node:fs/promises')
const path=require('node:path')
const {spawn}=require('node:child_process')
const {randomUUID}=require('node:crypto')

// DPAPI is bound to the signed-in Windows user. Only the ciphertext goes to disk.
// Use the OS executable directly and pass secret bytes over private pipes.
function transform(operation,id,bytes){
 const script=[
  "$ErrorActionPreference='Stop'",
  'Add-Type -AssemblyName System.Security',
  "$data=[Convert]::FromBase64String([Console]::ReadLine())",
  "$scope=[Security.Cryptography.DataProtectionScope]::CurrentUser",
  "$entropy=[Text.Encoding]::UTF8.GetBytes('DEKOY:subtitles:"+id+"')",
  "$result=[Security.Cryptography.ProtectedData]::"+operation+"($data,$entropy,$scope)",
  '[Console]::Write([Convert]::ToBase64String($result))'
 ].join(';')
 return new Promise((resolve,reject)=>{
  const child=spawn(path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
   ['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,timeout:10000,stdio:['pipe','pipe','ignore']})
  const fail=()=>reject(Error('Windows subtitle key protection failed'))
  let output=''
  child.on('error',fail)
  child.stdin.on('error',fail)
  child.stdout.on('data',chunk=>{output+=chunk})
  child.on('close',code=>code===0&&output?resolve(Buffer.from(output,'base64')):fail())
  child.stdin.end(bytes.toString('base64')+'\n')
 })
}
function createKeyStore(root=process.env.LOCALAPPDATA){
 function file(id){
  if(!['subdl','subsource','wyzie','opensubtitles','animetosho'].includes(id))
   throw RangeError('Unknown subtitle key')
  if(process.platform!=='win32'||!root||!path.isAbsolute(root))throw Error('Windows key storage unavailable')
  return path.join(root,'Dekoy','SubtitleKeys',id+'.dpapi')
 }
 async function set(id,value){
  const dest=file(id)
  if(typeof value!=='string'||!/^[!-~]{1,2048}$/.test(value))throw TypeError('Invalid API key')
  const bytes=Buffer.from(value)
  let protectedBytes
  try{protectedBytes=await transform('Protect',id,bytes)}finally{bytes.fill(0)}
  await fs.mkdir(path.dirname(dest),{recursive:true})
  const tmp=dest+'.'+randomUUID()
  try{
   await fs.writeFile(tmp,protectedBytes,{flag:'wx',mode:0o600})
   await fs.rename(tmp,dest)
  }finally{await fs.rm(tmp,{force:true})}
 }
 async function get(id){
  const dest=file(id)
  let data
  try{data=await fs.readFile(dest)}catch(e){if(e.code==='ENOENT')return;throw e}
  if(!data.length||data.length>16384)throw Error('Invalid protected key')
  const bytes=await transform('Unprotect',id,data)
  try{return bytes.toString()}finally{bytes.fill(0)}
 }
 async function has(id){
  try{return (await fs.stat(file(id))).isFile()}catch(e){if(e.code==='ENOENT')return false;throw e}
 }
 return {get,set,has,remove:async id=>fs.rm(file(id),{force:true})}
}
module.exports={createKeyStore,
 protectSession:bytes=>transform('Protect','account-session-v1',bytes),
 unprotectSession:bytes=>transform('Unprotect','account-session-v1',bytes)}
