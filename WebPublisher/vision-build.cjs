// TensorFlow.js MobileNet v1 0.50 / 224. Only the build downloads weights.
// The browser requests one immutable worker from this application's origin.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const base='https://storage.googleapis.com/tfjs-models/tfjs/mobilenet_v1_0.50_224/';
const digest='286de58469ed6a98ef6bb451a0b5a75b5a83ad480945100e7c4c33f11ac753d7';
async function read(i){
  const name='group'+i+'-shard1of1';
  if(process.env.TGMA_MODEL_DIR)return fs.readFileSync(path.join(process.env.TGMA_MODEL_DIR,name));
  for(let attempt=1;;attempt++){
    try{
      const result=await fetch(base+name,{signal:AbortSignal.timeout(20000)});
      if(!result.ok)throw Error('Model HTTP '+result.status);
      return Buffer.from(await result.arrayBuffer());
    }catch(e){if(attempt>=3)throw e}
  }
}
module.exports=async function buildVision(output){
  const shards=[];
  for(let i=1;i<=55;i+=8){
    shards.push(...await Promise.all(Array.from({length:Math.min(8,56-i)},(_,j)=>read(i+j))));
  }
  if(crypto.createHash('sha256').update(Buffer.concat(shards)).digest('hex')!==digest)throw Error('MobileNet checksum mismatch');
  const model=JSON.stringify(shards.map(b=>b.toString('base64')));
  const code=fs.readFileSync(path.join(__dirname,'vision-worker.js'),'utf8');
  fs.writeFileSync(path.join(output,'vision-18.js'),'const encoded='+model+';\n'+code);
};
