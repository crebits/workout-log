import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import type { ParsedItem, ParseRequest, ParseResponse } from '../../src/ai/contract';
import { db } from '../../src/data/db';
import { repo } from '../../src/data/repo';
import type { Exercise, WorkoutSet } from '../../src/types';
import { EntryModal } from '../../src/ui/entry/EntryModal';

const DAY = '2026-12-20'; const BEFORE = '2026-12-15';
const w = (weightKg: number, reps: number): WorkoutSet => ({ isWarmup: false, weightKg, reps });
const make = (name: string, type: Exercise['type'] = 'weight') => repo.saveExercise({ name, type, incrementKg: 2.5, primaryMuscles: [], secondaryMuscles: [], note: '' });
let bench: Exercise; let squat: Exercise;

type Said = Partial<Omit<ParsedItem, 'exercise'>> & { said: string; name?: string };
const bout = (weightKg: number | null, counts: number[], sets: number | null = null) => ({ weightKg, counts, unit: 'reps' as const, distanceKm: null, sets });
/** 운동 이름으로 적은 답을 받은 요청의 번호로 바꿔 돌려주는 가짜 서버. hold면 놓아줄 때까지 기다린다 */
const server = (items: Said[], p: Partial<ParseResponse> & { status?: number; hold?: Promise<void> } = {}) => {
  const asked: ParseRequest[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    const req = JSON.parse(init.body as string) as ParseRequest; asked.push(req);
    await p.hold;
    if (p.status) return new Response('{}', { status: p.status });
    const n = (name?: string) => req.exercises.find((e) => e.name === name)?.n ?? null;
    return new Response(JSON.stringify({ v: 1, sessions: p.sessions ?? [], unknown: p.unknown ?? [], items: items.map(({ name, ...i }) => ({ candidates: [], session: null, weightDeltaKg: null, bouts: [], ...i, exercise: n(name) })) }));
  }));
  return asked;
};
const BENCH: Said = { said: '벤치', name: '벤치프레스', bouts: [bout(65, [8], 3)] };
const SAY = '벤치 65에 8회 3세트';

beforeEach(async () => {
  await db.delete(); await db.open();
  bench = await make('벤치프레스'); squat = await make('바벨 스쿼트');
  await repo.saveEntry({ date: BEFORE, routineId: null, isDeload: false, memo: '', exercises: [{ exerciseId: bench.id, order: 0, sets: [w(60, 8), w(60, 8)] }, { exerciseId: squat.id, order: 1, sets: [w(100, 5)] }] });
  await repo.saveAiLink({ url: 'https://a.workers.dev', key: 'k', auto: true });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const onClose = vi.fn();
const open = () => render(<EntryModal date={DAY} onClose={onClose} />);
const input = () => screen.findByLabelText('운동 추가');
const say = async (text = SAY) => { fireEvent.change(await input(), { target: { value: text } }); fireEvent.click(await screen.findByRole('button', { name: '기록' })); };
const setsOf = async (e: Exercise) => (await repo.getEntry(DAY))?.exercises.find((b) => b.exerciseId === e.id)?.sets;
const withRoutine = () => repo.saveRoutine({ name: 'R', kind: 'workout', intensity: null, order: 0, items: [bench, squat].map((e, order) => ({ exerciseId: e.id, order, targetRepsMin: 8, targetRepsMax: 10 })) });
const done = () => screen.findByRole('group', { name: '기록했어요' });
const asks = () => screen.findByRole('group', { name: '알아들은 내용' });
const later = () => { let go!: () => void; const hold = new Promise<void>((r) => { go = r; }); return { hold, go }; };

test('누를 때만 AI를 부르고, 확실하면 바로 기록한다', async () => {
  const asked = server([BENCH]);
  open();
  fireEvent.change(await input(), { target: { value: SAY } });
  await screen.findByRole('button', { name: '기록' });
  expect(screen.queryByRole('group', { name: '알아들은 내용' })).toBeNull();
  expect(asked).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: '기록' }));
  expect(within(await done()).getByText(/65kg × 8,8,8/)).toBeInTheDocument();
  await waitFor(async () => expect(await setsOf(bench)).toEqual([w(65, 8), w(65, 8), w(65, 8)]));
  expect(await input()).toHaveValue('');
  expect(JSON.stringify(asked)).not.toMatch(/100|2026|memo/);
});
test('AI가 "했어" 같은 말끝을 못 알아들었다고 해도 묻지 않고, 뜻이 있을 수 있는 말은 묻는다', async () => {
  server([BENCH], { unknown: ['했어', '오늘 했습니다.'] });
  open(); await say(`오늘 ${SAY} 했어`); await done();
  fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
  server([BENCH], { unknown: ['올려서'] });
  await say(`${SAY} 올려서`);
  expect(within(await asks()).getByText(/못 알아들은 말: 올려서/)).toBeInTheDocument();
});
test('이름만 적으면 지금처럼 목록이 나온다', async () => {
  open();
  fireEvent.change(await input(), { target: { value: '벤치' } });
  expect(await screen.findByRole('option', { name: '벤치프레스' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '기록' })).toBeNull();
});
test('바로 기록을 끄면 늘 확인한다', async () => {
  await repo.saveAiLink({ url: 'https://a.workers.dev', key: 'k', auto: false });
  server([BENCH]); open(); await say();
  expect(within(await asks()).getByText('65kg × 8,8,8')).toBeInTheDocument();
  expect(await repo.getEntry(DAY)).toBeUndefined();
});
test('애매하면 이유와 함께 확인받는다', async () => {
  server([{ ...BENCH, bouts: [bout(65, [8])] }]);
  open(); await say();
  expect(within(await asks()).getByText(/빠뜨린 숫자가 있어요: 3세트/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '모두 추가' }));
  expect(await done()).toBeInTheDocument();
});

