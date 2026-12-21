const {EventEmitter}=require('node:events')
const {PassThrough}=require('node:stream')
const {createInterface}=require('node:readline')

// Adapt each embedded session to the same lifecycle as the standalone player.
// Only the shell owns the other ends of these inherited anonymous pipes.
module.exports=function embeddedPlayer(){
 let session
 const lines=createInterface({input:process.stdin,crlfDelay:Infinity})
 lines.on('line',line=>{
  if(!session)return
  if(line!=='DONE'&&line!=='FAILED'){
   session.stdout.write(line+'\n')
   return
  }
  const finished=session
  session=null
  finished.stdin.destroy()
  finished.stdout.end()
  finished.emit('close',line==='DONE'?0:1)
 })
 lines.on('close',()=>process.exit(0))
 return resolved=>{
  if(session)throw Error('Playback already active')
  const child=session=new EventEmitter()
  child.stdout=new PassThrough()
  child.stdin=new PassThrough()
  child.kill=()=>{if(session===child)process.stdout.write('stop\n')}
  // Binary session markers cannot collide with trailing ASCII controls.
  process.stdout.write(Buffer.from([Number(resolved)]))
  child.stdin.on('data',chunk=>process.stdout.write(chunk))
  return child
 }
}
