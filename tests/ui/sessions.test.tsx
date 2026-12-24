import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { db } from '../../src/data/db';
import { repo } from '../../src/data/repo';
import { applyImport, buildBackup, parseBackup, planImport } from '../../src/data/backup';
import { EntryModal } from '../../src/ui/entry/EntryModal';
import { RoutinesScreen } from '../../src/ui/routines/RoutinesScreen';
import type { Exercise, Session, WorkoutSet } from '../../src/types';

const DAY = '2026-12-20';
let bench: Exercise; let push: Exercise;
const S: Session = { id: 's', kind: 'strength', mode: 'sets' };
const C: Session = { id: 'c', kind: 'circuit', mode: 'rounds', rounds: 3 };
const w = (weightKg: number, reps: number): WorkoutSet => ({ isWarmup: false, weightKg, reps });

beforeEach(async () => {
  vi.restoreAllMocks();
  await db.delete(); await db.open();
  bench = await repo.saveExercise({ name: '벤치프레스', type: 'weight', incrementKg: 2.5, primaryMuscles: [], secondaryMuscles: [], note: '' });
  push = await repo.saveExercise({ name: '푸시업', type: 'bodyweight', incrementKg: 0, primaryMuscles: [], secondaryMuscles: [], note: '' });
});

const open = (date = DAY) => render(<EntryModal date={date} onClose={() => {}} />);
const saved = async (date = DAY) => (await repo.getEntry(date))!;
const save = (p: Partial<Parameters<typeof repo.saveEntry>[0]>) => repo.saveEntry({ date: DAY, routineId: null, isDeload: false, memo: '', exercises: [], ...p });
const addSession = async (kind: string) => fireEvent.change(await screen.findByLabelText('세션 추가'), { target: { value: kind } });
const pick = async (name: string, session = '1. 운동') => {
  const s = within(await screen.findByRole('region', { name: session }));
  fireEvent.change(s.getByLabelText('운동 추가'), { target: { value: name } });
  fireEvent.click(await s.findByRole('option', { name }));
  return screen.findByRole('group', { name: `${name} 추가` });
};
const strengthDay = (sets = [w(80, 8), w(80, 7)]) => save({ sessions: [S, C], exercises: [
  { exerciseId: bench.id, sessionId: 's', order: 0, sets },
  { exerciseId: push.id, sessionId: 'c', order: 1, sets: Array(3).fill({ isWarmup: false, reps: 12 }) },
] });

test('세션을 추가하고 운동을 넣으면 그 세션에 라운드 수만큼 저장된다', async () => {
  open();
  await addSession('circuit');
  const g = await pick('푸시업', '2. 서킷');
  expect(within(g).queryByLabelText('세트 수')).toBeNull();
  fireEvent.change(within(g).getByLabelText('횟수'), { target: { value: '12' } });
  fireEvent.click(within(g).getByRole('button', { name: '추가' }));
  fireEvent.change(await screen.findByLabelText('2. 서킷 라운드 수'), { target: { value: '5' } });
  await waitFor(async () => {
    const e = await saved();
    expect(e.sessions).toMatchObject([{ kind: 'general' }, { kind: 'circuit', mode: 'rounds', rounds: 5 }]);
    expect(e.exercises).toHaveLength(1);
    expect(e.exercises[0]).toMatchObject({ sessionId: e.sessions![1].id });
    expect(e.exercises[0].sets.map((s) => s.reps)).toEqual([12, 12, 12, 12, 12]);
  });
});