test('미리 채운 날에 기록했다가 되돌리면 저장되지 않은 상태로 돌아간다', async () => {
  await withRoutine(); server([BENCH]);
  open();
  fireEvent.change(await screen.findByLabelText('메모'), { target: { value: '컨디션 좋음' } });
  await say();
  expect(within(await done()).getByText(/전: 60kg × 8,8/)).toBeInTheDocument();
  await waitFor(async () => expect(await setsOf(bench)).toHaveLength(3));
  fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
  await waitFor(async () => expect(await repo.getEntry(DAY)).toMatchObject({ routineId: null, exercises: [], memo: '컨디션 좋음' }));
  expect(screen.getByRole('button', { name: '그대로 완료' })).toBeInTheDocument();
  expect(await input()).toHaveValue(SAY);
  expect(screen.queryByRole('group', { name: '기록했어요' })).toBeNull();
});
test('기록 뒤에 고치면 되돌리기가 사라지고, 메모만 적으면 남는다', async () => {
  await withRoutine(); server([BENCH]); open(); await say(); await done();
  fireEvent.change(screen.getByLabelText('메모'), { target: { value: 'm' } });
  expect(screen.getByRole('button', { name: '되돌리기' })).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText('디로드'));
  await waitFor(() => expect(screen.queryByRole('button', { name: '되돌리기' })).toBeNull());
});

test('말로 기록한 운동을 다시 말하면 앱을 다시 열어도 묻는다', async () => {
  await withRoutine(); server([BENCH]);
  const first = open(); await say(); await done();
  await say(); await asks();
  fireEvent.click(screen.getByRole('button', { name: '취소' }));
  first.unmount();
  await waitFor(async () => expect(await setsOf(bench)).toHaveLength(3));
  open(); await say();
  expect(within(await asks()).getByText(/오늘 이미 적은 운동이에요/)).toBeInTheDocument();
});
test('다시 열어도 루틴이 채우기만 한 운동은 바로 기록한다', async () => {
  await withRoutine(); server([BENCH]);
  const first = open(); await say(); await done();
  await waitFor(async () => expect(await setsOf(bench)).toHaveLength(3));
  first.unmount();
  server([{ said: '스쿼트', name: '바벨 스쿼트', bouts: [bout(105, [5], 3)] }]);
  open(); await say('스쿼트 105에 5회 3세트');
  await done();
  await waitFor(async () => expect(await setsOf(squat)).toEqual([w(105, 5), w(105, 5), w(105, 5)]));
});
test('표시가 없는 저장된 일지는 직접 적은 값으로 본다', async () => {
  await repo.saveEntry({ date: DAY, routineId: null, isDeload: false, memo: '', exercises: [{ exerciseId: bench.id, order: 0, sets: [w(60, 8)] }] });
  server([BENCH]); open(); await say();
  expect(within(await asks()).getByText(/오늘 이미 적은 운동이에요/)).toBeInTheDocument();
});

