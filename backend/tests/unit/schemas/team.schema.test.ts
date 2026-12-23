import { describe, it, expect } from 'vitest';
import { createTeamSchema, teamSummaryQuerySchema, updateTeamSchema } from '../../../src/schemas/team.schema';

// Returns the fields in error, to check WHICH field is rejected
const failingFields = (input: unknown) => {
  const result = teamSummaryQuerySchema.safeParse(input);
  return result.success ? [] : result.error.issues.map(issue => issue.path.join('.'));
};

describe('teamSummaryQuerySchema', () => {
  it('parses from and to', () => {
    expect(teamSummaryQuerySchema.parse({ from: '2026-10-01', to: '2026-10-31' })).toEqual({
      from: '2026-10-01',
      to: '2026-10-31',
    });
  });

  it('drops a groupBy: the team summary has none', () => {
    expect(teamSummaryQuerySchema.parse({ from: '2026-10-01', to: '2026-10-31', groupBy: 'week' })).toEqual({
      from: '2026-10-01',
      to: '2026-10-31',
    });
  });

  it.each(['from', 'to'])('requires %s', field => {
    const input: Record<string, string> = { from: '2026-10-01', to: '2026-10-31' };
    delete input[field];
    expect(failingFields(input)).toEqual([field]);
  });

  it('accepts a single day', () => {
    expect(failingFields({ from: '2026-10-05', to: '2026-10-05' })).toEqual([]);
  });

  it('refuses to before from', () => {
    expect(failingFields({ from: '2026-10-11', to: '2026-10-05' })).toEqual(['to']);
  });

  it('accepts 366 days, both bounds included (a leap year)', () => {
    expect(failingFields({ from: '2028-01-01', to: '2028-12-31' })).toEqual([]);
  });

  it('refuses 367 days', () => {
    expect(failingFields({ from: '2026-01-01', to: '2027-01-02' })).toEqual(['to']);
  });

  it.each(['05/10/2026', '2026-02-30', '2026-10-05T00:00:00Z'])('refuses a from that is not a day (%s)', from => {
    expect(failingFields({ from, to: '2026-10-31' })).toEqual(['from']);
  });
});

describe('breakMinutes', () => {
  const team = { name: 'Support', description: null, managerId: '33333333-3333-4333-8333-333333333333' };

  it.each([1, 60, 240, null])('accepts %s', breakMinutes => {
    expect(updateTeamSchema.safeParse({ ...team, breakMinutes }).success).toBe(true);
  });

  it.each([0, 241, 45.5, '60', undefined])('refuses %s in an update', breakMinutes => {
    expect(updateTeamSchema.safeParse({ ...team, breakMinutes }).success).toBe(false);
  });

  it('is optional when creating a team', () => {
    expect(createTeamSchema.safeParse(team).success).toBe(true);
  });
});
