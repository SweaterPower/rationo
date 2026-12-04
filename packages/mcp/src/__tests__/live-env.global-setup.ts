import { requireLiveEnv } from '../live-env.js';

/**
 * Fails a `test:live` run before any case is collected when the live env is
 * missing, so the suite can never report "green" as 15 silent skips (R-C1).
 */
export default function setup(): void {
  requireLiveEnv();
}
