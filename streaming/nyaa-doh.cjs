const https=require('node:https')
const {isIP,BlockList}=require('node:net')

const host='nyaa.si'
const providers=[
 {name:'cloudflare-dns.com',ip:'1.1.1.1',path:'/dns-query'},
 {name:'dns.google',ip:'8.8.8.8',path:'/resolve'}
]

// Only accept public unicast destinations from DNS.
const excluded=new BlockList()
for(const range of ['0.0.0.0/8','10.0.0.0/8','100.64.0.0/10','127.0.0.0/8','169.254.0.0/16',
 '172.16.0.0/12','192.0.0.0/24','192.0.2.0/24','192.88.99.0/24','192.168.0.0/16',
 '198.18.0.0/15','198.51.100.0/24','203.0.113.0/24','224.0.0.0/3',
 '2001::/23','2001:db8::/32','2002::/16','3fff::/20']){
 const [ip,bits]=range.split('/')
 excluded.addSubnet(ip,Number(bits),'ipv'+isIP(ip))
}
function valid(ip,family){
 return typeof ip==='string'&&isIP(ip)===family&&!ip.includes('%')&&
  (family===4||/^[23][\da-f]{3}:/i.test(ip))&&!excluded.check(ip,'ipv'+family)
}

// Bootstrap by IP, but use the resolver hostname for HTTP, SNI and certificate checks.
function query(provider,type,signal,get){
 return new Promise((resolve,reject)=>{
  const req=get({
   hostname:provider.ip,servername:provider.name,rejectUnauthorized:true,agent:false,signal,
   path:provider.path+'?name='+host+'&type='+type,
   headers:{Host:provider.name,Accept:'application/dns-json'}
  },async res=>{
   try{
    if(res.statusCode!==200)throw Error('DNS HTTP '+res.statusCode)
    let size=0
    const chunks=[]
    for await(const chunk of res){
     size+=chunk.length
     if(size>65536)throw Error('Oversized DNS response')
     chunks.push(chunk)
    }
    resolve(JSON.parse(Buffer.concat(chunks).toString()))
   }catch(err){res.destroy();reject(err)}
  })
  req.on('error',reject)
 })
}

function parse(data,type,family){
 const matches=row=>row?.name===host||row?.name===host+'.'
 const question=data?.Question
 if(data?.Status!==0||data.TC!==false||question?.length!==1||
    !matches(question[0])||question[0].type!==type)throw Error('Invalid DNS response')
 const rows=data.Answer??[]
 if(!Array.isArray(rows))throw Error('Invalid DNS records')
 if(!rows.length){
  // Avoid querying an absent family on every dual-stack lookup.
  const soa=data.Authority?.find(row=>matches(row)&&row.type===6)
  const minimum=Number(soa?.data?.trim().split(/\s+/).pop())
  if(Number.isInteger(soa?.TTL)&&soa.TTL>=0&&Number.isInteger(minimum)&&minimum>=0)
   return {addresses:[],ttl:Math.min(60,soa.TTL,minimum)}
 }
 if(!rows.length||rows.some(row=>!matches(row)||row.type!==type||!valid(row.data,family)||
    !Number.isInteger(row.TTL)||row.TTL<0))throw Error('Unexpected DNS records')
 return {addresses:[...new Set(rows.map(row=>row.data))],ttl:Math.min(3600,...rows.map(row=>row.TTL))}
}

function createNyaaResolver({timeoutMs=2500,get=https.get,now=Date.now}={}){
 if(!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>30000)throw RangeError('Invalid DNS timeout')
 const cache=new Map(),pending=new Map()
 async function resolveFamily(family){
  const cached=cache.get(family)
  if(cached&&cached.expires>now())return cached.addresses
  if(pending.has(family))return pending.get(family)
  const task=attempt(family).finally(()=>pending.delete(family))
  pending.set(family,task)
  return task
 }
 async function attempt(family){
  const type=family===4?1:28,errors=[]
  for(const provider of providers){
   const signal=AbortSignal.timeout(timeoutMs)
   try{
    const data=await query(provider,type,signal,get)
    signal.throwIfAborted()
    const {addresses,ttl}=parse(data,type,family)
    if(ttl)cache.set(family,{addresses,expires:now()+ttl*1000})
    return addresses
   }catch(err){errors.push(signal.aborted?signal.reason:err)}
  }
  throw Object.assign(new AggregateError(errors,'Nyaa DNS over HTTPS failed'),
   {code:errors.every(e=>e.name==='TimeoutError')?'ETIMEDOUT':'EAI_AGAIN'})
 }

 async function resolve(name=host,family=0){
  if(name!==host||![0,4,6].includes(family))throw Error('Expected nyaa.si and family 0, 4 or 6')
  const families=family?[family]:[4,6]
  const results=await Promise.allSettled(families.map(resolveFamily))
  const records=results.flatMap((r,i)=>r.status==='fulfilled'?
   r.value.map(address=>({address,family:families[i]})):[])
  if(records.length)return records
  const failure=results.find(r=>r.status==='rejected')
  if(failure)throw failure.reason
  throw Object.assign(Error('No Nyaa address for this family'),{code:'ENODATA'})
 }

 // Pass as the lookup option only on Nyaa HTTPS requests. Keep the URL hostname intact.
 function lookup(name,options,callback){
  if(typeof options==='function'){callback=options;options={}}
  const family=typeof options==='number'?options:options.family??0
  resolve(name,family).then(records=>{
   if(options.all)callback(null,records)
   else callback(null,records[0].address,records[0].family)
  },callback)
 }
 return {resolve,lookup}
}
module.exports={createNyaaResolver}
