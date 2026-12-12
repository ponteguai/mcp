// Loaded first (`node --import ./dist/instrument.js dist/main.js`, and as the first import of main.ts) so Sentry can
// instrument the modules imported afterwards. Without SENTRY_DSN it does nothing.
import { loadSentrySettings } from './config.js';
import { initSentry } from './sentry.js';

try {
  const settings = loadSentrySettings();
  if (settings) initSentry(settings);
} catch (error) {
  // main.ts validates the whole configuration and exits with the same message; do not crash the preload with a stack trace
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
}
