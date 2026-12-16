// PNG fixtures and pixel assertions are independent of Studio's image implementation.
const {PNG} = require('pngjs');

function pngFromBgra(buffer, width, height) {
  const png = new PNG({width,height});
  for(let i=0;i<buffer.length;i+=4) {
    png.data[i]=buffer[i+2];
    png.data[i+1]=buffer[i+1];
    png.data[i+2]=buffer[i];
    png.data[i+3]=buffer[i+3];
  }
  return PNG.sync.write(png);
}

function cropPng(png,{x,y,width,height}) {
  const result=new PNG({width,height});
  PNG.bitblt(png,result,x,y,width,height,0,0);
  return result;
}

module.exports={PNG, pngFromBgra, cropPng};