test('라운드 줄의 값을 고치면 모든 라운드가 바뀌고, 세트별로 바꾸면 펼쳐진다', async () => {
  await strengthDay();
  open();
  fireEvent.change(await screen.findByLabelText('푸시업 횟수'), { target: { value: '15' } });
  fireEvent.click(within(screen.getByRole('radiogroup', { name: '2. 서킷 입력 방식' })).getByRole('radio', { name: '세트별' }));
  fireEvent.click(await screen.findByRole('button', { name: /푸시업 펼치기/ }));
  expect(await screen.findByLabelText('3세트 횟수')).toHaveValue('15');
  await waitFor(async () => {
    const e = await saved();
    expect(e.sessions![1].mode).toBe('sets');
    expect(e.exercises[1].sets.map((s) => s.reps)).toEqual([15, 15, 15]);
  });
});

test('무게가 다르면 라운드로 바꾸기 전에 확인하고, 취소하면 그대로다', async () => {
  await strengthDay([w(80, 8), w(75, 7)]);
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  open();
  const seg = await screen.findByRole('radiogroup', { name: '1. 스트렝스 입력 방식' });
  fireEvent.click(within(seg).getByRole('radio', { name: '라운드' }));
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText('2세트 횟수')).toHaveValue('7');
  confirm.mockReturnValue(true);
  fireEvent.click(within(seg).getByRole('radio', { name: '라운드' }));
  await waitFor(async () => {
    const e = await saved();
    expect(e.sessions![0]).toMatchObject({ mode: 'rounds', rounds: 2 });
    expect(e.exercises[0].sets).toEqual([w(80, 8), w(80, 7)]);
  });
});

test('운동을 라운드 세션으로 옮기면 확인 후 라운드 수에 맞춘다', async () => {
  await strengthDay([w(80, 8), w(75, 7)]);
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  open();
  fireEvent.change(await screen.findByLabelText('벤치프레스 세션'), { target: { value: 'c' } });
  expect(confirm).toHaveBeenCalled();
  expect(screen.getByLabelText('벤치프레스 세션')).toHaveValue('s');
  confirm.mockReturnValue(true);
  fireEvent.change(screen.getByLabelText('벤치프레스 세션'), { target: { value: 'c' } });
  await waitFor(async () => {
    const b = (await saved()).exercises.find((x) => x.exerciseId === bench.id)!;
    expect(b.sessionId).toBe('c');
    expect(b.sets).toEqual([w(80, 8), w(80, 7), w(80, 7)]);
  });
});

test('같은 운동이 이미 있는 세션으로는 옮길 수 없다', async () => {
  await save({ sessions: [S, C], exercises: [
    { exerciseId: bench.id, sessionId: 's', order: 0, sets: [w(80, 8)] }, { exerciseId: bench.id, sessionId: 'c', order: 1, sets: Array(3).fill(w(40, 15)) }] });
  open();
  const sel = await screen.findByLabelText('벤치프레스 세션');
  expect(within(sel).getByRole('option', { name: '2. 서킷' })).toBeDisabled();
});

test('세션 빼기는 확인을 받고 운동도 함께 뺀다. 마지막 세션까지 빼면 빈 기본 세션이 남는다', async () => {
  await strengthDay();
  await save({ ...(await saved()), memo: '메모' });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  open();
  fireEvent.click(await screen.findByRole('button', { name: '1. 스트렝스 세션 빼기' }));
  expect(screen.getByLabelText('1세트 무게')).toBeInTheDocument();
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByRole('button', { name: '1. 스트렝스 세션 빼기' }));
  fireEvent.click(await screen.findByRole('button', { name: '1. 서킷 세션 빼기' }));
  await waitFor(async () => {
    const e = await saved();
    expect(e.exercises).toEqual([]);
    expect(e.sessions).toBeUndefined();
  });
  expect(screen.getByRole('region', { name: '1. 운동' })).toBeInTheDocument();
});

test('세션 순서를 바꾸면 운동 저장 순서도 따라간다', async () => {
  await strengthDay();
  open();
  fireEvent.click(await screen.findByRole('button', { name: '1. 스트렝스 세션 아래로' }));
  await waitFor(async () => {
    const e = await saved();
    expect(e.sessions!.map((s) => s.id)).toEqual(['c', 's']);
    expect(e.exercises.map((b) => [b.exerciseId, b.order])).toEqual([[push.id, 0], [bench.id, 1]]);
  });
  expect(screen.getByLabelText('1세트 무게')).toHaveValue('80');
});

