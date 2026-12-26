const {normalize}=require('./media-identity.cjs')
const {releaseTags}=require('./subtitle-text.cjs')

function stem(label){
 return normalize(label.replace(/\.(mkv|mp4|webm|ass|ssa|srt|vtt|zip)$/i,'').replace(/[ ._-](ar|ara|arabic)$/i,''))
}

// Provider-specific ranks are not comparable. Match one release label at a
// time so alternate release names cannot pool unrelated evidence.
function releaseScore(release={},hint={}){
 if(typeof release==='string')release={group:release}
 const name=release.name||''
 const video=releaseTags(name)
 const filename=stem(name)
 const group=normalize(release.group||name.match(/^\[([^\]]+)\]/)?.[1])
 const exactId=release.animeToshoId!=null&&release.animeToshoId===hint.animeToshoId
 const labels=hint.labels?.filter(s=>typeof s==='string'&&s.trim())||[]
 let best=-Infinity
 for(const raw of labels.length?labels:['']){
  const label=raw.slice(0,512)
  const tags=releaseTags(label+' '+(hint.source||''))
  const groupMatch=group&&(group===normalize(hint.group)||label.split(/[\[\] ._|]+/).some(t=>normalize(t)===group)||
   group===normalize(label.match(/-([\w-]+)(?:\.\w{3})?$/)?.[1]))
  const crcConflict=video.crc&&tags.crc&&video.crc!==tags.crc
  let score=exactId?180:crcConflict?-85:video.crc&&video.crc===tags.crc?135:
   filename.length>=8&&filename===stem(label)?105:0
  if(groupMatch)score+=30
  if(video.source&&tags.source)score+=video.source===tags.source?20:-24
  if(tags.resolution===Number(release.resolution||video.resolution))score+=5
  if(video.codec&&video.codec===tags.codec)score+=3
  best=Math.max(best,score)
 }
 return best
}

// Score observable dialogue and timing properties, not the translation's meaning.
function dialogueScore(text){
 let count=0,arabic=0,letters=0,arabicLetters=0,duplicates=0
 const seen=new Set()
 for(const cue of text.trim().split(/\n\n+/)){
  const body=cue.slice(cue.indexOf('\n',cue.indexOf('-->'))+1).trim()
  const n=body.match(/[\u0621-\u064a]/g)?.length||0
  letters+=body.match(/\p{L}/gu)?.length||0
  arabicLetters+=n
  if(n>=2)arabic++
  count++
  const timed=cue.slice(cue.indexOf('\n')+1)
  if(seen.has(timed))duplicates++
  seen.add(timed)
 }
 const coverage=arabic/count
 const share=arabicLetters/Math.max(1,letters)
 return Math.round(12*coverage+12*share-18*duplicates/count)
  -(arabic<10?35:arabic<35?10:0)-(duplicates>count/2?35:0)-(coverage<0.4||share<0.4?45:0)
}

function selectionScore(match,quality){
 // A sparse or mostly non-Arabic track should not win on a release ID alone.
 return quality<0?Math.min(match,8)+quality:match+quality
}
module.exports={releaseScore,dialogueScore,selectionScore}
