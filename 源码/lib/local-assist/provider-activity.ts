/** Public provider summaries and factual request stages; never raw reasoning. */
export type ProviderActivity = {
  kind: 'summary' | 'stage';
  id: string;
  text: string;
  operation: 'append' | 'replace';
};

/** A separate, bounded channel so activity cannot enter the answer JSON. */
export function createActivityReceiver(receive?: (activity: ProviderActivity) => void) {
  let characters = 0;
  const ids = new Set<string>();
  return (value: unknown) => {
    if (!receive || !value || typeof value !== 'object') return;
    const event = value as Partial<ProviderActivity>;
    if (!['summary', 'stage'].includes(event.kind || '') || !['append', 'replace'].includes(event.operation || '') ||
        typeof event.id !== 'string' || !/^[a-zA-Z0-9:_-]{1,160}$/.test(event.id) || typeof event.text !== 'string') return;
    if (!ids.has(event.id) && ids.size >= 40) return;
    const text = event.text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').slice(0, Math.min(8192, 32768 - characters));
    if (!text) return;
    ids.add(event.id); characters += text.length;
    try { receive({kind: event.kind!, id: event.id, operation: event.operation!, text}); } catch { /* UI observers do not cancel a valid answer. */ }
  };
}
