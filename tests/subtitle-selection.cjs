const test=require('node:test')
const assert=require('node:assert/strict')
const {releaseScore,dialogueScore,selectionScore}=require('../streaming/subtitle-selection.cjs')
const {createSubtitleEngine}=require('../streaming/subtitle-engine.cjs')
const {mergeTracks}=require('../streaming/arabic-subtitles.cjs')
const {text}=require('./subtitle-zip-fixture.cjs')
const long=Array.from({length:40},(_,i)=>{
 const stamp=n=>'00:00:'+String(n).padStart(2,'0')+',000'
 return (i+1)+'\n'+stamp(i)+' --> '+stamp(i+1)+'\nمرحبا بكم في الحلقة '+i
}).join('\n\n')
const release={name:'[Group] Example.S02E05.WEB-DL.1080p.HEVC [ABCDEF12].mkv',animeToshoId:8}
test('release evidence is comparable and contradictory checksums are penalized',()=>{
 const score=(label,extra)=>releaseScore(release,{labels:[label],...extra})
 assert(score('Example',{animeToshoId:8})>score('Example [abcdef12]'))
 assert(score('Example [abcdef12]')>score('[Group] Example.WEB-DL.1080p.HEVC'))
 assert(score('Example [00000000]')<0)
 assert(score('Example.WEB-DL')>score('Example.BluRay'))
 assert(score('Example.1080p.HEVC')>score('Example.720p.AVC'))
 assert(score('[Group] Example')>score('[OtherGroup] Example'))
 assert(releaseScore({name:'Example.S02E05.mkv'},{labels:['Example.S02E05.ar.srt']})>100)
 assert.equal(releaseScore({},{}),0)
 assert.equal(releaseScore(release,{labels:['[Group] Example','Example.WEB-DL']}),30)
})
test('mostly foreign, sparse or repeated dialogue cannot win on release ID alone',()=>{
 for(const weak of [text,long.replaceAll('مرحبا بكم في الحلقة','Example dialogue'),text.repeat(30)]){
  assert(selectionScore(180,dialogueScore(weak))<selectionScore(0,dialogueScore(long)))
 }
})
test('smart lookup preserves adapter candidate identity, retries weak tracks and respects the cap',async()=>{
 const calls=[]
 const rows=[1,2,3,4].map(id=>({id,language:'ar',format:'srt',hint:{animeToshoId:id}}))
 const engine=createSubtitleEngine([{id:'test',create:()=>({
  search:async()=>rows,
  download:async row=>{
   assert(rows.includes(row))
   calls.push(row.id)
   return row.id===2?long:text
  }
 })}])
 const result=await engine.find('test',{release:{animeToshoId:4}},{smart:true})
 assert.deepEqual(calls,[4,1,2])
 assert.equal(result.text,long)
 assert.equal(result.quality,24)
})
test('strongest attribution survives deduplication, ties preserve provider order',()=>{
 const a={provider:'subdl',score:10,text}
 const b={provider:'wyzie',score:40,text}
 const c={provider:'subsource',score:40,text:long}
 const tracks=mergeTracks([a,c,b])
 assert.equal(tracks[0].provider,'subsource')
 assert.deepEqual(tracks[1].providers,['wyzie','subdl'])
 assert.equal(tracks[1].score,40)
})
