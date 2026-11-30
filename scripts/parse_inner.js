const b64 = 'IjJmaWxlOi8vL2QlM0EvRGVzZW52b2x2aW1lbnRvL1Byb2pldG9zL211bHRpcGxleC1pYSoNEAEY+f//////////AQ==';
const buf = Buffer.from(b64, 'base64');
console.log('Buffer length:', buf.length);
for (let i = 0; i < buf.length; i++) {
  console.log(i, '0x' + buf[i].toString(16), buf[i] >= 32 && buf[i] <= 126 ? String.fromCharCode(buf[i]) : '');
}