test('해석하는 동안 고친 다른 운동을 잃지 않는다', async () => {
  await withRoutine(); const { hold, go } = later(); server([BENCH], { hold });
  open(); await say();
  expect(await screen.findByText('해석 중…')).toBeInTheDocument();
  fireEvent.click(screen.getByText('바벨 스쿼트'));
  const weights = await screen.findAllByLabelText(/무게/);
  fireEvent.change(weights[weights.length - 1], { target: { value: '90' } });
  go(); await done();
  await waitFor(async () => expect((await setsOf(bench))?.length).toBe(3));
  expect((await setsOf(squat))?.[0].weightKg).toBe(90);
});
test('해석하는 동안 닫거나 글을 고치면 답을 버린다', async () => {
  const { hold, go } = later(); server([BENCH], { hold });
  open(); await say();
  await screen.findByText('해석 중…');
  fireEvent.change(await input(), { target: { value: `${SAY} 더` } });
  go(); await new Promise((r) => setTimeout(r, 50));
  expect(await screen.findByRole('button', { name: '기록' })).toBeInTheDocument();
  expect(screen.queryByRole('group', { name: '기록했어요' })).toBeNull();
  expect(await repo.getEntry(DAY)).toBeUndefined();
});

test.each<[number, RegExp]>([[401, /설정에서 접속 키를 확인/], [429, /오늘 AI 사용량을 다 썼어요/], [502, /AI에 연결하지 못해 기본 해석을 썼어요/]])('안 되면 기본 해석으로 확인받는다: %i', async (status, text) => {
  server([], { status }); open(); await say();
  const g = within(await asks());
  expect(g.getByText(text)).toBeInTheDocument();
  expect(g.getByText('65kg × 8,8,8')).toBeInTheDocument();
  expect(await input()).toHaveValue(SAY);
  expect(await repo.getEntry(DAY)).toBeUndefined();
});

test('다르게 부르는 이름은 한 번만 확인하고, 되돌리면 잊는다', async () => {
  const gun: Said = { said: '빅벤치', name: '벤치프레스', bouts: [bout(65, [8], 3)] };
  server([gun]); open(); await say('빅벤치 65에 8회 3세트');
  expect(within(await asks()).getByText(/말한 이름과 달라 확인이 필요해요/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '모두 추가' }));
  await done();
  await waitFor(async () => expect(await repo.getAliases()).toEqual({ 빅벤치: bench.id }));
  fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
  await waitFor(async () => expect(await repo.getAliases()).toEqual({}));
});
test('연결하지 않으면 지금처럼 바로 알아들은 내용을 보여주고 되돌리기는 없다', async () => {
  await repo.clearAiLink(); const asked = server([]);
  open();
  fireEvent.change(await input(), { target: { value: SAY } });
  await asks();
  expect(screen.queryByRole('button', { name: '기록' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '모두 추가' }));
  await waitFor(async () => expect(await setsOf(bench)).toHaveLength(3));
  expect(screen.queryByRole('button', { name: '되돌리기' })).toBeNull();
  expect(asked).toEqual([]);
});

const sayIn = async (name: string, text: string) => {
  const s = within(await screen.findByRole('region', { name }));
  fireEvent.change(s.getByLabelText('운동 추가'), { target: { value: text } });
  fireEvent.click(await s.findByRole('button', { name: '기록' }));
};
const circuit = async (reps: number[], shared?: number[]) => {
  const push = await make('푸시업', 'bodyweight'); await make('버피', 'bodyweight');
  const sets = reps.map((n) => ({ isWarmup: false, reps: n }));
  await repo.saveEntry({ date: DAY, routineId: null, isDeload: false, memo: '', sessions: [{ id: 'c', kind: 'circuit', mode: 'rounds', rounds: reps.length, ...(shared ? { reps: shared } : {}) }], exercises: [{ exerciseId: push.id, sessionId: 'c', order: 0, sets }] });
  return { push, sets };
};
const FULL: Said = { ...BENCH, said: '벤치프레스' }; const FULL_SAY = '벤치프레스 65에 8회 3세트';

