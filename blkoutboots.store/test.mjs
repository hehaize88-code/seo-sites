import assert from 'node:assert/strict'
import app from './worker.mjs'
import { DatabaseSync } from 'node:sqlite'
const db=new DatabaseSync(':memory:')
const DB={prepare(sql){const stmt=db.prepare(sql);let a=[];return {bind(...v){a=v;return this},first(){return stmt.get(...a)},run(){return {meta:stmt.run(...a)}},all(){return {results:stmt.all(...a)}}}}}
const origin='https://blkoutboots.store',call=(url,opts)=>app.fetch(new Request(new URL(url,origin),opts),{DB})
const links=async url=>[...(await (await call(url)).text()).matchAll(/<loc>(.*?)<\/loc>/g)].map(m=>m[1])
const maps=await links('/sitemap.xml'),urls=new Set()
assert.equal(maps.length,24)
for(const map of maps){
 const routes=await links(map)
 assert.equal(routes.length,12)
 for(const url of routes){
 const r=await call(url);assert.equal(r.status,200)
 const html=await r.text();assert(html.includes('rel="canonical" href="'+url+'"'))
 assert.equal(html.match(/hreflang=/g).length,25)
 assert(!html.includes('class="exampleCount"'))
 new Function(html.split('<script>const cfg=')[1].split('</script>')[0].replace(/^/,'const cfg='))
 urls.add(url)
 }}
assert.equal(urls.size,288)
const topic='/talk/nike-phantom-gx-2-wide-feet'
const post=(data,cookie='')=>({method:'POST',headers:{origin,'content-type':'application/json',cookie,'oai-authenticated-user-id':'ignored'},body:JSON.stringify(data)})
const credentials={nick:'Testing',password:crypto.randomUUID()}
assert.equal((await call(topic,post({body:'test'}))).status,401)
const reg=await call('/talk/register',post(credentials));assert.equal(reg.status,200)
const res=await call('/talk/login',post(credentials));assert.equal(res.status,200)
const cookie=res.headers.get('set-cookie').split(';')[0]
assert.equal((await (await call(topic,post({body:'hello'},cookie))).json())[0].nick,'Testing')
await call('/talk/logout',post({},cookie))
assert.equal((await call(topic,post({body:'hello'},cookie))).status,401)
assert.equal((await call('http://www.blkoutboots.store/it/')).status,308)
console.log('OK',maps.length,urls.size,'auth/comments/redirects')