test('메트콘 결과를 적으면 저장되고 다음번에 지난번으로 보인다', async () => {
  const M: Session = { id: 'm', kind: 'metcon', mode: 'rounds', rounds: 5 };
  const r = await repo.saveRoutine({ name: '메트콘 날', kind: 'workout', intensity: null, order: 0, sessions: [M],
    items: [{ exerciseId: push.id, sessionId: 'm', order: 0, targetRepsMin: 8, targetRepsMax: 10 }] });
  const first = open('2026-12-10');
  fireEvent.change(await screen.findByLabelText('1. 메트콘 결과 분'), { target: { value: '12' } });
  fireEvent.change(screen.getByLabelText('1. 메트콘 결과 초'), { target: { value: '30' } });
  await waitFor(async () => expect((await saved('2026-12-10')).sessions![0].result?.durationSec).toBe(750));
  first.unmount();
  open();
  expect(await screen.findByText('지난번: 5라운드 · 12:30')).toBeInTheDocument();
  expect(screen.getByLabelText('1. 메트콘 결과 분')).toHaveValue('');
  expect(screen.getByLabelText('루틴')).toHaveValue(r.id);
});

test('운동 없이 세션만 있는 일지도 다시 열린다', async () => {
  await save({ sessions: [S] });
  open();
  expect(await screen.findByRole('heading', { name: '1. 스트렝스' })).toBeInTheDocument();
});

test('없는 세션을 가리키는 운동은 기본 세션에 보인다', async () => {
  await save({ sessions: [S], exercises: [{ exerciseId: bench.id, sessionId: 'gone', order: 0, sets: [w(80, 8)] }] });
  open();
  expect(within(await screen.findByRole('region', { name: '1. 운동' })).getByLabelText('1세트 무게')).toHaveValue('80');
});

test('디로드 중 루틴을 덮어써도 줄인 라운드 수와 메트콘 결과는 남지 않는다', async () => {
  const M: Session = { id: 'm', kind: 'metcon', mode: 'rounds', rounds: 6 };
  const r = await repo.saveRoutine({ name: 'R', kind: 'workout', intensity: null, order: 0, sessions: [M],
    items: [{ exerciseId: push.id, sessionId: 'm', order: 0, targetRepsMin: 8, targetRepsMax: 10 }] });
  await save({ routineId: r.id, isDeload: true, sessions: [{ ...M, rounds: 3, result: { durationSec: 60 } }],
    exercises: [{ exerciseId: push.id, sessionId: 'm', order: 0, sets: Array(3).fill({ isWarmup: false, reps: 10 }) }] });
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  open();
  fireEvent.click(await screen.findByRole('button', { name: '⭐ 루틴 등록' }));
  fireEvent.click(await screen.findByRole('button', { name: '"R" 덮어쓰기' }));
  await waitFor(async () => {
    const x = (await repo.listRoutines())[0];
    expect(x.updatedAt).toBeGreaterThan(r.updatedAt);
    expect(x.sessions).toEqual([M]);
    expect(x.items[0].sessionId).toBe('m');
  });
});

