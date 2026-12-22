// 只把 irealb:// 链接当数据解析，用来检查格式
const fs=require('fs');
const s=fs.readFileSync(process.argv[2],'utf8');
const link=[...s.matchAll(/href="(irealb:\/\/[^"]+)"/g)][0][1];
const d=decodeURIComponent(link.slice(9));
const songs=d.split('===').slice(0,-1);
function unscr(x){ let r='',p; while(x.length>50){ p=x.slice(0,50); x=x.slice(50); if(x.length<2) r+=p; else { const a=p.split(''); for(let i=0;i<5;i++){a[49-i]=p[i];a[i]=p[49-i];} for(let i=10;i<24;i++){a[49-i]=p[i];a[i]=p[49-i];} r+=a.join(''); } } return r+x; }
console.log('songs', songs.length);
for (const k of [0,1,3,200]) {
  const f=songs[k].split('=');
  // title=composer=?=style=key=?=chords(…)=…
  const music=f.find(x=>x.startsWith('1r34LbKcu7'));
  const raw=unscr(music.slice('1r34LbKcu7'.length));
  console.log(f[0],'|',f[1],'|',f[3],'|',f[4]); console.log('   ',raw.slice(0,200));
}
