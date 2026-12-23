// bittorrent-tracker 11.2.3 reads the UDP announce address with readUInt32BE.
module.exports = {
  toString(address) {
    if (!Number.isInteger(address) || address < 0 || address > 0xffffffff) {
      throw new RangeError('Expected an unsigned 32-bit IPv4 address')
    }
    return [address >>> 24, (address >>> 16) & 255, (address >>> 8) & 255, address & 255].join('.')
  }
}
