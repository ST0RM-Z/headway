import { describe, expect, it } from 'vitest';
import { envLabel, resolveAppEnv } from '../scripts/app-env.ts';

describe('resolveAppEnv', () => {
  it('maps each long-lived branch to its environment', () => {
    expect(resolveAppEnv({ branch: 'dev' })).toBe('dev');
    expect(resolveAppEnv({ branch: 'sit' })).toBe('sit');
    expect(resolveAppEnv({ branch: 'uat' })).toBe('uat');
    expect(resolveAppEnv({ branch: 'main' })).toBe('prod');
  });
  it('treats any other branch as a preview, never as prod', () => {
    expect(resolveAppEnv({ branch: 'feature/search' })).toBe('preview');
  });
  it('lets an explicit value win, but ignores unknown values', () => {
    expect(resolveAppEnv({ explicit: 'SIT', branch: 'main' })).toBe('sit');
    expect(resolveAppEnv({ explicit: 'staging', branch: 'main' })).toBe('prod');
  });
  it('is local on the dev server and prod for a plain build', () => {
    expect(resolveAppEnv({ serving: true })).toBe('local');
    expect(resolveAppEnv({})).toBe('prod');
  });
  it('labels every environment except prod', () => {
    expect(envLabel('prod')).toBe('');
    expect(envLabel('uat')).toBe('UAT');
  });
});
