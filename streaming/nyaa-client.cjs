const https=require('node:https')
const {Readable}=require('node:stream')
const sax=require('sax')
const {createNyaaResolver}=require('./nyaa-doh.cjs')
const {createProviderClient}=require('./json-client.cjs')

const fields=new Set(['title','guid','nyaa:infoHash','nyaa:categoryId','nyaa:size',
 'nyaa:seeders','nyaa:leechers','nyaa:downloads','nyaa:trusted','nyaa:remake'])
function count(value){
 return /^\d+$/.test(value)&&Number.isSafeInteger(+value)?+value:null
}
function release(row){
 const id=count(row.guid?.match(/^https:\/\/nyaa\.si\/view\/(\d+)$/)?.[1])
 const name=row.title,hash=row['nyaa:infoHash']
 if(!id||!name||name.length>1024||row['nyaa:categoryId']!=='1_2'||
    !/^[a-f0-9]{40}$/i.test(hash)||/^0+$/.test(hash))return
 const size=row['nyaa:size']?.match(/^(\d+(?:\.\d+)?) (B|KiB|MiB|GiB|TiB)$/)
 const bytes=size?Math.round(+size[1]*1024**['B','KiB','MiB','GiB','TiB'].indexOf(size[2])):null
 return {id,name,infoHash:hash.toLowerCase(),group:name.match(/^\[([^\]]{1,80})\]/)?.[1]||null,
  bytes:Number.isSafeInteger(bytes)?bytes:null,fileCount:null,audio:[],subtitles:[],
  seeders:count(row['nyaa:seeders']),leechers:count(row['nyaa:leechers']),downloads:count(row['nyaa:downloads']),
  trusted:row['nyaa:trusted']==='Yes',remake:row['nyaa:remake']==='Yes'}
}

function parseRSS(xml){
 const parser=sax.parser(true,{strictEntities:true})
 const stack=[],items=[]
 let channel=false,scanned=0,row,field,text
 function invalid(){throw Error('Invalid RSS')}
 parser.onerror=parser.ondoctype=parser.onsgmldeclaration=invalid
 parser.onopentag=({name,attributes})=>{
  stack.push(name)
  if(stack.length>12)invalid()
  if(stack.length===1&&(name!=='rss'||attributes['xmlns:nyaa']!=='https://nyaa.si/xmlns/nyaa'))invalid()
  if(stack.length===2){
   if(channel||name!=='channel')invalid()
   channel=true
  }
  if(stack.length===3&&name==='item'){
   if(++scanned>200)invalid()
   row=Object.create(null)
  }
  if(field)invalid()
  if(row&&stack.length===4&&fields.has(name)){
   if(Object.hasOwn(row,name))invalid()
   field=name
   text=''
  }
 }
 parser.ontext=parser.oncdata=value=>{
  if(field){
   text+=value
   if(text.length>4096)invalid()
  }
 }
 parser.onclosetag=()=>{
  if(field){row[field]=text.trim();field=null}
  if(stack.length===3&&row){
   const item=release(row)
   if(item)items.push(item)
   row=null
  }
  stack.pop()
 }
 parser.write(xml).close()
 if(!channel||stack.length)invalid()
 return {scanned,items}
}

// No redirects, OS DNS fallback, torrent downloads or links from feed descriptions.
function transport(resolver){
 return (url,{signal,headers})=>new Promise((resolve,reject)=>{
  const req=https.get(url,{agent:false,lookup:resolver.lookup,signal,headers,rejectUnauthorized:true},res=>{
   resolve({ok:res.statusCode===200,status:res.statusCode,headers:new Headers(res.headers),
    body:Readable.toWeb(res)})
  })
  req.on('error',reject)
 })
}
function createNyaaClient({resolver=createNyaaResolver(),request=transport(resolver),now,sleep}={}){
 const {get}=createProviderClient({base:'https://nyaa.si/',name:'Nyaa',format:'RSS',
  accept:'application/rss+xml, application/xml',parse:parseRSS,spacing:2000,backoff:2000,
  timeoutMs:10000,attempts:2},{request,now,sleep})
 function search(query,{signal}={}){
  if(typeof query!=='string'||!query.trim()||query.length>256)throw RangeError('Invalid Nyaa search')
  const params=new URLSearchParams({page:'rss',c:'1_2',q:query.trim().replace(/\s+/g,' ')})
  return get('?'+params,data=>data,signal)
 }
 return {search}
}
module.exports={createNyaaClient,parseRSS}
