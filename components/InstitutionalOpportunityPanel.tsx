"use client";
import React from "react";
import { Panel } from "@/components/ui/Primitives";
import { useAlertStore } from "@/lib/store/alertStore";
import { institutionalOpportunity } from "@/lib/engine/institutionalOpportunity";

export default function InstitutionalOpportunityPanel(){
 const preWave=useAlertStore(s=>s.livePreWave), crashCatch=useAlertStore(s=>s.liveCrashCatch), waveVision=useAlertStore(s=>s.liveWaveVision), forceFlow=useAlertStore(s=>s.liveForceFlow), smartMoney=useAlertStore(s=>s.liveSmartMoney);
 const result=institutionalOpportunity({preWave,crashCatch,waveVision,forceFlow,smartMoney});
 const [history,setHistory]=React.useState<{wins:number;losses:number}>({wins:0,losses:0});
 React.useEffect(()=>{try{const saved=localStorage.getItem("institutional-engine-outcomes-v1");if(saved)setHistory(JSON.parse(saved));}catch{}},[]);
 const record=(win:boolean)=>{const next={wins:history.wins+(win?1:0),losses:history.losses+(win?0:1)};setHistory(next);try{localStorage.setItem("institutional-engine-outcomes-v1",JSON.stringify(next));}catch{}};
 const total=history.wins+history.losses,wr=total?Math.round(history.wins/total*100):null;
 const sideLabel=result.side==="buy"?"صعودي / شراء":result.side==="sell"?"هبوطي / بيع":"محايد";
 return <Panel title="Institutional Opportunity Engine" subtitle="دمج توافق المحركات · ليس احتمال نجاح إحصائي" className="institutional-panel">
  <div className="ioe-hero"><div><span className="ioe-caption">التقييم المركب</span><strong>{result.score}<small>/100</small></strong></div><div className={`ioe-side ${result.side}`}>{sideLabel}<span>Grade {result.grade}</span></div></div>
  <div className="ioe-progress"><i style={{width:`${result.score}%`}} /></div>
  <div className="ioe-stats"><div><span>توافق المحركات</span><b>{result.agreement}%</b></div><div><span>التعارض</span><b>{result.conflict}%</b></div><div><span>حالة السوق</span><b>{result.regime}</b></div></div>
  <p className="ioe-summary">{result.summary}</p>
  <div className="ioe-factors">{result.factors.map(x=><div key={x.name} className={!x.active?"muted":x.side===result.side?"aligned":"conflict"}><span className="ioe-dot"/><div><b>{x.name}</b><small>{x.note}</small></div><strong>{x.active?Math.round(x.score):"—"}</strong></div>)}</div>
  <div className="ioe-calibration"><div><b>سجل معايرة يدوي</b><small>سجّل نتائج إشارات المحرك لتحليل الأداء لاحقًا.</small></div><div className="ioe-buttons"><button onClick={()=>record(true)}>تسجيل رابحة</button><button onClick={()=>record(false)}>تسجيل خاسرة</button></div><div className="ioe-winrate"><span>نتائج مسجلة: {total}</span><span>فوز: {history.wins}</span><span>خسارة: {history.losses}</span><b>Win rate: {wr===null?"—":`${wr}%`}</b></div></div>
 </Panel>;
}
