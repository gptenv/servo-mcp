import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('Servo-MCP / Servo-WASM implementation boundary', () => {
  it('binds the RPC class on the remote browser worker, not a local runtime', () => {
    const config = JSON.parse(read('../wrangler.jsonc'));
    expect(config.durable_objects.bindings).toContainEqual({
      name: 'BROWSER_SESSIONS', class_name: 'ServoBrowserSession', script_name: 'servo-wasm',
    });
    expect(read('../worker-env.d.ts')).toContain('DurableObjectNamespace<ServoBrowserSession>');
    expect(read('../src/index.ts')).not.toMatch(/createServoWorkerRuntime|createCloudflareServoBrowser|\.wasm['"]/);
  });
  it('does not rebuild or install the browser inside MCP deployment', () => {
    const workflow = read('../.github/workflows/ci.yml');
    expect(workflow).not.toMatch(/fetch-servo-wasm-artifact|build-worker:|servo-wasm-source/);
    expect(workflow).toContain('npm run typecheck');
    expect(workflow).toContain('npm test');
  });
});
