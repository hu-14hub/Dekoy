class AniError extends Error {
 constructor(message,status=0,until=0){
  super(message)
  this.status=status
  this.until=until
 }
 static reset(headers){
  const retry=headers.get('Retry-After')
  const time=retry && /^\d+$/.test(retry)?Date.now()+Number(retry)*1000:Date.parse(retry)
  const reset=Number(headers.get('X-RateLimit-Reset'))*1000
  const until=Math.max(time||0,reset||0)
  return until>Date.now()?until:Date.now()+61000
 }
 static describe(error){
  if(error.until>Date.now())return `AniList is busy. Try again in ${Math.ceil((error.until-Date.now())/1000)} seconds.`
  if(error.status===404)return 'No AniList entry found.'
  return 'AniList is currently unavailable.'
 }
}
