const fs=require('fs'), readline=require('readline');
const WS=require('../src/core.js');
const db=JSON.parse(fs.readFileSync(__dirname+'/../data/fru.json','utf8'));
const pulls=[];
const parser=new WS.Parser({onPull:p=>pulls.push(p)});
const rl=readline.createInterface({input:fs.createReadStream(process.argv[2])});
rl.on('line',l=>parser.feed(l));
rl.on('close',()=>{
  const stats=WS.buildStats(pulls);
  for(const p of pulls){
    const a=WS.analyze(p,db,stats);
    console.log(`#${p.index} ${p.startLocal} ${WS.fmt(p.end)} [${a.categoryLabel}] ${a.headline} | last: ${a.lastBoss}/${a.lastMech}`);
    for(const d of a.deaths.slice(0,3)) console.log(`    ${WS.fmt(d.t)} ${d.synthetic?'(wipe)':''}${d.name} ${d.job} [${d.cls}] ${d.reason} | mech:${d.mech} hp:${d.hpBefore}/${d.mhp} sh:${d.shieldPct}% mits:${d.mits.join(',')} emits:${d.enemyMits.join(',')}`);
    const fails=a.issues.filter(i=>i.sev!=='death').slice(0,4);
    for(const i of fails) console.log(`    ! ${WS.fmt(i.t)} ${i.sev} ${i.text} (${i.mech})`);
  }
});
