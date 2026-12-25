import '../src/packs/all'
import { generateHistory } from '../src/settlement/generate'
import { DEFAULT_SETTLEMENT } from '../src/settlement/types'
import { scaleOf } from '../src/settlement/scale'
for (const culture of ['western','eastern','wa','islamic']) {
  const st:any = generateHistory({...DEFAULT_SETTLEMENT, seed:'thornwick', population:8000, culture, size: scaleOf(8000).size } as any).st
  const c:any={}, h:any={}
  for (const b of st.buildings) { const k=[b.kind,b.role??'',b.part??''].join('|'); (c[k]??=[]).push(b) }
  console.log('==',culture, st.landmarks.map((l:any)=>l.kind+(l.bldg??'')).join(' '))
  for (const k in c) console.log(k,c[k].length)
  const q=c['house||']; const fl:any={}; let tr=0; const td:any={}
  for(const b of q){fl[b.floors]=(fl[b.floors]??0)+1; if(b.households?.length)tr++; const t=b.households?.[0]?.trade; td[t]=(td[t]??0)+1}
  console.log(fl,tr,q.length,JSON.stringify(td), 'quad',q.filter((b:any)=>b.poly.length===4).length)
  console.log(Object.keys(st), JSON.stringify(st.landmarks[1]).slice(0,300))
}
