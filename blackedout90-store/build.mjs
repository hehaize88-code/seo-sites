import {readFileSync,writeFileSync,readdirSync,mkdirSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
const parts=readdirSync('content').filter(x=>x.endsWith('.b64')).sort();
const encoded=parts.map(x=>readFileSync('content/'+x,'utf8').trim()).join('');
const assets=gunzipSync(Buffer.from(encoded,'base64')).toString('utf8');
mkdirSync('dist',{recursive:true});
writeFileSync('dist/worker.mjs','const ASSETS='+assets+';\n'+readFileSync('worker.js','utf8'));
console.log('Built',Object.keys(JSON.parse(assets)).length,'assets');