test('루틴 편집에서 세션을 만들고 같은 운동을 두 세션에 넣는다', async () => {
  await repo.saveRoutine({ name: 'R', kind: 'workout', intensity: null, order: 0, items: [{ exerciseId: bench.id, order: 0, targetRepsMin: 6, targetRepsMax: 8 }] });
  render(<RoutinesScreen />);
  fireEvent.click(await screen.findByRole('button', { name: 'R 편집' }));
  await addSession('circuit');
  const circuit = await screen.findByRole('region', { name: '2. 서킷' });
  fireEvent.change(within(circuit).getByLabelText('운동 추가'), { target: { value: '벤치프레스' } });
  fireEvent.click(await within(circuit).findByRole('option', { name: '벤치프레스' }));
  expect(within(circuit).getByText('벤치프레스')).toBeInTheDocument();
  expect(within(circuit).queryByLabelText('벤치프레스 목표 최소')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '루틴 저장' }));
  await waitFor(async () => {
    const r = (await repo.listRoutines())[0];
    expect(r.sessions).toMatchObject([{ kind: 'general' }, { kind: 'circuit', mode: 'rounds', rounds: 3 }]);
    expect(r.items.map((i) => i.sessionId)).toEqual(['base', r.sessions![1].id]);
    expect(r.items[0]).toMatchObject({ targetRepsMin: 6, targetRepsMax: 8 });
  });
});

test('백업을 내보내고 새 기기에서 가져와도 세션이 그대로다', async () => {
  await strengthDay();
  const text = JSON.stringify(await buildBackup());
  await db.delete(); await db.open();
  await applyImport(await planImport(parseBackup(text)), 'keep');
  const e = await saved();
  expect(e.sessions).toEqual([S, C]);
  expect(e.exercises.map((b) => b.sessionId)).toEqual(['s', 'c']);
});

describe('검토에서 찾은 문제', () => {
  test('같은 운동이 두 번 든 일지에서 하나를 고쳐도 다른 세트가 사라지지 않는다', async () => {
    await save({ exercises: [{ exerciseId: bench.id, order: 0, sets: [w(80, 8)] }, { exerciseId: bench.id, order: 1, sets: [w(60, 12), w(60, 11)] }] });
    open();
    fireEvent.change(await screen.findByLabelText('1세트 무게'), { target: { value: '85' } });
    await waitFor(async () => expect((await saved()).exercises.flatMap((b) => b.sets)).toEqual([w(85, 8), w(60, 12), w(60, 11)]));
  });

  test('추가할 값을 적는 중에 다른 운동을 펼쳐도 값이 그대로다', async () => {
    const row = await repo.saveExercise({ name: '로우', type: 'weight', incrementKg: 2.5, primaryMuscles: [], secondaryMuscles: [], note: '' });
    const U: Session = { id: 'u', kind: 'warmup', mode: 'sets' };
    await repo.saveEntry({ date: '2026-12-10', routineId: null, isDeload: false, memo: '', exercises: [{ exerciseId: row.id, order: 0, sets: [w(40, 8)] }] });
    await save({ sessions: [S, U], exercises: [{ exerciseId: bench.id, sessionId: 's', order: 0, sets: [w(80, 8)] }, { exerciseId: push.id, sessionId: 'u', order: 1, sets: [{ isWarmup: false, reps: 5 }] }] });
    open();
    const g = await pick('로우', '1. 스트렝스');
    fireEvent.change(within(g).getByLabelText('무게'), { target: { value: '55' } });
    fireEvent.click(screen.getByRole('button', { name: /푸시업 펼치기/ }));
    expect(within(g).getByLabelText('무게')).toHaveValue('55');
  });

  test('운동을 다른 세션으로 옮겨 루틴을 덮어써도 목표 범위가 유지된다', async () => {
    const U: Session = { id: 'u', kind: 'superset', mode: 'sets' };
    const r = await repo.saveRoutine({ name: 'R', kind: 'workout', intensity: null, order: 0, sessions: [S, U],
      items: [{ exerciseId: bench.id, sessionId: 's', order: 0, targetRepsMin: 3, targetRepsMax: 5 }] });
    await save({ routineId: r.id, sessions: [S, U], exercises: [{ exerciseId: bench.id, sessionId: 'u', order: 0, sets: [w(80, 4)] }] });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    open();
    fireEvent.click(await screen.findByRole('button', { name: '⭐ 루틴 등록' }));
    fireEvent.click(await screen.findByRole('button', { name: '"R" 덮어쓰기' }));
    await waitFor(async () => expect((await repo.listRoutines())[0].items[0]).toMatchObject({ sessionId: 'u', targetRepsMin: 3, targetRepsMax: 5 }));
  });

  test('20라운드 넘게 한 운동도 한 줄 추가를 할 수 있다', async () => {
    await repo.saveEntry({ date: '2026-12-10', routineId: null, isDeload: false, memo: '', sessions: [{ ...C, rounds: 25 }],
      exercises: [{ exerciseId: push.id, sessionId: 'c', order: 0, sets: Array(25).fill({ isWarmup: false, reps: 5 }) }] });
    open();
    const g = await pick('푸시업');
    expect(within(g).getByLabelText('세트 수')).toHaveValue('20');
    expect(within(g).getByRole('button', { name: '추가' })).toBeEnabled();
  });

  test('보이지 않는 목표 칸 때문에 루틴 저장이 막히지 않는다', async () => {
    await repo.saveRoutine({ name: 'R', kind: 'workout', intensity: null, order: 0, sessions: [S, C],
      items: [{ exerciseId: bench.id, sessionId: 's', order: 0, targetRepsMin: 6, targetRepsMax: 8 }] });
    render(<RoutinesScreen />);
    fireEvent.click(await screen.findByRole('button', { name: 'R 편집' }));
    fireEvent.change(await screen.findByLabelText('벤치프레스 목표 최대'), { target: { value: '12.5' } });
    fireEvent.change(screen.getByLabelText('벤치프레스 세션'), { target: { value: 'c' } });
    fireEvent.click(screen.getByRole('button', { name: '루틴 저장' }));
    await waitFor(async () => expect((await repo.listRoutines())[0].items[0]).toMatchObject({ sessionId: 'c', targetRepsMin: 8, targetRepsMax: 10 }));
  });
});

