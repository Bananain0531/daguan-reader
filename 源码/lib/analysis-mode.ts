export type AnalysisMode = 'demo' | 'deepseek';

// The server decides whether live analysis is available. Old browser choices
// must not strand a configured reader in demo after the controls are removed.
export function initialAnalysisMode(configured: boolean): AnalysisMode {
  return configured ? 'deepseek' : 'demo';
}
