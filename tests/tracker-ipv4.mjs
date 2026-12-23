import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {existsSync} from 'node:fs'
import parse from '../streaming/node_modules/bittorrent-tracker/lib/server/parse-udp.js'
import common from '../streaming/node_modules/bittorrent-tracker/lib/common.js'

test('tracker resolves only the local uint32 formatter',()=>{
 const load=createRequire(new URL('../streaming/node_modules/bittorrent-tracker/lib/server/parse-udp.js',import.meta.url))
 assert.equal(load('ip/package.json').name,'@dekoy/tracker-ipv4')
 assert.equal(existsSync(new URL('../streaming/node_modules/ip/lib/ip.js',import.meta.url)),false)
 const formatter=load('ip')
 for(const bad of [-1,2**32,0.25,'1',null])assert.throws(()=>formatter.toString(bad),RangeError)
})

test('UDP announce parses explicit network byte order and falls back to the sender',()=>{
 const packet=Buffer.alloc(98)
 packet.set(common.CONNECTION_ID)
 packet.writeUInt32BE(common.ACTIONS.ANNOUNCE,8)
 packet.writeUInt32BE(common.EVENTS.started,80)
 packet.writeUInt16BE(6881,96)
 for(const [value,expected] of [[0,'127.0.0.1'],[0x01020304,'1.2.3.4'],[0xc0000201,'192.0.2.1'],[0xffffffff,'255.255.255.255']]){
  packet.writeUInt32BE(value,84)
  assert.equal(parse(packet,{address:'127.0.0.1'}).addr,expected+':6881')
 }
})
