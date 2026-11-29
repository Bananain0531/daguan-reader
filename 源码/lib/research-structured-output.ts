import {AnalysisError} from './analysis-material';
import {DeepSeekOutputError} from './deepseek-client';

/** Retry only when the provider delivered unusable output. A network or
 * credential failure must never trigger another potentially billable request. */
export async function researchStructuredOutput<T>(
  request: (compact: boolean) => Promise<unknown>,
  validate: (value: unknown) => T,
  signal: AbortSignal | undefined,
  failure: string,
): Promise<T> {
  for (const compact of [false, true]) {
    signal?.throwIfAborted();
    let value: unknown;
    try {
      value = await request(compact);
    } catch (error) {
      if (!(error instanceof DeepSeekOutputError)) throw error;
      continue;
    }
    signal?.throwIfAborted();
    try {
      return validate(value);
    } catch (error) {
      if (!(error instanceof AnalysisError) || error.status !== 502) throw error;
    }
  }
  signal?.throwIfAborted();
  throw new AnalysisError(failure, 502);
}
