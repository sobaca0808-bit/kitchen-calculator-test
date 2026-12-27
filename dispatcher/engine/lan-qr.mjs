// Fixed QR Model 2, version 3-L, byte mode, mask 0.
// Only the short ASCII LAN URL is encoded. No network lookup and no credentials.
export function lanQR(value){
  if(!/^https:\/\/\d{1,3}(\.\d{1,3}){3}:\d{1,5}\/business\/$/.test(value))throw Error('Недопустимый адрес QR.');
  const data=Buffer.from(value,'ascii'),bits=[];
  const append=(n,width)=>{for(let i=width-1;i>=0;i--)bits.push((n>>>i)&1)};
  append(4,4);append(data.length,8);for(const n of data)append(n,8);
  append(0,Math.min(4,440-bits.length));while(bits.length%8)bits.push(0);
  for(let i=0;bits.length<440;i++)append(i%2?0x11:0xec,8);
  const bytes=[];for(let i=0;i<440;i+=8)bytes.push(bits.slice(i,i+8).reduce((a,b)=>(a<<1)|b,0));
  const mul=(a,b)=>{let r=0;while(b){if(b&1)r^=a;b>>>=1;a=(a<<1)^((a&128)?0x11d:0)}return r};
  let polynomial=[1],root=1;
  for(let i=0;i<15;i++){const p=Array(polynomial.length+1).fill(0);for(let j=0;j<polynomial.length;j++){p[j]^=polynomial[j];p[j+1]^=mul(polynomial[j],root)}polynomial=p;root=mul(root,2)}
  const rem=bytes.concat(Array(15).fill(0));
  for(let i=0;i<55;i++){const f=rem[i];for(let j=0;j<polynomial.length;j++)rem[i+j]^=mul(polynomial[j],f)}
  const all=bytes.concat(rem.slice(55)),n=29,m=Array.from({length:n},()=>Array(n).fill(null));
  const set=(x,y,b)=>{if(x>=0&&y>=0&&x<n&&y<n)m[y][x]=Number(b)};
  for(let i=0;i<n;i++){set(6,i,i%2===0);set(i,6,i%2===0)}
  for(const [x,y] of [[3,3],[n-4,3],[3,n-4]])for(let dy=-4;dy<=4;dy++)for(let dx=-4;dx<=4;dx++){const d=Math.max(Math.abs(dx),Math.abs(dy));set(x+dx,y+dy,d!==2&&d!==4)}
  for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++)set(22+dx,22+dy,Math.max(Math.abs(dx),Math.abs(dy))!==1);
  // Format information, error correction L and mask 0.
  const format=0x77c4,b=i=>((format>>>i)&1)!==0;
  for(let i=0;i<=5;i++)set(8,i,b(i));set(8,7,b(6));set(8,8,b(7));set(7,8,b(8));
  for(let i=9;i<15;i++)set(14-i,8,b(i));
  for(let i=0;i<8;i++)set(n-1-i,8,b(i));
  for(let i=8;i<15;i++)set(8,n-15+i,b(i));set(8,n-8,true);
  let index=0,up=true;
  for(let right=n-1;right>=1;right-=2){if(right===6)right=5;for(let j=0;j<n;j++){const y=up?n-1-j:j;for(let k=0;k<2;k++){const x=right-k;if(m[y][x]!==null)continue;const bit=index<all.length*8?(all[index>>>3]>>>(7-index%8))&1:0;set(x,y,bit^((x+y)%2===0?1:0));index++}}up=!up}
  if(index!==567)throw Error('Неверный размер QR.');
  return m.map(r=>r.join(''));
}