test('등록된 이름 그대로면 다른 운동을 골라도 기억하지 않고, 기억된 것이 있어도 따르지 않는다', async () => {
  await repo.saveAliases({ 벤치프레스: squat.id }); server([FULL]);
  open(); await say(FULL_SAY); await done();
  await waitFor(async () => expect(await setsOf(bench)).toHaveLength(3));
  expect(await setsOf(squat)).toBeUndefined();
  fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
  await waitFor(async () => expect(await repo.getAliases()).toEqual({}));
  await repo.saveAiLink({ url: 'https://a.workers.dev', key: 'k', auto: false });
  await waitFor(async () => expect((await repo.getAiLink())?.auto).toBe(false));
  await new Promise((r) => setTimeout(r, 50));
  fireEvent.click(await screen.findByRole('button', { name: '기록' })); await asks();
  fireEvent.change(screen.getByLabelText('벤치프레스 운동 고르기'), { target: { value: squat.id } });
  fireEvent.click(screen.getByRole('button', { name: '모두 추가' })); await done();
  await new Promise((r) => setTimeout(r, 50));
  expect(await repo.getAliases()).toEqual({});
});
test('잘못 기억한 이름은 되돌리면 잊고, 다시 고르면 바뀐다', async () => {
  await repo.saveAliases({ 빅벤치: squat.id });
  server([{ said: '빅벤치', name: '벤치프레스', bouts: [bout(65, [8], 3)] }]);
  open(); await say('빅벤치 65에 8회 3세트'); await done();
  fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
  await waitFor(async () => expect(await repo.getAliases()).toEqual({}));
  await new Promise((r) => setTimeout(r, 50));
  fireEvent.click(await screen.findByRole('button', { name: '기록' })); await asks();
  fireEvent.click(screen.getByRole('button', { name: '모두 추가' })); await done();
  await waitFor(async () => expect(await repo.getAliases()).toEqual({ 빅벤치: bench.id }));
});

test('말하지 않은 운동에 적어 둔 값이 바뀌면 묻는다', async () => {
  const { push, sets } = await circuit([20, 18, 15, 12, 10]);
  server([{ said: '버피', name: '버피', session: 'circuit', bouts: [bout(null, [10])] }], { sessions: [{ session: 'circuit', rounds: 3, reps: null }] });
  open(); await sayIn('1. 서킷', '서킷 3라운드 버피 10개');
  expect(within(await asks()).getByText(/적어 둔 다른 운동의 값도 바뀌어요: 푸시업/)).toBeInTheDocument();
  expect(await setsOf(push)).toEqual(sets);
});
test('공통 횟수가 바뀌어도 묻는다', async () => {
  const { push, sets } = await circuit([21, 15, 9], [21, 15, 9]);
  server([{ said: '버피', name: '버피', session: 'circuit' }], { sessions: [{ session: 'circuit', rounds: null, reps: [10, 8, 6] }] });
  open(); await sayIn('1. 서킷', '서킷 10 8 6 버피');
  expect(within(await asks()).getByText(/적어 둔 다른 운동의 값도 바뀌어요: 푸시업/)).toBeInTheDocument();
  expect(await setsOf(push)).toEqual(sets);
});
test('라운드 수 칸을 누른 채 기록돼도 이어서 고칠 때 기록한 값이 남는다', async () => {
  const { push, sets } = await circuit([12, 12, 12]);
  await repo.saveEntry({ ...(await repo.getEntry(DAY))! }, { [`c:${push.id}`]: JSON.stringify(sets) });
  const { hold, go } = later(); server([{ said: '푸시업', name: '푸시업', bouts: [bout(null, [20])] }], { hold });
  open(); await sayIn('1. 서킷', '푸시업 20개'); await screen.findByText('해석 중…');
  const r = screen.getByLabelText('1. 서킷 라운드 수'); fireEvent.focus(r);
  go(); await done();
  fireEvent.change(r, { target: { value: '4' } });
  await waitFor(async () => expect((await setsOf(push))?.map((s) => s.reps)).toEqual([20, 20, 20, 20]));
});
test('입력하는 중에 기록돼도 그 칸이 닫히지 않는다', async () => {
  await withRoutine(); const { hold, go } = later(); server([BENCH], { hold });
  open(); await say(); await screen.findByText('해석 중…');
  fireEvent.click(screen.getByText('바벨 스쿼트'));
  const box = (await screen.findAllByLabelText(/무게/)).pop()!; box.focus();
  fireEvent.change(box, { target: { value: '9' } });
  go(); await done();
  expect(document.contains(box)).toBe(true);
});
test('기록한 뒤 루틴으로 등록하면 되돌리기가 사라진다', async () => {
  server([BENCH]); open(); await say(); await done();
  fireEvent.click(screen.getByRole('button', { name: /루틴 등록/ }));
  fireEvent.change(screen.getByLabelText('새 루틴 이름'), { target: { value: '가슴' } });
  fireEvent.click(screen.getByRole('button', { name: '새 루틴으로 저장' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: '되돌리기' })).toBeNull());
});

