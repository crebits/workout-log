import { db } from '../../src/data/db';
import { applyImport, buildBackup, parseBackup, planImport } from '../../src/data/backup';
import { repo, type PlannedRoutine } from '../../src/data/repo';
import { computeStatus } from '../../src/workout/status';
import { settings } from '../fixtures';

beforeEach(async () => { await db.delete(); await db.open(); });
const names = async () => (await repo.listRoutines()).map((r) => r.name);
const addEx = (name: string) => repo.saveExercise({ name, type: 'weight', incrementKg: 2.5, primaryMuscles: [], secondaryMuscles: [], note: '' });
const at = { order: 0, targetRepsMin: 5, targetRepsMax: 6 };
const plan = (exercise: PlannedRoutine['items'][0]['exercise']): PlannedRoutine[] => [
  { name: '새 A', kind: 'workout', intensity: 'heavy', items: [{ ...at, exercise, targetSets: 4, startReps: 5 }] },
  { name: '휴식', kind: 'rest', intensity: null, items: [] },
];
async function seed() {
  const bench = await addEx('벤치프레스');
  await repo.saveRoutine({ name: 'A', kind: 'workout', intensity: null, order: 0, items: [{ ...at, exerciseId: bench.id }] });
  await repo.saveRoutine({ name: 'B', kind: 'workout', intensity: null, order: 1, items: [] });
  return bench;
}

test('대신 쓰기: 지금 순환을 함께 보관하고 새 순환을 시작한다. 이전 순환으로 한 번에 돌아간다', async () => {
  const bench = await seed();
  await repo.registerPlan(plan(bench.id), 'replace');
  expect(await names()).toEqual(['새 A', '휴식']);
  const all = await repo.listRoutines({ includeDeleted: true });
  const old = all.filter((r) => r.archivedAt);
  expect(new Set(old.map((r) => r.archivedAt)).size).toBe(1);
  const entry = await repo.saveEntry({ date: '2027-01-01', routineId: old.find((r) => r.name === 'A')!.id, isDeload: false, memo: '', exercises: [] });
  expect(computeStatus(all, [entry], '2027-01-02', settings()).nextRoutineId).toBe((await repo.listRoutines())[0].id);
  await repo.restoreCycle(old[0].archivedAt!);
  expect(await names()).toEqual(['A', 'B']);
  await repo.restoreRoutine((await repo.listRoutines({ includeDeleted: true })).find((r) => r.name === '새 A')!.id);
  expect(await names()).toEqual(['A', 'B', '새 A']);
});

test('덧붙이기: 지금 순환 뒤에 붙고, 새 운동은 같은 이름이 있으면 그것을 쓴다', async () => {
  const bench = await seed();
  const both = [...plan({ name: ' 벤치프레스 ', type: 'weight', primaryMuscles: [] }), ...plan({ name: '박스 점프', type: 'bodyweight', primaryMuscles: ['하체'] }), ...plan({ name: '박스 점프', type: 'bodyweight', primaryMuscles: ['하체'] })];
  await repo.registerPlan(both, 'append');
  expect(await names()).toEqual(['A', 'B', '새 A', '휴식', '새 A', '휴식', '새 A', '휴식']);
  const rs = await repo.listRoutines();
  expect(rs[2].items[0]).toEqual({ ...at, exerciseId: bench.id, targetSets: 4, startReps: 5 });
  expect(rs[4].items[0].exerciseId).toBe(rs[6].items[0].exerciseId);
  expect((await repo.listExercises()).map((e) => e.name).sort()).toEqual(['박스 점프', '벤치프레스']);
});

test('중간에 실패하면 운동도 루틴도 보관도 그대로다', async () => {
  const bench = await seed();
  const extra = await addEx('지울 운동');
  await repo.deleteExercise(extra.id);
  await expect(repo.registerPlan([...plan({ name: '새 운동', type: 'weight', primaryMuscles: [] }), ...plan(bench.id), ...plan(extra.id)], 'replace')).rejects.toThrow();
  expect(await names()).toEqual(['A', 'B']);
  expect((await repo.listExercises()).map((e) => e.name)).toEqual(['벤치프레스']);
});

test('백업: 보관한 루틴은 보관한 채로 들어오고, 같은 이름의 지금 루틴과 합쳐지지 않는다', async () => {
  const bench = await seed();
  await repo.registerPlan(plan(bench.id), 'replace');
  const text = JSON.stringify(await buildBackup());
  await db.delete(); await db.open();
  await repo.saveRoutine({ name: 'A', kind: 'workout', intensity: null, order: 0, items: [] });
  await applyImport(await planImport(parseBackup(text)), 'keep');
  expect(await names()).toEqual(['A', '새 A', '휴식']);
  const old = (await repo.listRoutines({ includeDeleted: true })).filter((r) => r.archivedAt);
  expect(old.map((r) => [r.name, r.order])).toEqual([['A', 0], ['B', 1]]);
});

test('세는 방식을 바꾸면 추천한 시작 값도 새 단위로 바뀐다', async () => {
  const bench = await seed();
  await repo.registerPlan([{ ...plan(bench.id)[0], items: [{ ...at, exercise: bench.id, startReps: 5, startWeightKg: 70 }] }], 'replace');
  await repo.changeMeasure(bench.id, 'seconds');
  const i = (await repo.listRoutines())[0].items[0];
  expect(i).toMatchObject({ targetRepsMin: 30, startReps: 30 });
  expect(i.startWeightKg).toBeUndefined();
});

test('백업: 옛 순환이 그대로인 기기에 가져와도 새 루틴과 휴식이 빠지지 않는다', async () => {
  const bench = await seed();
  await repo.saveRoutine({ name: '휴식', kind: 'rest', intensity: null, order: 2, items: [] });
  const before = JSON.stringify(await buildBackup());
  await repo.registerPlan([{ ...plan(bench.id)[0], name: 'A' }, ...plan(bench.id)], 'replace');
  const mine = (await repo.listRoutines())[0].id;
  await repo.saveEntry({ date: '2027-01-01', routineId: mine, isDeload: false, memo: '', exercises: [] });
  const after = JSON.stringify(await buildBackup());
  await db.delete(); await db.open();
  await applyImport(await planImport(parseBackup(before)), 'keep');
  await applyImport(await planImport(parseBackup(after)), 'keep');
  expect(await names()).toEqual(['A', '새 A', '휴식']);
  expect((await repo.getEntry('2027-01-01'))?.routineId).toBe(mine);
});
