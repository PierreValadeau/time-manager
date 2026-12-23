import { describe, expect, it } from 'vitest';
import {
  createLeaveSchema,
  decideLeaveSchema,
  listLeavesQuerySchema,
} from '../../../src/schemas/leave.schema';

const accepts = (startDate: unknown, endDate: unknown) =>
  createLeaveSchema.safeParse({ startDate, endDate }).success;

describe('createLeaveSchema', () => {
  it('accepts a single day and a full leap year', () => {
    expect(accepts('2026-12-24', '2026-12-24')).toBe(true);
    expect(accepts('2028-01-01', '2028-12-31')).toBe(true);
  });

  it.each([
    ['end before start', '2026-12-24', '2026-12-23'],
    ['more than 366 days', '2028-01-01', '2029-01-01'],
    ['a year typed on two digits', '0026-12-28', '0026-12-28'],
    ['an unknown day', '2026-02-30', '2026-03-01'],
    ['an instant', '2026-12-24T00:00:00Z', '2026-12-24'],
    ['a missing end', '2026-12-24', undefined],
  ])('refuses %s', (_label, startDate, endDate) => {
    expect(accepts(startDate, endDate)).toBe(false);
  });
});

describe('decideLeaveSchema', () => {
  it('only accepts a decision', () => {
    expect(decideLeaveSchema.safeParse({ status: 'approved' }).success).toBe(true);
    expect(decideLeaveSchema.safeParse({ status: 'rejected' }).success).toBe(true);
    expect(decideLeaveSchema.safeParse({ status: 'pending' }).success).toBe(false);
  });
});

describe('listLeavesQuerySchema', () => {
  it('applies the pagination defaults and refuses an unknown status', () => {
    expect(listLeavesQuerySchema.parse({ status: 'pending' })).toEqual({ status: 'pending', page: 1, limit: 20 });
    expect(listLeavesQuerySchema.safeParse({ status: 'cancelled' }).success).toBe(false);
  });
});
