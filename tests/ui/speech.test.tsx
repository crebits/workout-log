import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { db } from '../../src/data/db';
import { repo } from '../../src/data/repo';
import { EntryModal } from '../../src/ui/entry/EntryModal';
import type { Exercise, Session, WorkoutSet } from '../../src/types';

const DAY = '2026-12-20';
let bench: Exercise; let push: Exercise; let squat: Exercise;
const w = (weightKg: number, reps: number, isWarmup = false): WorkoutSet => ({ isWarmup, weightKg, reps });
const make = (name: string, type: Exercise['type']) => repo.saveExercise({ name, type, incrementKg: 2.5, primaryMuscles: [], secondaryMuscles: [], note: '' });

beforeEach(async () => {
  vi.restoreAllMocks();
  await db.delete(); await db.open();
  bench = await make('벤치프레스', 'weight'); push = await make('푸시업', 'bodyweight'); squat = await make('바벨 스쿼트', 'weight');
});
const onClose = vi.fn();
const open = () => render(<EntryModal date={DAY} onClose={onClose} />);
const saved = async () => (await repo.getEntry(DAY))!;
const save = (p: Partial<Parameters<typeof repo.saveEntry>[0]>) => repo.saveEntry({ date: DAY, routineId: null, isDeload: false, memo: '', exercises: [], ...p });
const say = async (text: string, session = '1. 운동') => {
  const s = within(await screen.findByRole('region', { name: session }));
  fireEvent.change(s.getByLabelText('운동 추가'), { target: { value: text } });
  return within(await s.findByRole('group', { name: '알아들은 내용' }));
};
const addAll = () => fireEvent.click(screen.getByRole('button', { name: '모두 추가' }));

test('말한 글은 확인하고 추가해야 저장된다', async () => {
  open();
  const g = await say('벤치 60에 8회 3세트');
  expect(g.getByText('60kg × 8,8,8')).toBeInTheDocument();
  await new Promise((r) => setTimeout(r, 400));
  expect(await repo.getEntry(DAY)).toBeUndefined();
  addAll();
  await waitFor(async () => expect((await saved()).exercises).toEqual([{ exerciseId: bench.id, order: 0, sets: [w(60, 8), w(60, 8), w(60, 8)] }]));
  expect(screen.getByLabelText('운동 추가')).toHaveValue('');
  expect(screen.queryByRole('group', { name: '알아들은 내용' })).toBeNull();
});

test('서킷을 말하면 새 세션이 생기고 라운드 수가 들어간다', async () => {
  open();
  const g = await say('서킷에 푸시업 12회 스쿼트 60에 20회 5라운드');
  expect(g.getByText('2. 서킷 (새 세션) · 5라운드')).toBeInTheDocument();
  addAll();
  expect(await screen.findByLabelText('2. 서킷 라운드 수')).toHaveValue('5');
  await waitFor(async () => {
    const e = await saved();
    expect(e.sessions).toMatchObject([{ id: 'base' }, { kind: 'circuit', rounds: 5 }]);
    expect(e.exercises.map((b) => [b.exerciseId, b.sessionId, b.sets.length])).toEqual([[push.id, e.sessions![1].id, 5], [squat.id, e.sessions![1].id, 5]]);
  });
});

test('루틴이 채운 운동은 말한 값으로 바뀌고 루틴은 그대로다', async () => {
  const r = await repo.saveRoutine({ name: 'R', kind: 'workout', intensity: null, order: 0, items: [{ exerciseId: bench.id, order: 0, targetRepsMin: 8, targetRepsMax: 10 }] });
  await repo.saveEntry({ date: '2026-12-15', routineId: r.id, isDeload: false, memo: '', exercises: [{ exerciseId: bench.id, order: 0, sets: [w(60, 10), w(60, 8), w(60, 8)] }] });
  const before = JSON.stringify(await repo.listRoutines());
  open();
  const g = await say('벤치 65키로');
  expect(g.getByText('65kg × 10,8,8')).toBeInTheDocument();
  expect(g.getByText('지금: 60kg × 10,8,8')).toBeInTheDocument();
  expect(g.getByText('세트 수·횟수: 지금 값')).toBeInTheDocument();
  addAll();
  await waitFor(async () => expect((await saved()).exercises[0].sets).toEqual([w(65, 10), w(65, 8), w(65, 8)]));
  expect((await saved()).routineId).toBe(r.id);
  expect(JSON.stringify(await repo.listRoutines())).toBe(before);
});

