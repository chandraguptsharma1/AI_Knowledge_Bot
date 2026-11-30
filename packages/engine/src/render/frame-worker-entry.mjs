// Worker-thread entry: register the TypeScript loader in this thread, then load the worker.
import { register } from 'tsx/esm/api';
register();
await import('./frame-worker.ts');
