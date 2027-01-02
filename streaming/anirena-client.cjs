const sax=require('sax')
const {createProviderClient,ProviderError}=require('./json-client.cjs')
const origin='https://www.anirena.com'
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i

// Ignore HTML descriptions and all external links. Reconstruct download
// paths from matching item and enclosure IDs on the official origin.
function parseFeed(xml){
 if(/<!DOCTYPE|<!ENTITY/i.test(xml))throw Error('Unsupported XML')
 const parser=sax.parser(true,{strictEntities:true}),items=new Map()
 let item,field,depth=0,channel=false,scanned=0
 parser.onopentag=({name,attributes})=>{
  if(++depth>24||depth===1&&name!=='rss')throw Error('Invalid RSS')
  if(depth===2&&name==='channel')channel=true
  if(depth===3&&name==='item'){
   if(++scanned>500)throw Error('Oversized feed')
   item={title:'',link:''}
  }
  if(item&&depth===4){
   if(name==='title'||name==='link')field=name
   if(name==='enclosure'&&attributes.type==='application/x-bittorrent')item.url=attributes.url
  }
 }
 parser.ontext=parser.oncdata=text=>{
  if(field&&item[field].length<1024)item[field]+=text.slice(0,1024)
 }
 parser.onclosetag=name=>{
  if(depth===4)field=null
  if(item&&depth===3&&name==='item'){
   const id=item.link.trim().split('/').pop()
   const title=item.title.trim().match(/^\[Anime(?:\s*>\s*([^\]]+))?\]\s*(.+)$/i)
   if(title&&!/music.video/i.test(title[1])&&uuid.test(id)&&item.link.trim()===origin+'/torrent/'+id&&
      item.url===origin+'/torrents/'+id+'.torrent'&&title[2].length<=512)
    items.set(id,{id,name:title[2]})
   item=null
  }
  depth--
 }
 parser.write(xml).close()
 if(!channel)throw Error('Missing channel')
 return {items:[...items.values()],scanned}
}

async function parseMetadata(bytes){
 const {default:parse}=await import('parse-torrent')
 const t=await parse(bytes)
 if(t.private||!t.files.length||t.files.length>5000||!Number.isSafeInteger(t.length)||t.length<=0||
    !Number.isSafeInteger(t.pieceLength)||t.pieceLength<=0||t.pieceLength>32*1024*1024||
    t.info.pieces.length!==20*Math.ceil(t.length/t.pieceLength)||
    !bytes.includes(Buffer.concat([Buffer.from('4:info'),t.infoBuffer])))throw Error('Unsupported torrent')
 const files=t.files.map(({path,name,length})=>{
  if(!Number.isSafeInteger(length)||length<0||path.length>2048||/[\x00-\x1f]/.test(path))throw Error('Invalid file')
  return {path,name,length}
 })
 return {infoHash:t.infoHash,files}
}

function createAniRenaClient(options={}){
 const {now=Date.now,request=fetch}=options
 let until=0
 const downloads=[]
 const deps={...options,request:async(url,init)=>{
  const time=now()
  if(time<until)throw new ProviderError('AniRena paused',429,until)
  if(url.startsWith(origin+'/torrents/')){
   while(downloads.length&&downloads[0]<=time-60000)downloads.shift()
   if(downloads.length>=20)throw new ProviderError('AniRena metadata budget',429,downloads[0]+60000)
   downloads.push(time)
  }
  const response=await request(url,init)
  if([403,429,503].includes(response.status)){
   const retry=response.headers.get('retry-after')
   const delay=retry&&/^\d+$/.test(retry)?Number(retry)*1000:Date.parse(retry)-time
   until=Math.max(until,time+(delay>0?delay:60000))
  }
  return response
 }}
 const common={name:'AniRena',timeoutMs:3000,attempts:2,spacing:600}
 const rss=createProviderClient({...common,base:origin+'/rss?cat=anime&q=',defaultTTL:300,
  parse:parseFeed,accept:'application/rss+xml, application/xml',format:'RSS'},deps)
 const metadata=createProviderClient({...common,base:origin+'/torrents/',attempts:1,defaultTTL:21600,maxTTL:21600,
  decode:parseMetadata,accept:'application/x-bittorrent',format:'torrent metadata'},deps)
 return {
  search:(q,signal)=>rss.get(encodeURIComponent(q),data=>data,signal),
  metadata(id,signal){
   if(!uuid.test(id))throw RangeError('Invalid AniRena ID')
   return metadata.get(id+'.torrent',data=>data,signal)
  }
 }
}
module.exports={createAniRenaClient,parseFeed,parseMetadata}
