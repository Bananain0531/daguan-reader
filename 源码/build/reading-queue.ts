import {processReadingJob, recoverReadingJobs} from '../lib/reading-jobs';
import {processBookPreparation, recoverBookPreparations} from '../lib/book-preparation';

type ReadingQueueMessage = {jobId?: string; indexJobId?: string};
const validJobId = (id: unknown): id is string => typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id);

// The local preview and the deployed background worker must consume the same
// two message types. Otherwise preparation can stay queued before summaries.
export const readingQueueHandlers = {
  async queue(batch: MessageBatch<ReadingQueueMessage>) {
    for (const message of batch.messages) {
      try {
        const body = message.body;
        if (validJobId(body?.indexJobId)) await processBookPreparation(body.indexJobId);
        else if (validJobId(body?.jobId)) await processReadingJob(body.jobId);
        message.ack();
      } catch {
        message.retry({delaySeconds: 30});
      }
    }
  },
  async scheduled(_controller: ScheduledController, _env: Cloudflare.Env, ctx: ExecutionContext) {
    ctx.waitUntil(Promise.all([recoverBookPreparations(), recoverReadingJobs()]));
  },
};
