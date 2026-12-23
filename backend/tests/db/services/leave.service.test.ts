import { describe, it, expect } from 'vitest';
import prisma from '../../../src/lib/prisma';
import {
  approvedLeaveDays,
  cancelLeave,
  createLeave,
  decideLeave,
  listDaysOff,
  listManagedLeaves,
} from '../../../src/services/leave.service';
import { getReport } from '../../../src/services/report.service';
import { getTeamSummary } from '../../../src/services/team.service';

const TZ = 'Europe/Paris';
const NOW = new Date('2026-11-04T12:00:00Z');
const OLD = new Date('2026-09-01T00:00:00Z');
const PAGE = { page: 1, limit: 20 };

const createUser = (name: string, role: 'employee' | 'manager' | 'admin' = 'employee') =>
  prisma.user.create({
    data: { firstName: name, lastName: 'Test', email: `${name}@trinity.com`, role, createdAt: OLD },
  });
const createTeam = (name: string, managerId: string, userIds: string[]) =>
  prisma.team.create({
    data: { name, managerId, members: { create: userIds.map(userId => ({ userId })) } },
  });
const leave = (startDate: string, endDate: string) => ({ startDate, endDate });

describe('leaves (PostgreSQL)', () => {
  it('stores plain days, and the CHECK refuses an end before the start', async () => {
    const camille = await createUser('camille');
    const created = await createLeave(camille.id, leave('2026-10-05', '2026-10-09'));
    expect(created).toMatchObject({ startDate: '2026-10-05', endDate: '2026-10-09', status: 'pending' });

    await expect(
      prisma.leave.create({
        data: { userId: camille.id, startDate: new Date('2026-10-09'), endDate: new Date('2026-10-05') },
      })
    ).rejects.toThrow(/leaves_end_not_before_start/);
  });

  it('refuses a shared day but accepts the next one, and a colleague on the same days', async () => {
    const camille = await createUser('camille');
    const bruno = await createUser('bruno');
    await createLeave(camille.id, leave('2026-10-05', '2026-10-09'));

    await expect(createLeave(camille.id, leave('2026-10-09', '2026-10-12'))).rejects.toMatchObject({ status: 409 });
    await expect(createLeave(camille.id, leave('2026-10-10', '2026-10-12'))).resolves.toBeDefined();
    await expect(createLeave(bruno.id, leave('2026-10-05', '2026-10-09'))).resolves.toBeDefined();
  });

  it('keeps one of two concurrent declarations of the same days', async () => {
    const camille = await createUser('camille');
    const results = await Promise.allSettled(
      [1, 2].map(() => createLeave(camille.id, leave('2026-10-05', '2026-10-09')))
    );
    expect(results.map(r => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await prisma.leave.count()).toBe(1);
  });

  it('frees the days of a rejected leave, which cannot be approved once they are taken', async () => {
    const nadia = await createUser('nadia', 'manager');
    const camille = await createUser('camille');
    await createTeam('Support', nadia.id, [camille.id]);
    const caller = { id: nadia.id, role: 'manager' as const };

    const first = await createLeave(camille.id, leave('2026-10-05', '2026-10-09'));
    await decideLeave(caller, first.id, { status: 'rejected' });
    await createLeave(camille.id, leave('2026-10-05', '2026-10-06'));

    await expect(decideLeave(caller, first.id, { status: 'approved' })).rejects.toMatchObject({ status: 409 });
  });

  it('lists the members of the managed teams once, and the caller', async () => {
    const nadia = await createUser('nadia', 'manager');
    const other = await createUser('other', 'manager');
    const admin = await createUser('admin', 'admin');
    const camille = await createUser('camille');
    const outsider = await createUser('outsider');
    await createTeam('Support', nadia.id, [camille.id, nadia.id]);
    await createTeam('Achats', nadia.id, [camille.id]);
    await createTeam('Ventes', other.id, [outsider.id]);
    for (const { id } of [camille, nadia, outsider]) await createLeave(id, leave('2026-12-28', '2026-12-31'));

    const forNadia = await listManagedLeaves({ id: nadia.id, role: 'manager' }, { ...PAGE, status: 'pending' });
    expect(forNadia.data.map(l => l.user.firstName).sort()).toEqual(['camille', 'nadia']);
    expect(forNadia.meta.total).toBe(2);

    const forAdmin = await listManagedLeaves({ id: admin.id, role: 'admin' }, { ...PAGE, status: 'pending' });
    expect(forAdmin.data.map(l => l.user.firstName).sort()).toEqual(['camille', 'nadia', 'outsider']);
  });

  it('lets two managers approve each other at the same time', async () => {
    const a = await createUser('nadia', 'manager');
    const b = await createUser('other', 'manager');
    await createTeam('Support', a.id, [b.id]);
    await createTeam('Ventes', b.id, [a.id]);
    const ofA = await createLeave(a.id, leave('2026-12-28', '2026-12-31'));
    const ofB = await createLeave(b.id, leave('2026-12-28', '2026-12-31'));
    // The status alternates so that every update rewrites the row
    for (let i = 0; i < 30; i++) {
      const status = i % 2 ? 'rejected' : 'approved';
      await Promise.all([
        decideLeave({ id: a.id, role: 'manager' }, ofB.id, { status }),
        decideLeave({ id: b.id, role: 'manager' }, ofA.id, { status }),
      ]);
    }
    expect(await prisma.leave.count({ where: { status: 'rejected' } })).toBe(2);
  });

  it('cancels a leave', async () => {
    const camille = await createUser('camille');
    const { id } = await createLeave(camille.id, leave('2026-12-28', '2026-12-31'));
    await cancelLeave({ id: camille.id, role: 'employee' }, id, NOW, TZ);
    expect(await prisma.leave.count()).toBe(0);
  });

  it('clips the approved days to the period and ignores the other statuses', async () => {
    const camille = await createUser('camille');
    const days = (start: string, end: string, status: 'pending' | 'approved' | 'rejected') => ({
      userId: camille.id,
      startDate: new Date(start),
      endDate: new Date(end),
      status,
    });
    await prisma.leave.createMany({
      data: [
        days('2026-09-28', '2026-10-06', 'approved'),
        days('2026-10-07', '2026-10-07', 'pending'),
        days('2026-10-08', '2026-10-08', 'rejected'),
        days('2026-10-11', '2026-10-20', 'approved'),
      ],
    });
    const result = await approvedLeaveDays([camille.id], '2026-10-05', '2026-10-11');
    expect([...result.get(camille.id)!].sort()).toEqual(['2026-10-05', '2026-10-06', '2026-10-11']);
  });

  it('lists the days off of a period: leave and public holidays, without the weekend', async () => {
    const nadia = await createUser('nadia', 'manager');
    const { id } = await createLeave(nadia.id, leave('2026-12-24', '2026-12-28'));
    await decideLeave({ id: nadia.id, role: 'manager' }, id, { status: 'approved' });
    expect(await listDaysOff(nadia.id, '2026-12-21', '2026-12-28')).toEqual([
      { day: '2026-12-24', reason: 'leave' },
      { day: '2026-12-25', reason: 'holiday' },
      { day: '2026-12-28', reason: 'leave' },
    ]);
  });

  it('corrects the overtime and the weekly average only once approved', async () => {
    const nadia = await createUser('nadia', 'manager');
    const camille = await createUser('camille');
    const team = await createTeam('Support', nadia.id, [camille.id]);
    const caller = { id: nadia.id, role: 'manager' as const };
    // W41: 5 x 7 h. W42: nothing. W43: 4 x 8 h
    const clock = (day: string, minutes: number) => {
      const clockIn = new Date(`${day}T07:00:00Z`);
      return { userId: camille.id, clockIn, clockOut: new Date(clockIn.getTime() + minutes * 60_000) };
    };
    await prisma.clock.createMany({
      data: [
        ...[5, 6, 7, 8, 9].map(d => clock(`2026-10-0${d}`, 420)),
        ...[19, 20, 21, 22].map(d => clock(`2026-10-${d}`, 480)),
      ],
    });
    const period = { from: '2026-10-05', to: '2026-10-25' };
    const options = { now: NOW, timezone: TZ, anomalyThresholdHours: 14 };
    const measure = async () => ({
      overtime: (
        await getReport(caller, period, {
          ...options,
          workdayStartMinutes: 540,
          lateToleranceMinutes: 5,
          weeklyReferenceMinutes: 2100,
        })
      ).kpis.overtimeMinutes.value,
      weekly: (await getTeamSummary(caller, team.id, period, options)).averageWeeklyMinutes,
    });

    const week = await createLeave(camille.id, leave('2026-10-12', '2026-10-16'));
    const friday = await createLeave(camille.id, leave('2026-10-23', '2026-10-23'));
    expect(await measure()).toEqual({ overtime: 0, weekly: 1340 }); // (2100 + 0 + 1920) / 3

    for (const { id } of [week, friday]) await decideLeave(caller, id, { status: 'approved' });
    expect(await measure()).toEqual({ overtime: 240, weekly: 2100 });
  });
});
