const {crc32,deflateRawSync}=require('node:zlib')
const text='1\n00:00:01,000 --> 00:00:02,000\nمرحبا بكم في الحلقة\n\n2\n00:00:03,000 --> 00:00:04,000\nهذا اختبار الترجمة العربية\n'
// Small deflated ZIP with selectable names and checksum.
function zip(names,content=text,bad=false){
 const local=[],central=[],raw=Buffer.from(content),payload=deflateRawSync(raw)
 let offset=0
 for(const name of names){
  const n=Buffer.from(name),h=Buffer.alloc(30),c=Buffer.alloc(46)
  h.writeUInt32LE(0x04034b50)
  h.writeUInt16LE(20,4)
  h.writeUInt16LE(8,8)
  h.writeUInt32LE(bad?0:crc32(raw),14)
  h.writeUInt32LE(payload.length,18)
  h.writeUInt32LE(raw.length,22)
  h.writeUInt16LE(n.length,26)
  c.writeUInt32LE(0x02014b50)
  h.copy(c,6,4)
  c.writeUInt32LE(offset,42)
  local.push(h,n,payload)
  central.push(c,n)
  offset+=30+n.length+payload.length
 }
 const end=Buffer.alloc(22)
 end.writeUInt32LE(0x06054b50)
 end.writeUInt16LE(names.length,8)
 end.writeUInt16LE(names.length,10)
 end.writeUInt32LE(Buffer.concat(central).length,12)
 end.writeUInt32LE(offset,16)
 return Buffer.concat([...local,...central,end])
}
module.exports={zip,text}