describe('기본 세션', () => {
  test('새 날은 운동 세션 하나로 시작하고, 그것만 쓰면 세션 없이 저장된다', async () => {
    open();
    const g = await pick('벤치프레스');
    fireEvent.change(within(g).getByLabelText('무게'), { target: { value: '80' } });
    fireEvent.change(within(g).getByLabelText('횟수'), { target: { value: '8' } });
    fireEvent.click(within(g).getByRole('button', { name: '추가' }));
    await waitFor(async () => {
      const e = await saved();
      expect(e.sessions).toBeUndefined();
      expect(e.exercises).toEqual([{ exerciseId: bench.id, order: 0, sets: [w(80, 8), w(80, 8), w(80, 8)] }]);
    });
  });
  test('종류를 바꾸면 값을 잃지 않을 때 입력 방식도 바뀐다', async () => {
    await save({ exercises: [{ exerciseId: bench.id, order: 0, sets: [w(80, 8), w(80, 6)] }] });
    open();
    fireEvent.change(await screen.findByLabelText('1. 운동 종류'), { target: { value: 'circuit' } });
    await waitFor(async () => {
      const e = await saved();
      expect(e.sessions).toMatchObject([{ kind: 'circuit', mode: 'rounds', rounds: 2 }]);
      expect(e.exercises[0].sets).toEqual([w(80, 8), w(80, 6)]);
    });
  });
  test('무게가 다르면 종류만 바뀌고 세트는 그대로다', async () => {
    await save({ exercises: [{ exerciseId: bench.id, order: 0, sets: [w(80, 8), w(70, 8)] }] });
    open();
    fireEvent.change(await screen.findByLabelText('1. 운동 종류'), { target: { value: 'circuit' } });
    await waitFor(async () => expect((await saved()).sessions).toMatchObject([{ kind: 'circuit', mode: 'sets' }]));
    expect((await saved()).exercises[0].sets).toEqual([w(80, 8), w(70, 8)]);
  });
});

