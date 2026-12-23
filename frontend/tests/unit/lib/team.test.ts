import { describe, expect, it } from 'vitest';
import { editedInstant, formatPercent, fromLocalInput, sessionLabel, toLocalInput, type TeamSession } from '../../../src/lib/team';

const session = (clockIn: Date, clockOut: Date | null): TeamSession => ({
  id: 's1',
  userId: 'u1',
  clockIn: clockIn.toISOString(),
  clockOut: clockOut?.toISOString() ?? null,
  workedMinutes: null,
  breakMinutes: 0,
  breakSkipped: false,
  status: 'anomaly',
  user: { id: 'u1', firstName: 'Camille', lastName: 'Durand' },
});

describe('toLocalInput / fromLocalInput', () => {
  it('converts between an ISO instant and a datetime-local value in Paris time', () => {
    // 07:05 UTC is 08:05 in Paris in November
    expect(toLocalInput('2026-11-16T07:05:00.000Z')).toBe('2026-11-16T08:05');
    expect(fromLocalInput('2026-11-16T08:05')).toBe('2026-11-16T07:05:00.000Z');
  });

  it('follows the summer offset', () => {
    expect(fromLocalInput('2026-07-01T09:00')).toBe('2026-07-01T07:00:00.000Z');
  });
});

describe('editedInstant', () => {
  it('keeps the exact instant of an untouched field, converts an edited one', () => {
    expect(editedInstant('2026-11-16T08:05', '2026-11-16T07:05:42.000Z')).toBe('2026-11-16T07:05:42.000Z');
    expect(editedInstant('2026-11-16T08:06', '2026-11-16T07:05:42.000Z')).toBe('2026-11-16T07:06:00.000Z');
    expect(editedInstant('2026-11-16T08:05', null)).toBe('2026-11-16T07:05:00.000Z');
  });

  it('keeps the second 02:30 of the night the clocks go back', () => {
    expect(editedInstant('2026-10-25T02:30', '2026-10-25T01:30:00.000Z')).toBe('2026-10-25T01:30:00.000Z');
  });
});

describe('formatPercent', () => {
  it('formats with a French decimal comma, keeps 0 and shows null as "-"', () => {
    expect(formatPercent(91.4)).toBe('91,4 %');
    expect(formatPercent(100)).toBe('100 %');
    expect(formatPercent(0)).toBe('0 %');
    expect(formatPercent(null)).toBe('-');
  });
});

describe('sessionLabel', () => {
  it('names a forgotten clock-out', () => {
    expect(sessionLabel(session(new Date(2026, 10, 16, 9, 0), null))).toBe(
      'Camille Durand, lun. 16 nov., 09:00 - sans départ'
    );
  });

  it('gives the departure day only when it differs', () => {
    expect(sessionLabel(session(new Date(2026, 10, 16, 9, 0), new Date(2026, 10, 16, 23, 30)))).toBe(
      'Camille Durand, lun. 16 nov., 09:00 - 23:30'
    );
    expect(sessionLabel(session(new Date(2026, 10, 16, 9, 0), new Date(2026, 10, 17, 4, 0)))).toBe(
      'Camille Durand, lun. 16 nov., 09:00 - mar. 17 nov., 04:00'
    );
  });
});
