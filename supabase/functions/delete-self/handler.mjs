// The platform also requires a valid JWT. Never authorize from a decoded token alone.
export function deletionHandler({url,publicKey,adminKey,request=fetch,now=Date.now}){
 const reply=status=>new Response(null,{status,headers:{'Cache-Control':'no-store'}})
 return async req=>{
  if(req.method!=='POST')return reply(405)
  const authorization=req.headers.get('authorization')||''
  if(!/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(authorization))return reply(401)
  if(req.headers.get('x-dekoy-confirm')!=='DELETE'||req.body!==null&&await hasBody(req))return reply(400)
  if(!publicKey||!adminKey||!url?.startsWith('https://'))return reply(503)
  try{
   const endpoint=url+'/auth/v1'
   const check=await request(endpoint+'/user',{headers:{apikey:publicKey,authorization},redirect:'error',signal:AbortSignal.timeout(8000)})
   if(!check.ok)return reply(check.status>=500?503:401)
   const user=await check.json()
   // Auth validated this exact bearer. Check immutable claims, never user metadata.
   const encoded=authorization.split('.')[1].replaceAll('-','+').replaceAll('_','/')
   const claims=JSON.parse(atob(encoded))
   if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(user.id)||
      claims.sub!==user.id||claims.role!=='authenticated'||!claims.session_id||user.is_anonymous||!user.email_confirmed_at)return reply(403)
   const seconds=now()/1000
   if(!Array.isArray(claims.amr)||!claims.amr.some(a=>['password','oauth'].includes(a.method)&&
     Number.isSafeInteger(a.timestamp)&&a.timestamp<=seconds+10&&a.timestamp>=seconds-300))return reply(403)
   const headers={apikey:adminKey,'Content-Type':'application/json'}
   if(!adminKey.startsWith('sb_secret_'))headers.Authorization='Bearer '+adminKey
   const deleted=await request(endpoint+'/admin/users/'+user.id,{method:'DELETE',headers,
    body:JSON.stringify({should_soft_delete:false}),redirect:'error',signal:AbortSignal.timeout(10000)})
   return reply(deleted.ok?204:503)
  }catch{return reply(503)}
 }
}
async function hasBody(req){
 try{
  const reader=req.body.getReader()
  const {done}=await reader.read()
  if(!done)await reader.cancel()
  return !done
 }catch{return true}
}
