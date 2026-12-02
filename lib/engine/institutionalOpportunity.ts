import type { PreWaveState } from "./preWave";
import type { CrashCatchState } from "./crashCatch";
import type { WaveVisionState } from "./waveVision";
import type { ForceFlowState } from "./forceFlow";
import type { SmartMoneyState } from "./smartMoney";

export type InstitutionalSide = "buy" | "sell" | "neutral";
export type InstitutionalGrade = "A+" | "A" | "B" | "C" | "D";
export interface InstitutionalInput { preWave: PreWaveState; crashCatch: CrashCatchState; waveVision: WaveVisionState; forceFlow: ForceFlowState; smartMoney: SmartMoneyState; }
export interface InstitutionalFactor { name: string; side: InstitutionalSide; score: number; weight: number; active: boolean; note: string; }
export interface InstitutionalResult { score: number; side: InstitutionalSide; grade: InstitutionalGrade; agreement: number; conflict: number; regime: string; factors: InstitutionalFactor[]; summary: string; }
const clamp=(v:number,min=0,max=100)=>Math.max(min,Math.min(max,v));
/** Engines report "none" for no direction; normalize so it is never counted as an active side. */
const toSide=(side:"buy"|"sell"|"none"|"neutral"):InstitutionalSide=>side==="buy"||side==="sell"?side:"neutral";
function grade(score:number):InstitutionalGrade { return score>=90?"A+":score>=80?"A":score>=65?"B":score>=50?"C":"D"; }
export function institutionalOpportunity(input:InstitutionalInput):InstitutionalResult {
 const {preWave:p,crashCatch:c,waveVision:w,forceFlow:f,smartMoney:s}=input;
 const factors:InstitutionalFactor[]=[
  {name:"Pre-Wave",side:toSide(p.side),score:p.readiness,weight:0.24,active:p.armed,note:p.label},
  {name:"Wave Vision",side:w.bias==="bullish"?"buy":w.bias==="bearish"?"sell":"neutral",score:w.confidence,weight:0.22,active:w.phase!=="idle",note:`${w.phase} · ${w.summary}`},
  {name:"Smart Money",side:toSide(s.side),score:s.readiness,weight:0.22,active:s.armed||s.phase!=="idle",note:s.label},
  {name:"Force Flow",side:toSide(f.side),score:f.score,weight:0.18,active:f.armed||f.phase!=="idle",note:f.label},
  {name:"Crash Catch",side:toSide(c.side),score:Math.max(c.rocketRisk,c.dumpRisk),weight:0.14,active:c.armed||c.phase!=="idle",note:c.label},
 ];
 const active=factors.filter(x=>x.active&&x.side!=="neutral");
 let buy=0,sell=0;
 for(const x of active){const contribution=clamp(x.score)*x.weight;if(x.side==="buy")buy+=contribution;else if(x.side==="sell")sell+=contribution;}
 const total=buy+sell; const side:InstitutionalSide=total<10||Math.abs(buy-sell)<7?"neutral":buy>sell?"buy":"sell";
 const alignedFactors=active.filter(x=>x.side===side);
 const opposingFactors=active.filter(x=>x.side!==side);
 const agreement=active.length&&side!=="neutral"?Math.round(alignedFactors.length/active.length*100):0;
 const conflict=active.length?Math.round(opposingFactors.length/active.length*100):0;
 const avgAligned=alignedFactors.length?alignedFactors.reduce((sum,x)=>sum+x.score*x.weight,0)/alignedFactors.reduce((sum,x)=>sum+x.weight,0):0;
 const regime=w.phase==="coiling"?"ضغط / انكماش":w.phase==="impulse"?"اندفاع":w.phase==="exhaust"?"احتمال إنهاك":"غير محدد";
 const score=side==="neutral"?0:Math.round(clamp(avgAligned)*0.65+agreement*0.35);
 const aligned=alignedFactors.length;
 const summary=side==="neutral"?"لا يوجد توافق مؤسسي كافٍ؛ تجنب اعتبار إشارة منفردة قرارًا.":`${side==="buy"?"توافق صعودي":"توافق هبوطي"} عبر ${aligned} من ${active.length} محركات نشطة. ${conflict>=50?"التعارض مرتفع، خفّض الثقة.":"التوافق مقبول مبدئيًا."}`;
 return {score,side,grade:grade(score),agreement,conflict,regime,factors,summary};
}
