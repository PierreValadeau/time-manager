import { describe, it, expect } from 'vitest';
import { clockSummaryQuerySchema, correctClockSchema, toggleClockSchema, MAX_REASON_LENGTH } from '../../../src/schemas/clock.schema';

const valid = {
  clockIn: '2026-10-05T07:00:00Z',
  clockOut: '2026-10-05T15:30:00Z',
  reason: 'Oubli de pointage au départ',
};

// Returns the fields in error, to check WHICH field is rejected
const failingFields = (input: unknown) => {
  const result = correctClockSchema.safeParse(input);
  return result.success ? [] : result.error.issues.map(issue => issue.path.join('.'));
};

describe('toggleClockSchema', () => {
  it('accepts no body or an answer, and drops a time sent by the client', () => {
    expect(toggleClockSchema.parse(undefined)).toBeUndefined();
    expect(toggleClockSchema.parse({ breakTaken: false, clockOut: 'x' })).toEqual({ breakTaken: false });
    expect(toggleClockSchema.safeParse({ breakTaken: 'non' }).success).toBe(false);
  });
});

describe('correctClockSchema', () => {
  it('accepts the break answer, optional', () => {
    expect(correctClockSchema.safeParse({ ...valid, breakTaken: false }).success).toBe(true);
    expect(correctClockSchema.safeParse({ ...valid, breakTaken: 'oui' }).success).toBe(false);
  });

  it('parses the dates into Date objects and trims the reason', () => {
    const data = correctClockSchema.parse({ ...valid, reason: '  Oubli  ' });
    expect(data).toEqual({
      clockIn: new Date('2026-10-05T07:00:00Z'),
      clockOut: new Date('2026-10-05T15:30:00Z'),
      reason: 'Oubli',
    });
  });

  it('accepts an offset and milliseconds', () => {
    const data = correctClockSchema.parse({ ...valid, clockIn: '2026-10-05T09:00:00.250+02:00' });
    expect(data.clockIn).toEqual(new Date('2026-10-05T07:00:00.250Z'));
  });

  it.each(['clockIn', 'clockOut', 'reason'])('requires %s', field => {
    const input: Record<string, string> = { ...valid };
    delete input[field];
    expect(failingFields(input)).toContain(field);
  });

  it('refuses a null clockOut: a correction closes the session', () => {
    expect(failingFields({ ...valid, clockOut: null })).toContain('clockOut');
  });

  it.each(['', '   '])('refuses a blank reason (%j)', reason => {
    expect(failingFields({ ...valid, reason })).toEqual(['reason']);
  });

  it('refuses a reason that is too long', () => {
    expect(failingFields({ ...valid, reason: 'a'.repeat(MAX_REASON_LENGTH + 1) })).toEqual(['reason']);
    expect(failingFields({ ...valid, reason: 'a'.repeat(MAX_REASON_LENGTH) })).toEqual([]);
  });

  it.each(['2026-10-05', '2026-10-05T07:00:00', 'yesterday', 1759647600000])(
    'refuses a clockIn that is not an ISO instant (%j)',
    clockIn => {
      expect(failingFields({ ...valid, clockIn })).toEqual(['clockIn']);
    }
  );

  it('refuses a clockOut before the clockIn', () => {
    expect(failingFields({ ...valid, clockOut: '2026-10-05T06:59:59Z' })).toEqual(['clockOut']);
  });

  it('refuses a clockOut equal to the clockIn', () => {
    expect(failingFields({ ...valid, clockOut: valid.clockIn })).toEqual(['clockOut']);
  });

  it('accepts a session longer than the anomaly threshold', () => {
    expect(failingFields({ ...valid, clockOut: '2026-10-06T01:00:00Z' })).toEqual([]);
  });
});

describe('clockSummaryQuerySchema', () => {
  const summaryFailingFields = (input: unknown) => {
    const result = clockSummaryQuerySchema.safeParse(input);
    return result.success ? [] : result.error.issues.map(issue => issue.path.join('.'));
  };

  it('groups by day by default', () => {
    expect(clockSummaryQuerySchema.parse({ from: '2026-10-05', to: '2026-10-11' })).toEqual({
      from: '2026-10-05',
      to: '2026-10-11',
      groupBy: 'day',
    });
  });

  it('keeps the shared period rules', () => {
    expect(summaryFailingFields({ from: '2028-01-01', to: '2028-12-31', groupBy: 'week' })).toEqual([]);
    expect(summaryFailingFields({ from: '2026-01-01', to: '2027-01-02' })).toEqual(['to']);
    expect(summaryFailingFields({ from: '2026-10-11', to: '2026-10-05' })).toEqual(['to']);
    expect(summaryFailingFields({ to: '2026-10-05' })).toEqual(['from']);
  });

  it('refuses an unknown groupBy', () => {
    expect(summaryFailingFields({ from: '2026-10-05', to: '2026-10-11', groupBy: 'month' })).toEqual(['groupBy']);
  });
});
