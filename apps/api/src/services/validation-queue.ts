import { Queue, Worker, type Job } from 'bullmq';
import type { ConnectionOptions } from 'bullmq';
import Redis from 'ioredis';
import {
  ValidationService,
  type ValidationRequest,
  type ValidationResponse,
} from './validation-service.js';
import { logger } from '../middleware/logger.js';

const VALIDATION_QUEUE = 'recipe-validation';

let validationQueue: Queue | null = null;
let worker: Worker | null = null;
let bullmqRedis: Redis | null = null;

/**
 * BullMQ needs its OWN Redis connection dedicated to the queue (separate from
 * the shared cache client), and it REQUIRES maxRetriesPerRequest: null so
 * blocking commands (BRPOPLPUSH / BZMPOP) never surface retry errors.
 */
function getBullmqRedis(): Redis {
  if (!bullmqRedis) {
    const url = process.env.REDIS_URL ?? 'redis://localhost:6379';
    bullmqRedis = new Redis(url, {
      maxRetriesPerRequest: null as unknown as number,
      lazyConnect: true,
      // BullMQ manages its own reconnects; keep connection attempts bounded.
      retryStrategy: (times) => Math.min(times * 200, 2000),
    });
  }
  return bullmqRedis;
}

function getQueue(): Queue {
  if (!validationQueue) {
    const redis = getBullmqRedis();
    validationQueue = new Queue(VALIDATION_QUEUE, {
      connection: redis as unknown as ConnectionOptions,
      defaultJobOptions: {
        attempts: 2,
        backoff: { type: 'exponential', delay: 2000 } as const,
        removeOnComplete: 100, // keep last 100 completed
        removeOnFail: 50, // keep last 50 failed
      },
    });
  }
  return validationQueue;
}

function getWorker(): Worker {
  const validationService = new ValidationService();
  if (!worker) {
    worker = new Worker(
      VALIDATION_QUEUE,
      async (job: Job<ValidationRequest>) => {
        const result = await validationService.validateRecipe(job.data);
        return result;
      },
      {
        connection: getBullmqRedis() as unknown as ConnectionOptions,
        concurrency: 5, // validate up to 5 recipes in parallel
      },
    );

    worker.on('completed', (job: Job, result: ValidationResponse) => {
      logger.info(
        { jobId: job.id, recipeId: job.data.recipeId, status: result.status },
        'Validation job completed',
      );
    });

    worker.on('failed', (job: Job | undefined, err: Error) => {
      logger.error(
        { jobId: job?.id, recipeId: job?.data?.recipeId, error: err.message },
        'Validation job failed',
      );
    });
  }
  return worker;
}

export interface BatchValidationJob {
  recipes: ValidationRequest[];
}

/**
 * Enqueue a batch of recipes for validation.
 * Returns a map of recipeId -> jobId for status polling.
 */
export async function enqueueBatchValidation(recipes: ValidationRequest[]): Promise<{
  batchId: string;
  jobIds: Record<string, string>;
}> {
  const queue = getQueue();
  const batchId = crypto.randomUUID();

  // Enqueue each recipe as a separate job (parallelizable)
  const jobIds: Record<string, string> = {};
  const jobs = recipes.map((recipe) => ({
    name: `validate-${recipe.recipeId}`,
    data: recipe,
    opts: { jobId: `validate-${batchId}-${recipe.recipeId}` },
  }));

  const enqueued = await queue.addBulk(jobs);
  for (const job of enqueued) {
    const recipeId = job.data.recipeId;
    jobIds[recipeId] = job.id ?? `validate-${batchId}-${recipeId}`;
  }

  return { batchId, jobIds };
}

/**
 * Get the current status of a batch validation job.
 */
export async function getJobStatus(jobId: string): Promise<{
  status: 'queued' | 'completed' | 'failed' | 'running' | 'unknown';
  result?: ValidationResponse;
  error?: string;
}> {
  const queue = getQueue();
  const job = await queue.getJob(jobId);

  if (!job) {
    return { status: 'unknown' };
  }

  const state = await job.getState();
  const stateMap: Record<string, 'queued' | 'completed' | 'failed' | 'running'> = {
    wait: 'queued',
    active: 'running',
    completed: 'completed',
    failed: 'failed',
    delayed: 'queued',
  };

  const status = stateMap[state] ?? 'unknown';
  const result = job.returnvalue as ValidationResponse | undefined;
  const failedReason = job.failedReason;

  return {
    status,
    result,
    error: failedReason ?? undefined,
  };
}

/**
 * Start the worker (called on app startup).
 */
export function startValidationWorker(): void {
  try {
    getWorker();
    logger.info('BullMQ validation worker started');
  } catch (err: any) {
    logger.warn({ err: err.message }, 'BullMQ worker not started (Redis unavailable?)');
  }
}

/**
 * Gracefully shut down the queue and worker.
 */
export async function stopValidationWorker(): Promise<void> {
  if (worker) {
    await worker.close();
    worker = null;
  }
  if (validationQueue) {
    await validationQueue.close();
    validationQueue = null;
  }
}
