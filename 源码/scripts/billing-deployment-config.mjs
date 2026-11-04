// Only public billing vars may enter generated Worker configuration.
export function billingDeploymentVars(settings, validatePrice, model = 'deepseek-flash') {
  if (settings === undefined) return {BILLING_ENABLED:'false',BILLING_PRICES_JSON:'[]'};
  const fail = () => { throw new Error('Invalid explicit billing configuration; no configuration generated.'); };
  if (!settings || typeof settings !== 'object' || Array.isArray(settings) || ![Object.prototype,null].includes(Object.getPrototypeOf(settings))) fail();
  const allowed=['enabled','prices','rechargeQrUrl','rechargeInstructions'];
  if(Object.keys(settings).some(key=>!allowed.includes(key)) || !['true','false'].includes(settings.enabled) || !Array.isArray(settings.prices))fail();
  const seen=new Set(),safePrices=[];
  for(const value of settings.prices){
    try{validatePrice(value);}catch{fail();}
    if(seen.has(value.model))fail();seen.add(value.model);
    // validatePrice retains unknown properties: never spread a price into vars.
    const safe = Object.fromEntries(['version','model','maxInputTokens','maxOutputTokens','hit','miss','output','conversionNumerator','conversionDenominator'].map(key=>[key,value[key]]));
    if(value.deepseek) {
      const d=value.deepseek,c=d.calendar, pick=(object,keys)=>Object.fromEntries(keys.map(key=>[key,object[key]]));
      safe.deepseek={...pick(d,['validFrom','validUntil','sourceUrl','verifiedAt','scheduleVersion']),peak:pick(d.peak,['hit','miss','output']),offpeak:pick(d.offpeak,['hit','miss','output']),calendar:{...pick(c,['version','validFrom','validUntil','sourceUrl','verifiedAt']),holidays:[...c.holidays]}};
    }
    safePrices.push(safe);
  }
  if(settings.enabled==='true'&&(!seen.has(model)||safePrices.some(p=>!p.deepseek)))fail();
  const qr=settings.rechargeQrUrl,instructions=settings.rechargeInstructions;
  if(qr!==undefined&&(typeof qr!=='string'||!/^\/(?!\/)[a-zA-Z0-9/_\-.]+\.(?:png|jpe?g|webp)$/i.test(qr)||qr.split('/').includes('..')))fail();
  if(instructions!==undefined&&(typeof instructions!=='string'||instructions.length>4000))fail();
  if(settings.enabled==='true'&&(!qr||!instructions?.trim()))fail();
  return {BILLING_ENABLED:settings.enabled,BILLING_PRICES_JSON:JSON.stringify(safePrices),...(qr?{BILLING_RECHARGE_QR_URL:qr}:{}),...(instructions?{BILLING_RECHARGE_INSTRUCTIONS:instructions}:{})};
}