test('이어 붙이기를 고르면 기존 세트 뒤에 붙는다', async () => {
  await save({ exercises: [{ exerciseId: bench.id, order: 0, sets: [w(60, 8)] }] });
  open();
  const g = await say('벤치 70에 5회 1세트');
  fireEvent.click(g.getByRole('radio', { name: '이어 붙이기' }));
  addAll();
  await waitFor(async () => expect((await saved()).exercises[0].sets).toEqual([w(60, 8), w(70, 5)]));
});

test('없는 운동은 추가할 수 없고, 등록하면 이어서 추가할 수 있다', async () => {
  open();
  const g = await say('레그컬 40에 12회 3세트');
  expect(screen.getByRole('button', { name: '모두 추가' })).toBeDisabled();
  fireEvent.click(g.getByRole('button', { name: '새 운동으로 등록' }));
  expect(screen.getByLabelText('이름')).toHaveValue('레그컬');
  fireEvent.click(screen.getByRole('button', { name: '저장' }));
  expect(await screen.findByText('40kg × 12,12,12')).toBeInTheDocument();
  addAll();
  await waitFor(async () => expect((await saved()).exercises[0].sets).toHaveLength(3));
});

test('운동을 바꿔 고를 수 있다', async () => {
  const incline = await make('인클라인 벤치프레스', 'weight');
  open();
  const g = await say('벤치 60에 8회 3세트');
  fireEvent.change(g.getByLabelText('벤치 운동 고르기'), { target: { value: incline.id } });
  addAll();
  await waitFor(async () => expect((await saved()).exercises[0].exerciseId).toBe(incline.id));
});

test('못 알아들은 말을 보여준다', async () => {
  open();
  expect((await say('벤치 60kg 5x5')).getByText('못 알아들은 말: 5x5')).toBeInTheDocument();
});

test('숫자가 든 새 운동 이름도 등록할 수 있다', async () => {
  open();
  await say('3단 로우');
  fireEvent.click(screen.getByRole('button', { name: '적은 글 전체를 운동 이름으로 등록' }));
  expect(screen.getByLabelText('이름')).toHaveValue('3단 로우');
  fireEvent.click(screen.getByRole('button', { name: '저장' }));
  fireEvent.click(await screen.findByRole('option', { name: '3단 로우' }));
  expect(await screen.findByRole('group', { name: '3단 로우 추가' })).toBeInTheDocument();
});

test('말한 글을 추가하지 않고 닫으면 묻는다', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  open();
  await say('벤치 60에 8회');
  fireEvent.click(screen.getByRole('button', { name: '닫기' }));
  expect(confirm).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: '취소' }));
  fireEvent.click(screen.getByRole('button', { name: '닫기' }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(confirm).toHaveBeenCalledTimes(1);
});

test('공통 횟수와 라운드로 바뀌어 잃는 값을 알린다', async () => {
  const S: Session = { id: 's', kind: 'strength', mode: 'sets' };
  await save({ sessions: [S], exercises: [{ exerciseId: bench.id, sessionId: 's', order: 0, sets: [w(80, 8), w(70, 8)] }] });
  open();
  const g = await say('21 15 9 스쿼트 60 푸시업', '1. 스트렝스');
  expect(g.getByText('1. 스트렝스 · 3라운드 · 21-15-9회')).toBeInTheDocument();
  expect(g.getByText(/라운드로 바뀌어/)).toBeInTheDocument();
});
