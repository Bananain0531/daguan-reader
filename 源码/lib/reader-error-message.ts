// Presentation only: keep the original Error/status available to retry and
// request handling while hiding backend provider/model identifiers in the UI.
export function readerErrorMessage(error:unknown,fallback='暂时无法完成，请稍后重试。'):string {
  const value=typeof error==='string'?error:error instanceof Error?error.message:'';
  const message=value.trim()||fallback;
  if(/deepseek/i.test(message)&&/密钥|\.dev\.vars/i.test(message)){
    return /(?:还?未|没有)配置/.test(message)?'解析服务暂未配置，请联系管理员。':'解析服务连接配置异常，请联系管理员。';
  }
  return message
    .replace(/\bdeepseek(?:[-_][a-z0-9]+(?:[._-][a-z0-9]+)*)?\b(?:\s+(?:flash|chat|reasoner|v\d+(?:\s+pro)?))?/gi,'解析服务')
    .replace(/解析服务(?:\s*[·:/|\-]\s*|\s+)解析服务/g,'解析服务')
    .replace(/解析服务\s+(?=[\u3400-\u9fff])/g,'解析服务');
}
