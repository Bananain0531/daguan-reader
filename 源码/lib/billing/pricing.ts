import {validatePrice,type Price} from './money';
export type Rates={hit:number;miss:number;output:number};
export type DeepSeekTariff={peak:Rates;offpeak:Rates;validFrom:string;validUntil:string;sourceUrl:string;verifiedAt:string;scheduleVersion:string;calendar:{version:string;validFrom:string;validUntil:string;holidays:string[];sourceUrl:string;verifiedAt:string}};
export type SelectedPrice=Price&{deepseek:DeepSeekTariff;selection:{period:'peak'|'offpeak';reservationStartedAt:number;windowStart:number;windowEnd:number}};
const DAY=86400000,OFFSET=8*3600000;
function timestamp(v:unknown){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(v)||!Number.isFinite(Date.parse(v)))throw new Error('Invalid tariff timestamp');date(v.slice(0,10));return Date.parse(v);}
function date(v:unknown){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||new Date(v+'T00:00:00Z').toISOString().slice(0,10)!==v)throw new Error('Invalid calendar date');return v;}
function rates(v:Rates):Rates {if(!v)throw new Error('Missing rates');for(const n of [v.hit,v.miss,v.output])if(!Number.isSafeInteger(n)||n<=0)throw new Error('Invalid tariff rates');return{hit:v.hit,miss:v.miss,output:v.output};}
/** New requests require cost parity. Historical validatePrice remains permissive. */
export function validateNewPrice(value:unknown,current=true):Price&{deepseek:DeepSeekTariff}{
 const p=validatePrice(value as Price),d=(value as {deepseek?:DeepSeekTariff}).deepseek;
 if(BigInt(p.conversionNumerator)*BigInt(1000)!==BigInt(p.conversionDenominator)||!d||d.scheduleVersion!=='beijing-weekday-peak-v1')throw new Error('Cost parity schedule required');
 const peak=rates(d.peak),offpeak=rates(d.offpeak);
 const expected=p.model==='deepseek-flash'?[40,2000,8000]:p.model==='deepseek-v4-pro'?[300,9000,27000]:null;
 if(current&&(!expected||[peak.hit,peak.miss,peak.output].some((n,i)=>n!==expected![i])||[offpeak.hit,offpeak.miss,offpeak.output].some((n,i)=>n*2!==expected![i])))throw new Error('Unknown official tariff');
 if(timestamp(d.validFrom)>=timestamp(d.validUntil)||!d.sourceUrl?.startsWith('https://api-docs.deepseek.com/')||!d.verifiedAt)throw new Error('Invalid tariff evidence');timestamp(d.verifiedAt);
 const c=d.calendar;if(!c||!c.version?.trim()||!c.sourceUrl?.startsWith('https://www.gov.cn/')||!c.verifiedAt)throw new Error('Calendar evidence required');timestamp(c.verifiedAt);
 const from=date(c.validFrom),until=date(c.validUntil);if(from.slice(0,4)!==until.slice(0,4)||!from.endsWith('-01-01')||!until.endsWith('-12-31')||!Array.isArray(c.holidays)||new Set(c.holidays).size!==c.holidays.length)throw new Error('Complete calendar year required');
 const holidays=c.holidays.map(date);
 const approved=['01-01/01-03','02-15/02-23','04-04/04-06','05-01/05-05','06-19/06-21','09-25/09-27','10-01/10-07'].flatMap(range=>{const [a,b]=range.split('/');const days:string[]=[];for(let t=Date.parse('2026-'+a+'T00:00:00Z');t<=Date.parse('2026-'+b+'T00:00:00Z');t+=DAY)days.push(new Date(t).toISOString().slice(0,10));return days;});
 if(current&&(c.version!=='cn-2026-guoban-2025-7'||from!=='2026-01-01'||until!=='2026-12-31'||JSON.stringify([...holidays].sort())!==JSON.stringify(approved)))throw new Error('Unreviewed statutory calendar');if(holidays.some(day=>day<from||day>until))throw new Error('Holiday outside calendar');
 return{version:p.version,model:p.model,maxInputTokens:p.maxInputTokens,maxOutputTokens:p.maxOutputTokens,hit:p.hit,miss:p.miss,output:p.output,conversionNumerator:1,conversionDenominator:1000,deepseek:{peak,offpeak,validFrom:d.validFrom,validUntil:d.validUntil,sourceUrl:d.sourceUrl,verifiedAt:d.verifiedAt,scheduleVersion:d.scheduleVersion,calendar:{version:c.version,validFrom:from,validUntil:until,holidays,sourceUrl:c.sourceUrl,verifiedAt:c.verifiedAt}}};
}
function periodAt(d:DeepSeekTariff,now:number):'peak'|'offpeak'{
 const local=new Date(now+OFFSET),day=local.toISOString().slice(0,10),c=d.calendar;
 if(day<c.validFrom||day>c.validUntil)throw new Error('Calendar coverage unavailable');
 const weekday=local.getUTCDay(),minutes=local.getUTCHours()*60+local.getUTCMinutes();
 return weekday>=1&&weekday<=5&&!c.holidays.includes(day)&&((minutes>=540&&minutes<720)||(minutes>=840&&minutes<1080))?'peak':'offpeak';
}
export function selectNewPrice(value:unknown,now=Date.now()):SelectedPrice {
 const p=validateNewPrice(value),d=p.deepseek,from=timestamp(d.validFrom),until=timestamp(d.validUntil);
 if(!Number.isSafeInteger(now)||now<from||now>=until)throw new Error('Tariff validity unavailable');
 const period=periodAt(d,now),midnight=Math.floor((now+OFFSET)/DAY)*DAY-OFFSET;
 // Conservative boundary: even adjacent offpeak windows are revalidated at midnight.
 const boundaries=[midnight,midnight+9*3600000,midnight+12*3600000,midnight+14*3600000,midnight+18*3600000,midnight+DAY];
 const windowStart=Math.max(from,...boundaries.filter(t=>t<=now)),windowEnd=Math.min(until,...boundaries.filter(t=>t>now));
 return{...p,...d[period],selection:{period,reservationStartedAt:now,windowStart,windowEnd}};
}
export function reservationPrice(p:SelectedPrice):Price{return{...p,hit:Math.max(p.deepseek.peak.hit,p.deepseek.offpeak.hit),miss:Math.max(p.deepseek.peak.miss,p.deepseek.offpeak.miss),output:Math.max(p.deepseek.peak.output,p.deepseek.offpeak.output)};}
export function unambiguousSettlement(p:Price,now=Date.now()):boolean{
 if(!('deepseek' in p))return true;
 try{const selected=p as SelectedPrice;validateNewPrice(p,false);const s=selected.selection;if(!s||now<s.reservationStartedAt||now>=s.windowEnd||s.reservationStartedAt<s.windowStart)return false;const d=selected.deepseek,from=timestamp(d.validFrom),until=timestamp(d.validUntil),start=s.reservationStartedAt;if(start<from||start>=until)return false;const midnight=Math.floor((start+OFFSET)/DAY)*DAY-OFFSET;const boundaries=[midnight,midnight+9*3600000,midnight+12*3600000,midnight+14*3600000,midnight+18*3600000,midnight+DAY];if(s.windowStart!==Math.max(from,...boundaries.filter(t=>t<=start))||s.windowEnd!==Math.min(until,...boundaries.filter(t=>t>start)))return false;const period=periodAt(d,start);const rates=d[period];return s.period===period&&selected.hit===rates.hit&&selected.miss===rates.miss&&selected.output===rates.output&&s.windowEnd<=timestamp(selected.deepseek.validUntil)&&s.windowStart>=timestamp(selected.deepseek.validFrom);}catch{return false;}
}
export const validateScheduledPrice=selectNewPrice;