describe('라운드마다 다른 횟수 (21-15-9)', () => {
  const M: Session = { id: 'm', kind: 'metcon', mode: 'rounds', rounds: 3 };
  const reps = (...n: (number | undefined)[]): WorkoutSet[] => n.map((r) => ({ isWarmup: false, reps: r }));
  const benchReps = (...n: number[]) => n.map((r) => w(43, r));
  const metcon = (b: WorkoutSet[], p: WorkoutSet[]) => save({ sessions: [M], exercises: [
    { exerciseId: bench.id, sessionId: 'm', order: 0, sets: b }, { exerciseId: push.id, sessionId: 'm', order: 1, sets: p }] });
  const sets = async (i: number) => (await saved()).exercises[i].sets.map((s) => s.reps);
  const fill = (label: string, vs: string[]) => vs.forEach((v, i) => fireEvent.change(screen.getByLabelText(`${label} ${i + 1}라운드`), { target: { value: v } }));

  test('세션 공통 횟수를 적으면 모든 운동에 들어가고, 새로 넣는 운동도 따른다', async () => {
    await save({ sessions: [M], exercises: [{ exerciseId: bench.id, sessionId: 'm', order: 0, sets: [w(43, undefined as never)] }] });
    open();
    fireEvent.click(await screen.findByRole('button', { name: '1. 메트콘 라운드마다 다르게' }));
    fill('1. 메트콘 공통 횟수', ['21', '15', '9']);
    const g = await pick('푸시업', '1. 메트콘');
    expect(within(g).getByText('21-15-9회')).toBeInTheDocument();
    fireEvent.click(within(g).getByRole('button', { name: '추가' }));
    await waitFor(async () => {
      expect((await saved()).sessions![0].reps).toEqual([21, 15, 9]);
      expect(await sets(0)).toEqual([21, 15, 9]);
      expect(await sets(1)).toEqual([21, 15, 9]);
    });
    expect((await saved()).exercises[0].sets.map((s) => s.weightKg)).toEqual([43, 43, 43]);
  });

  test('운동마다 횟수가 다르면 물어보고, 취소하면 각자 횟수를 지킨다', async () => {
    await metcon(benchReps(10, 10, 10), reps(20, 20, 20));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    open();
    fireEvent.click(await screen.findByRole('button', { name: '1. 메트콘 라운드마다 다르게' }));
    expect(confirm).toHaveBeenCalledTimes(1);
    fill('1. 메트콘 공통 횟수', ['21', '15', '9']);
    await waitFor(async () => expect(await sets(0)).toEqual([21, 15, 9]));
    expect(await sets(1)).toEqual([20, 20, 20]);
    expect(screen.getByLabelText('푸시업 횟수')).toHaveValue('20');
  });

  test('한 운동만 라운드마다 다르게 적고, 다시 같게 할 수 있다', async () => {
    await metcon(benchReps(21, 21, 21), reps(10, 10, 10));
    open();
    fireEvent.click(await screen.findByRole('button', { name: '벤치프레스' }));
    fireEvent.click(screen.getByRole('button', { name: '라운드마다 다르게' }));
    fill('벤치프레스', ['21', '15', '9']);
    await waitFor(async () => expect(await sets(0)).toEqual([21, 15, 9]));
    expect(await sets(1)).toEqual([10, 10, 10]);
    fireEvent.click(screen.getByRole('button', { name: '모든 라운드 같게' }));
    await waitFor(async () => expect(await sets(0)).toEqual([21, 21, 21]));
  });

  test('공통 횟수에서 한 운동만 따로 뺐다가 다시 따르게 한다', async () => {
    await metcon(benchReps(10, 10, 10), reps(10, 10, 10));
    open();
    fireEvent.click(await screen.findByRole('button', { name: '1. 메트콘 라운드마다 다르게' }));
    fireEvent.click(screen.getByRole('button', { name: '푸시업' }));
    fireEvent.click(screen.getByRole('button', { name: '이 운동만 따로' }));
    fill('1. 메트콘 공통 횟수', ['21', '15', '9']);
    await waitFor(async () => expect(await sets(0)).toEqual([21, 15, 9]));
    expect(await sets(1)).toEqual([10, 10, 10]);
    fireEvent.click(screen.getByRole('button', { name: '공통 횟수 따르기' }));
    await waitFor(async () => expect(await sets(1)).toEqual([21, 15, 9]));
    expect((await saved()).exercises[1].ownReps).toBeUndefined();
  });

  test('라운드 수를 "15"로 적는 중간에 "1"이 되어도 뒤 라운드 횟수가 남는다', async () => {
    await metcon(benchReps(21, 15, 9), reps(10, 10, 10));
    open();
    const n = await screen.findByLabelText('1. 메트콘 라운드 수');
    fireEvent.focus(n);
    fireEvent.change(n, { target: { value: '1' } });
    fireEvent.change(n, { target: { value: '15' } });
    fireEvent.change(n, { target: { value: '4' } });
    fireEvent.blur(n);
    await waitFor(async () => expect(await sets(0)).toEqual([21, 15, 9, 9]));
  });

  test('공통 횟수를 끄거나 세트별로 바꿔도 적은 횟수는 남는다', async () => {
    await save({ sessions: [{ ...M, reps: [21, 15, 9] }], exercises: [{ exerciseId: bench.id, sessionId: 'm', order: 0, sets: benchReps(21, 15, 9) }] });
    open();
    fireEvent.click(await screen.findByRole('radio', { name: '세트별' }));
    await waitFor(async () => expect((await saved()).sessions![0]).toEqual({ id: 'm', kind: 'metcon', mode: 'sets' }));
    expect(await sets(0)).toEqual([21, 15, 9]);
  });

  test('루틴에 공통 횟수와 따로 적는 운동이 저장된다', async () => {
    await save({ sessions: [{ ...M, reps: [21, 15, 9] }], exercises: [
      { exerciseId: bench.id, sessionId: 'm', order: 0, sets: benchReps(21, 15, 9) },
      { exerciseId: push.id, sessionId: 'm', order: 1, ownReps: true, sets: reps(10, 10, 10) }] });
    open();
    fireEvent.click(await screen.findByRole('button', { name: '⭐ 루틴 등록' }));
    fireEvent.change(await screen.findByLabelText('새 루틴 이름'), { target: { value: 'Fran' } });
    fireEvent.click(screen.getByRole('button', { name: '새 루틴으로 저장' }));
    await waitFor(async () => {
      const r = (await repo.listRoutines())[0];
      expect(r.sessions).toEqual([{ ...M, reps: [21, 15, 9] }]);
      expect(r.items.map((i) => !!i.ownReps)).toEqual([false, true]);
    });
  });
});

