import { describe, it, expect } from 'vitest';
import prisma from '../../../src/lib/prisma';
import { getReport, type ReportSettings } from '../../../src/services/report.service';

// Real database: the filters of the queries come from PostgreSQL
const settings: ReportSettings = {
  now: new Date('2026-11-04T12:00:00Z'),
  timezone: 'Europe/Paris',
  anomalyThresholdHours: 14,
  workdayStartMinutes: 540,
  lateToleranceMinutes: 5,
  weeklyReferenceMinutes: 2100,
};
const query = { from: '2026-10-05', to: '2026-10-11' };
const OLD = new Date('2026-09-01T00:00:00Z');
const W41 = ['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09'];

const createUser = (email: string, role: 'employee' | 'manager' | 'admin', createdAt = OLD) =>
  prisma.user.create({ data: { firstName: 'Test', lastName: role, email, role, createdAt } });

describe('getReport (PostgreSQL)', () => {
  it("covers the caller's teams, counts each employee once and ignores clocks outside the local days", async () => {
    const nadia = await createUser('nadia@trinity.com', 'manager');
    const other = await createUser('other@trinity.com', 'manager');
    const camille = await createUser('camille@trinity.com', 'employee');
    const bruno = await createUser('bruno@trinity.com', 'employee');
    const outsider = await createUser('outsider@trinity.com', 'employee');
    const support = await prisma.team.create({
      data: { name: 'Support', managerId: nadia.id, members: { create: [{ userId: camille.id }, { userId: bruno.id }] } },
    });
    await prisma.team.create({
      data: { name: 'Achats', managerId: nadia.id, members: { create: [{ userId: camille.id }] } },
    });
    await prisma.team.create({
      data: { name: 'Ventes', managerId: other.id, members: { create: [{ userId: outsider.id }] } },
    });

    const clock = (userId: string, clockIn: string, minutes: number) => ({
      userId,
      clockIn: new Date(clockIn),
      clockOut: new Date(new Date(clockIn).getTime() + minutes * 60_000),
    });
    await prisma.clock.createMany({
      data: [
        ...W41.map(d => clock(camille.id, `${d}T07:00:00Z`, 480)), // on time, 300 overtime
        ...W41.map(d => clock(bruno.id, `${d}T08:00:00Z`, 420)), // late
        // Still 11 October in UTC, but Monday 12 October 00:30 in Paris: after the period
        clock(bruno.id, '2026-10-11T22:30:00Z', 60),
        ...W41.map(d => clock(outsider.id, `${d}T07:00:00Z`, 600)),
      ],
    });

    const report = await getReport({ id: nadia.id, role: 'manager' }, query, settings);

    expect(report).toEqual({
      from: '2026-10-05',
      to: '2026-10-11',
      scope: { teamId: null, employees: 2 },
      kpis: {
        punctualityRate: { value: 50, unit: 'percent' },
        overtimeMinutes: { value: 300, unit: 'minutes' },
      },
      byTeam: [
        { teamId: expect.any(String), name: 'Achats', punctualityRate: 100, overtimeMinutes: 300 },
        { teamId: support.id, name: 'Support', punctualityRate: 50, overtimeMinutes: 300 },
      ],
    });
  });

  it('leaves an admin member out and skips the weeks before an account creation', async () => {
    const nadia = await createUser('nadia@trinity.com', 'manager');
    const admin = await createUser('admin@trinity.com', 'admin');
    // Created Wednesday 7 October: W41 is not counted for overtime
    const newcomer = await createUser('new@trinity.com', 'employee', new Date('2026-10-07T08:00:00Z'));
    const team = await prisma.team.create({
      data: { name: 'Support', managerId: nadia.id, members: { create: [{ userId: admin.id }, { userId: newcomer.id }] } },
    });
    await prisma.clock.createMany({
      data: ['2026-10-07', '2026-10-08', '2026-10-09'].map(d => ({
        userId: newcomer.id,
        clockIn: new Date(`${d}T07:00:00Z`),
        clockOut: new Date(`${d}T21:00:00Z`),
      })),
    });

    const report = await getReport({ id: admin.id, role: 'admin' }, { ...query, teamId: team.id }, settings);

    expect(report.scope).toEqual({ teamId: team.id, employees: 1 });
    expect(report.kpis.punctualityRate.value).toBe(100);
    expect(report.kpis.overtimeMinutes.value).toBeNull();
  });
});
