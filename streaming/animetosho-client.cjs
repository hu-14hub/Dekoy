const {createJsonClient,ProviderError}=require('./json-client.cjs')

const id=n=>Number.isSafeInteger(n)&&n>0
function check(value){
 if(!value)throw new ProviderError('Unexpected AnimeTosho metadata.')
}
function validateRow(row){
 check(id(row?.id)&&typeof row.title==='string'&&row.title.trim())
 for(const key of ['anidb_aid','anidb_eid']){
  check(row[key]==null||Number.isSafeInteger(row[key])&&row[key]>=0)
 }
 for(const key of ['info_hash','info_hash_v2']){
  check(row[key]==null||typeof row[key]==='string')
 }
}

// Server-side metadata only. Never request URLs supplied by feed entries.
function createClient(options){
 const json=options?.client?config=>options.client({...config,accept:'application/json',format:'JSON',parse:JSON.parse}):createJsonClient
 const {get}=json({
  base:'https://feed.animetosho.net/json',name:'AnimeTosho',
  spacing:1000,timeoutMs:12000,attempts:3,backoff:1000
 },options)

 async function list(field,value,{limit,signal}={}){
  if(!id(value))throw RangeError('Invalid AniDB ID')
  const params=new URLSearchParams({[field]:value})
  if(limit!==undefined){
   if(!id(limit)||limit>100)throw RangeError('Invalid feed limit')
   params.set('limit',limit)
  }
  return get('?'+params,rows=>{
   check(Array.isArray(rows))
   for(const row of rows){
    validateRow(row)
    check(row[field==='eid'?'anidb_eid':'anidb_aid']===value)
   }
   return rows
  },signal)
 }

 async function torrent(value,{signal}={}){
  if(!id(value))throw RangeError('Invalid AnimeTosho ID')
  return get('?show=torrent&id='+value,row=>{
   validateRow(row)
   check(row.id===value&&Array.isArray(row.files))
   for(const file of row.files){
    check(file?.torrent_id===value&&typeof file.filename==='string'&&
     Number.isSafeInteger(file.size)&&file.size>=0)
   }
   return row
  },signal)
 }
 return {
  episode:(eid,options)=>list('eid',eid,options),
  anime:(aid,options)=>list('aid',aid,options),
  torrent
 }
}
module.exports={createClient,ProviderError}