describe('새 구조 검토에서 찾은 문제', () => {
  const M: Session = { id: 'm', kind: 'metcon', mode: 'rounds', rounds: 2 };

  test('종류를 바꿨다가 되돌리면 입력 방식과 저장 모양도 돌아온다', async () => {
    await save({ exercises: [{ exerciseId: bench.id, order: 0, sets: [w(80, 8), w(80, 8)] }] });
    open();
    fireEvent.change(await screen.findByLabelText('1. 운동 종류'), { target: { value: 'metcon' } });
    fireEvent.change(await screen.findByLabelText('1. 메트콘 종류'), { target: { value: 'general' } });
    expect(await screen.findByLabelText('2세트 무게')).toHaveValue('80');
    await waitFor(async () => {
      const e = await saved();
      expect(e.sessions).toBeUndefined();
      expect(e.exercises).toEqual([{ exerciseId: bench.id, order: 0, sets: [w(80, 8), w(80, 8)] }]);
    });
  });

  test('초로 적은 운동은 공통 횟수를 켜도 시간이 남는다', async () => {
    const sets = [{ isWarmup: false, durationSec: 30 }, { isWarmup: false, durationSec: 30 }];
    await save({ sessions: [M], exercises: [{ exerciseId: push.id, sessionId: 'm', order: 0, sets }] });
    open();
    fireEvent.click(await screen.findByRole('button', { name: '1. 메트콘 라운드마다 다르게' }));
    fireEvent.change(screen.getByLabelText('1. 메트콘 공통 횟수 1라운드'), { target: { value: '21' } });
    await waitFor(async () => expect((await saved()).sessions![0].reps).toEqual([21, null]));
    expect((await saved()).exercises[0]).toMatchObject({ ownReps: true, sets });
  });

  test('라운드 세션에 같은 운동이 두 번 들어 있어도 고칠 때 세트가 사라지지 않는다', async () => {
    await save({ sessions: [M], exercises: [
      { exerciseId: bench.id, sessionId: 'm', order: 0, sets: [w(40, 10), w(40, 10)] }, { exerciseId: bench.id, sessionId: 'm', order: 1, sets: [w(60, 5), w(60, 5)] }] });
    open();
    fireEvent.change(await screen.findByLabelText('1세트 무게'), { target: { value: '45' } });
    await waitFor(async () => expect((await saved()).exercises.flatMap((b) => b.sets)).toEqual([w(45, 10), w(40, 10), w(60, 5), w(60, 5)]));
  });

  test('운동 없는 메트콘도 결과를 적었으면 빼기 전에 묻는다', async () => {
    await save({ sessions: [S, { ...M, result: { durationSec: 300 } }] });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    open();
    fireEvent.click(await screen.findByRole('button', { name: '2. 메트콘 세션 빼기' }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('2. 메트콘 결과 분')).toHaveValue('5');
  });

  test('디로드 날 공통 횟수를 켜고 루틴을 덮어써도 라운드 수와 길이가 맞는다', async () => {
    const full: Session = { id: 'c', kind: 'circuit', mode: 'rounds', rounds: 4 };
    const r = await repo.saveRoutine({ name: 'R', kind: 'workout', intensity: null, order: 0, sessions: [full],
      items: [{ exerciseId: push.id, sessionId: 'c', order: 0, targetRepsMin: 8, targetRepsMax: 10 }] });
    await save({ routineId: r.id, isDeload: true, sessions: [{ ...full, rounds: 2, reps: [10, 8] }],
      exercises: [{ exerciseId: push.id, sessionId: 'c', order: 0, sets: [{ isWarmup: false, reps: 10 }, { isWarmup: false, reps: 8 }] }] });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    open();
    fireEvent.click(await screen.findByRole('button', { name: '⭐ 루틴 등록' }));
    fireEvent.click(await screen.findByRole('button', { name: '"R" 덮어쓰기' }));
    await waitFor(async () => expect((await repo.listRoutines())[0].sessions).toEqual([{ ...full, reps: [10, 8, 8, 8] }]));
  });

  test('루틴에서 종류를 서킷으로 바꾸면 라운드로 바뀐다', async () => {
    await repo.saveRoutine({ name: 'R', kind: 'workout', intensity: null, order: 0, items: [{ exerciseId: bench.id, order: 0, targetRepsMin: 6, targetRepsMax: 8 }] });
    render(<RoutinesScreen />);
    fireEvent.click(await screen.findByRole('button', { name: 'R 편집' }));
    fireEvent.change(await screen.findByLabelText('1. 운동 종류'), { target: { value: 'circuit' } });
    fireEvent.click(screen.getByRole('button', { name: '루틴 저장' }));
    await waitFor(async () => expect((await repo.listRoutines())[0].sessions).toMatchObject([{ kind: 'circuit', mode: 'rounds', rounds: 3 }]));
  });
});
