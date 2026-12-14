import { describe, it, expect } from 'vitest';
import { reportQuerySchema } from '../../../src/schemas/report.schema';

const failingFields = (input: unknown) => {
  const result = reportQuerySchema.safeParse(input);
  return result.success ? [] : result.error.issues.map(issue => issue.path.join('.'));
};

const TEAM = 'c0ffee00-0000-4000-8000-000000000001';

describe('reportQuerySchema', () => {
  it('parses from and to, teamId being optional', () => {
    expect(reportQuerySchema.parse({ from: '2026-10-01', to: '2026-10-31' })).toEqual({
      from: '2026-10-01',
      to: '2026-10-31',
    });
  });

  it('parses a teamId', () => {
    expect(reportQuerySchema.parse({ from: '2026-10-01', to: '2026-10-31', teamId: TEAM }).teamId).toBe(TEAM);
  });

  it.each(['abc', '', 'c0ffee00-0000-1000-8000-000000000001'])('refuses a teamId that is not a UUID v4 (%s)', teamId => {
    expect(failingFields({ from: '2026-10-01', to: '2026-10-31', teamId })).toEqual(['teamId']);
  });

  it('keeps the period rules of the summary', () => {
    expect(failingFields({ to: '2026-10-31' })).toEqual(['from']);
    expect(failingFields({ from: '2026-10-11', to: '2026-10-05' })).toEqual(['to']);
    expect(failingFields({ from: '2026-01-01', to: '2027-01-02' })).toEqual(['to']);
  });
});
