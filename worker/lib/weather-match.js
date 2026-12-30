import { getTodayIST, shiftDateYMD } from './validation.js';

const mm = n => Number.isFinite(n) && n >= 0 && n <= 3000;
const rounded = n => Math.round(n*10)/10;
const incomplete = {level:'unclear', summary:'Rainfall history is incomplete. Retry the weather check before comparing.',retry:true};

export function rainMatch(days, date, cause, today=getTodayIST()) {
  if (!['heavy rainfall','flood or waterlogging'].includes(cause)) {
    return {level:'unclear',summary:'This weather comparison covers heavy rain, flooding and drought only.'};
  }
  if (days.length!==3 || days.some((d,i)=>d.date!==shiftDateYMD(date,i-2) || !mm(d.precipitation_mm))) return incomplete;
  const flood = cause==='flood or waterlogging';
  const peak = days.reduce((a,b)=>a.precipitation_mm>b.precipitation_mm?a:b);
  const total = rounded(days.reduce((sum,d)=>sum+d.precipitation_mm,0));
  const provisional = date>=today;
  const heavy = peak.precipitation_mm>=64.5;
  const level = provisional ? 'unclear' : heavy ? (flood || peak.date===date ? 'strong':'partial')
    : total>=20 ? 'partial' : flood ? 'unclear' : 'weak';
  const summary = total+' mm over three days. Peak '+peak.precipitation_mm+' mm on '+peak.date+'. '+
    (provisional ? 'Today’s total includes forecast hours. Refresh after the day ends. ' : '') +
    (flood ? 'Local rain alone cannot confirm flooding. Check drainage, irrigation and upstream flow.'
      : 'The incident day recorded '+days[2].precipitation_mm+' mm. The heavy-rain reference is 64.5 mm in a day.');
  return {level,summary,retry:provisional,
    method:'Demo screen using three IST calendar days. A day with at least 64.5 mm supports rain. A three-day total of 20 mm or more gives partial support. Low local rainfall cannot rule out flooding.'};
}

export function droughtMatch(current,history,end) {
  if (!Number.isFinite(current) || history.length!==5 || history.some(n=>!Number.isFinite(n))) return incomplete;
  const typical = [...history].sort((a,b)=>a-b)[2];
  const level = typical<10 ? 'unclear' : current<=typical*0.5 ? 'strong'
    : current<typical*0.8 ? 'partial' : 'weak';
  return {level,
    summary:current+' mm in the 30 days ending '+end+' versus '+typical+' mm for the same period (five-year median). '+
      (typical<10 ? 'This period is usually dry, so the comparison is inconclusive. ' : '')+
      'A rainfall deficit alone cannot establish crop drought. Check irrigation and soil moisture.',
    method:'Demo rainfall comparison, not an official drought index. Strong support at half the median or less, partial below four fifths. A median under 10 mm is inconclusive.'};
}

// Compare complete days only. Avoid mistaking a normal dry season for an unusual deficit.
export async function fetchDroughtMatch(farm,date,fetchImpl) {
  const year = Number(date.slice(0,4));
  const end = shiftDateYMD(date,-1);
  try {
    const totals = await Promise.all(Array.from({length:6},async (_,i)=>{
      const anchor = new Date(Date.UTC(year-i,Number(date.slice(5,7))-1,Number(date.slice(-2))));
      const last = shiftDateYMD(anchor.toISOString().slice(0,10),-1);
      const first = shiftDateYMD(last,-29);
      const archive = i>0 || last<shiftDateYMD(getTodayIST(),-6);
      const url = archive ? 'https://archive-api.open-meteo.com/v1/archive' : 'https://api.open-meteo.com/v1/forecast';
      const params = new URLSearchParams({latitude:String(farm.lat),longitude:String(farm.lng),
        start_date:first,end_date:last,daily:'precipitation_sum',timezone:'Asia/Kolkata'});
      const res = await fetchImpl(url+'?'+params,{signal:AbortSignal.timeout(6000)});
      if (!res.ok) throw new Error('No weather history');
      const daily = (await res.json()).daily;
      const amounts = daily?.precipitation_sum;
      if (!Array.isArray(amounts) || amounts.length!==30 || daily.time?.length!==30 ||
          amounts.some((n,j)=>!mm(n) || daily.time[j]!==shiftDateYMD(first,j))) throw new Error('Incomplete history');
      return rounded(amounts.reduce((sum,n)=>sum+n,0));
    }));
    return droughtMatch(totals[0],totals.slice(1),end);
  } catch { return incomplete; }
}
