'use strict'
// Restrict authenticated requests to the SimpleFIN Bridge. Never follow redirects with credentials.
function bridge(value) {
  let url
  try { url=new URL(value) } catch { throw Error('Invalid SimpleFIN address.') }
  if(url.origin!=='https://bridge.simplefin.org' || url.hash || url.search) throw Error('Only the official SimpleFIN Bridge is supported.')
  return url
}
async function request(url,options={}) {
  let result
  try {result=await fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(40000)})}
  catch {throw Error('Could not reach the provider. Check your connection.')}
  if(!result.ok) throw Error('Provider returned HTTP '+result.status+'. Check your connection or access permissions.')
  return result
}
async function claim(token) {
  const claim=bridge(Buffer.from(token.trim(),'base64').toString('utf8'))
  if(!claim.pathname.startsWith('/simplefin/claim/') || claim.username || claim.password) throw Error('Use a fresh SimpleFIN Bridge setup token.')
  const response=await request(claim,{method:'POST'})
  const url=bridge((await response.text()).trim())
  if(!url.username || !url.password) throw Error('No access was granted.')
  return url.href
}
async function pull(access) {
  const url=bridge(access)
  const auth=Buffer.from(decodeURIComponent(url.username)+':'+decodeURIComponent(url.password)).toString('base64')
  url.username=url.password=''
  url.pathname=url.pathname.replace(/\/$/,'')+'/accounts'
  url.searchParams.set('start-date',Math.floor(Date.now()/1000)-30*86400)
  const result=await (await request(url,{headers:{Authorization:'Basic '+auth}})).json()
  if(!Array.isArray(result.accounts)) throw Error('No accounts returned.')
  return result
}
async function rates(){
  const data=await (await request('https://api.frankfurter.dev/v1/latest?base=USD')).json()
  if(data.base!=='USD'|| !data.rates) throw Error('Rates unavailable.')
  return Object.fromEntries(Object.entries(data.rates).filter(([k,n])=>/^[A-Z]{3}$/.test(k)&&n>0).map(([key,n])=>[key,1/n]))
}
module.exports={claim,pull,rates}