describe('잘못 받아 적힌 이름', () => {
  let back: Exercise;
  const HEARD = '100스커트 100에 5회 3세트';
  const BACK: Said = { said: '백스쿼트', name: '백스쿼트', bouts: [bout(100, [5], 3)] };
  beforeEach(async () => {
    back = await make('백스쿼트');
    await repo.saveEntry({ date: '2026-12-14', routineId: null, isDeload: false, memo: '', exercises: [{ exerciseId: back.id, order: 0, sets: [w(100, 5)] }] });
  });
  test('처음에는 확인하고, 다음부터는 바로 기록한다', async () => {
    const asked = server([BACK]);
    const first = open(); await say(HEARD);
    expect(within(await asks()).getByText('이름을 바로잡았어요: 100스커트 → 백스쿼트')).toBeInTheDocument();
    expect(asked[0].text).toBe('백스쿼트 100에 5회 3세트');
    fireEvent.click(screen.getByRole('button', { name: '모두 추가' })); await done();
    await waitFor(async () => expect(await setsOf(back)).toHaveLength(3));
    first.unmount();
    await repo.saveEntry({ date: DAY, routineId: null, isDeload: false, memo: '', exercises: [] });
    open(); await say(HEARD);
    expect(within(await done()).getByText(/100스커트.*백스쿼트/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
    expect(await input()).toHaveValue(HEARD);
    await waitFor(async () => expect(await repo.getHeard()).toEqual({}));
  });
  test('아니라고 하면 원래 글로 다시 해석한다', async () => {
    const asked = server([{ said: '100스커트', bouts: [bout(100, [5], 3)] }]);
    open(); await say(HEARD); await asks();
    fireEvent.click(screen.getByRole('button', { name: '아니에요' }));
    await waitFor(() => expect(asked).toHaveLength(2));
    expect(asked[1].text).toBe(HEARD);
    expect(within(await asks()).queryByText(/바로잡았어요/)).toBeNull();
    expect(await repo.getHeard()).toEqual({});
  });
  test('AI를 연결하지 않아도 바로잡는다', async () => {
    await repo.clearAiLink(); open();
    fireEvent.change(await input(), { target: { value: HEARD } });
    const g = within(await asks());
    expect(g.getByText('이름을 바로잡았어요: 100스커트 → 백스쿼트')).toBeInTheDocument();
    expect(g.getByText('100kg × 5,5,5')).toBeInTheDocument();
    fireEvent.click(g.getByRole('button', { name: '아니에요' }));
    await waitFor(() => expect(screen.queryByText(/바로잡았어요/)).toBeNull());
    expect(await input()).toHaveValue(HEARD);
  });  test('다른 운동을 고르면 바로잡은 이름을 기억하지 않는다', async () => {
    server([BACK]); open(); await say(HEARD); await asks();
    fireEvent.change(screen.getByLabelText('백스쿼트 운동 고르기'), { target: { value: bench.id } });
    fireEvent.click(screen.getByRole('button', { name: '모두 추가' })); await done();
    await new Promise((r) => setTimeout(r, 50));
    expect(await repo.getHeard()).toEqual({});
  });
});
