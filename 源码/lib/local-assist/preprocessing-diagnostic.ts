const codes = ['unknown','timeout','outer-timeout','cancelled','unavailable','interrupted','response-too-large','output-backpressure','busy','invalid-request','native-required','invalid-key','missing-key','credential-store','agent-unavailable','agent-signed-out','agent-failed','preview-agent-unavailable','rate-limited','usage-limit-exceeded','request-budget-exceeded','context-too-long','service-busy','unsupported-platform','unsupported-capability','preprocess_output_invalid'] as const;
export type PreprocessFailureDiagnostic = {
  code: typeof codes[number];
  status?: number;
  providerStatus?: number;
  providerOutcome: 'completed'|'rejected'|'unknown';
  elapsedMs: number;
  at: number;
};
/** Intentionally excludes raw messages, source text, account data and keys. */
export function preprocessFailureDiagnostic(error:unknown,elapsedMs:number,deadlineExpired=false):PreprocessFailureDiagnostic {
  const value=error&&typeof error==='object'?error as {code?:unknown;status?:unknown;providerStatus?:unknown;providerOutcome?:unknown}:{};
  const code=deadlineExpired?'outer-timeout':typeof value.code==='string'&&codes.includes(value.code as typeof codes[number])?value.code as typeof codes[number]:'unknown';
  const status=Number.isInteger(value.status)&&Number(value.status)>=100&&Number(value.status)<=599?Number(value.status):undefined;
  const providerStatus=Number.isInteger(value.providerStatus)&&Number(value.providerStatus)>=100&&Number(value.providerStatus)<=599?Number(value.providerStatus):undefined;
  const providerOutcome=value.providerOutcome==='completed'?'completed':[400,401,403,413,429].includes(status||0)||[401,402,403,429].includes(providerStatus||0)?'rejected':'unknown';
  return {code,...(status===undefined?{}:{status}),...(providerStatus===undefined?{}:{providerStatus}),providerOutcome,elapsedMs:Number.isFinite(elapsedMs)?Math.max(0,Math.min(86_400_000,Math.round(elapsedMs))):0,at:Date.now()};
}
