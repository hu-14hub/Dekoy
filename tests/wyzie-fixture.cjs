// Opt-in Desktop test. Only Wyzie requests are simulated, never sent.
const path=require('node:path')
const fs=require('node:fs')
const {wyzie}=require('../streaming/wyzie.cjs')
const {createProviderClient}=require('../streaming/json-client.cjs')
const create=wyzie.create
const queue={next:0,until:0,tail:Promise.resolve()}
wyzie.create=()=>create({
 apiKey:async()=> 'fixture',
 client:options=>createProviderClient({...options,queue},{request:async raw=>{
  const u=new URL(raw)
  if(u.origin!=='https://sub.wyzie.io')throw Error('Unexpected Wyzie origin')
  const params=u.searchParams
  if(u.pathname==='/search'&&params.get('id')==='tt22248376'&&params.get('season')==='1'&&
     params.get('episode')==='1'&&params.get('language')==='ar'&&params.get('key')==='fixture'){
   return Response.json([{id:'1',language:'ar',format:'srt',fileName:'Frieren.S01E01.srt',
    url:u.origin+'/c/fixture/id/1?format=srt&tok=fixture&lang=ar'}])
  }
  if(u.pathname==='/c/fixture/id/1'&&params.get('tok')==='fixture'&&!params.has('key'))
   return new Response(fs.readFileSync(path.join(process.env.LOCALAPPDATA,'fixture.ar.srt')))
  throw Error('Unexpected Wyzie request')
 }})
})
