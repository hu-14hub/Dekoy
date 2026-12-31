const http=require('node:http')
const fs=require('node:fs')
const path=require('node:path')
const {spawn}=require('node:child_process')
const host='127.0.0.1'
const desktop=process.argv.includes('--desktop')
const port=desktop?4180:4178
const origin=`http://${host}:${port}`
const types={ttf:'font/ttf',html:'text/html',js:'text/javascript',css:'text/css',jpg:'image/jpeg',png:'image/png',svg:'image/svg+xml',webp:'image/webp'}
function createDekoyServer(player=require('./player-process.cjs').createPlayer(),options){
 const profiles=desktop?require('./profile-store.cjs').endpoint(process.env.LOCALAPPDATA,options):null
 const server=http.createServer((req,res)=>{
  if(req.headers.host!==host+':'+req.socket.localPort)return res.writeHead(403).end()
  if(profiles&&req.method==='GET'&&req.url.startsWith('/google/start/')){
   const destination=profiles.start(req.url)
   const headers={'Cache-Control':'no-store','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'"}
   if(!destination)return res.writeHead(410,headers).end('Sign-in link expired. Start again in DEKOY.')
   return res.writeHead(302,{...headers,Location:destination}).end()
  }
  if(profiles&&req.method==='GET'&&req.url.split('?')[0]==='/account-confirmed'){
   if(req.url.length>2048)return res.writeHead(414).end()
   const query=new URLSearchParams(req.url.split('?')[1]||'')
   const accepted=profiles.callback(query)
   const notice=accepted?'Continue in the Account panel. You can close this tab.':
    query.has('error')?'This link could not be completed. Return to the app and try again.':
    'Return to Settings → Account. After confirming your email, sign in. For Google or password reset, retry in the app if the request expired.'
   res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
    'Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'"})
   return res.end('<!doctype html><title>DEKOY</title><h1>Return to DEKOY</h1><p>'+notice+'</p>')
  }
  if(profiles&&req.url==='/profile')return profiles.handle(req,res)
  if(req.url==='/player')return player.handle(req,res)
  const name=req.url.split('?')[0].slice(1)||'index.html'
  const fail=()=>res.writeHead(404).end()
  if(!/^(?:index\.html|(?:Manrope|Nunito)\.ttf|(?:anilist\/)?[\w-]+\.(?:js|css)|(?:art|logos)\/[\w.-]+\.(?:jpg|png|svg|webp))$/.test(name))return fail()
  fs.readFile(path.join(__dirname,name),(error,data)=>{
   if(error)return fail()
   res.writeHead(200,{'X-Dekoy':'local','Content-Security-Policy':"frame-ancestors 'none'",'Content-Type':types[path.extname(name).slice(1)],'Cache-Control':'no-cache'})
   res.end(data)
  })
 })
 server.on('close',player.shutdown??player.stop)
 if(profiles)server.on('close',profiles.close)
 return server
}
module.exports={createDekoyServer}
function run(){
 const embedded=desktop&&process.argv.includes('--embedded')
 const server=createDekoyServer(embedded
  ?require('./player-process.cjs').createPlayer(require('./desktop-player.cjs')())
  :undefined)
 for(const signal of ['SIGINT','SIGTERM','SIGBREAK'])process.on(signal,()=>{
  server.close()
  server.closeAllConnections()
 })
 function openApp(){
  if(desktop)return process.stdout.write('READY\n')
  console.log('Dekoy is running at '+origin)
  if(process.argv.includes('--open')&&process.platform==='win32')spawn('explorer.exe',[origin])
 }
 server.on('error',error=>{
  if(desktop||error.code!=='EADDRINUSE'){
   console.error(error.message)
   process.exitCode=1
   return
  }
  const busy=()=>{
   console.error('Port 4178 is busy. Close the previous server before restarting.')
   process.exitCode=1
  }
  const check=http.get(origin+'/',res=>{
   res.resume()
   if(res.statusCode===200&&res.headers['x-dekoy']==='local')openApp()
   else busy()
  })
  check.on('error',busy)
  check.setTimeout(2000,()=>check.destroy())
 })
 server.listen(port,host,openApp)
}
if(require.main===module)run()
