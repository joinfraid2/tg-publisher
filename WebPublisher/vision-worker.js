// MobileNet V1, width multiplier 0.50, NHWC. Shards in Keras layer name order.
const labels={
  402:'акустическая гитара',414:'рюкзак',423:'кресло',444:'велосипед',487:'телефон',
  504:'кружка',505:'кофейник',508:'клавиатура',518:'мотошлем',526:'письменный стол',
  527:'компьютер',528:'телефон',532:'обеденный стол',534:'посудомоечная машина',
  544:'кастрюля',545:'вентилятор',546:'электрогитара',559:'складной стул',567:'сковорода',
  606:'утюг',619:'абажур',620:'ноутбук',650:'микрофон',651:'микроволновка',
  664:'монитор',665:'мопед',670:'скутер',671:'горный велосипед',673:'компьютерная мышь',
  681:'ноутбук',732:'фотоаппарат',742:'принтер',747:'боксёрская груша',752:'ракетка',
  759:'фотоаппарат',760:'холодильник',765:'кресло-качалка',770:'кроссовки',782:'экран',
  797:'спальный мешок',846:'настольная лампа',849:'чайник',851:'телевизор',
  859:'тостер',882:'пылесос',891:'вафельница',897:'стиральная машина'
};
const shards=encoded.map(s=>new Float32Array(Uint8Array.from(atob(s),c=>c.charCodeAt(0)).buffer));
const names=['conv1','conv_preds'];
for(let i=1;i<=13;i++)names.push('conv_dw_'+i,'conv_pw_'+i);
const tensors={};
for(const name of names.flatMap(n=>n==='conv_preds'?[n]:[n,n+'_bn']).sort())tensors[name]=shards.shift();
function layer(input,size,channels,name,stride,depthwise){
  const weights=tensors[name],bn=tensors[name+'_bn'],out=bn.length/4;
  const dim=size/stride,output=new Float32Array(dim*dim*out);
  const scale=new Float32Array(out),bias=new Float32Array(out);
  for(let k=0;k<out;k++){
    scale[k]=bn[k]/Math.sqrt(bn[3*out+k]+0.001);
    bias[k]=bn[out+k]-bn[2*out+k]*scale[k];
  }
  const kernel=depthwise||name==='conv1'?3:1;
  const pad=kernel===3&&stride===1?1:0;
  for(let y=0;y<dim;y++)for(let x=0;x<dim;x++){
    const dest=(y*dim+x)*out;
    for(let r=0;r<kernel;r++)for(let c=0;c<kernel;c++){
      const iy=y*stride+r-pad,ix=x*stride+c-pad;
      if(iy<0||ix<0||iy>=size||ix>=size)continue;
      const src=(iy*size+ix)*channels,offset=(r*kernel+c)*channels;
      if(depthwise){
        for(let k=0;k<channels;k++)output[dest+k]+=input[src+k]*weights[offset+k];
      }else for(let j=0;j<channels;j++){
        const v=input[src+j],base=(offset+j)*out;
        if(v)for(let k=0;k<out;k++)output[dest+k]+=v*weights[base+k];
      }
    }
    for(let k=0;k<out;k++)output[dest+k]=Math.max(0,Math.min(6,output[dest+k]*scale[k]+bias[k]));
  }
  return [output,dim,out];
}
self.onmessage=({data})=>{
  const pixels=new Float32Array(224*224*3);
  for(let i=0;i<pixels.length;i++)pixels[i]=data[i+Math.floor(i/3)]/127.5-1;
  let tensor=layer(pixels,224,3,'conv1',2,false);
  for(let i=1;i<=13;i++){
    tensor=layer(...tensor,'conv_dw_'+i,[2,4,6,12].includes(i)?2:1,true);
    tensor=layer(...tensor,'conv_pw_'+i,1,false);
  }
  const vector=new Float32Array(512),w=tensors.conv_preds;
  for(let i=0;i<tensor[0].length;i++)vector[i%512]+=tensor[0][i]/49;
  const scores=w.slice(512000);
  for(let j=0;j<512;j++)for(let k=0;k<1000;k++)scores[k]+=vector[j]*w[j*1000+k];
  const peak=Math.max(...scores),index=scores.indexOf(peak);
  const confidence=1/scores.reduce((sum,n)=>sum+Math.exp(n-peak),0);
  self.postMessage({label:confidence>=0.2?labels[index]:null,index,confidence});
};
