import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { db } from '../../src/data/db';
import { repo } from '../../src/data/repo';
import { RoutinesScreen } from '../../src/ui/routines/RoutinesScreen';

const link = { url: 'https://x.workers.dev', key: 'k', auto: true };
let bench: Awaited<ReturnType<typeof repo.saveExercise>>;
beforeEach(async () => {
  await db.delete(); await db.open();
  bench = await repo.saveExercise({ name: '벤치프레스', type: 'weight', incrementKg: 2.5, primaryMuscles: [], secondaryMuscles: [], note: '' });
  await repo.saveRoutine({ name: '옛 루틴', kind: 'workout', intensity: null, order: 0, items: [{ exerciseId: bench.id, order: 0, targetRepsMin: 8, targetRepsMax: 10 }] });
  await repo.saveWish({ goal: 'strength', also: [], workDays: 1, restDays: 1, repeat: 1, minutes: 30, alternate: false, avoid: '', more: '' });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const answer = (min = 4, max = 6) => ({ v: 1, reason: '무겁게 시작', added: [{ n: 1001, name: '박스 점프', type: 'bodyweight', unit: 'reps', muscles: ['하체'] }], days: [{ name: '상체', sessions: [
  { kind: 'strength', rounds: 1, items: [{ ex: 1, sets: 5, min, max }] }, { kind: 'circuit', rounds: 4, items: [{ ex: 1001, sets: 1, min: 5, max: 5 }, { ex: 1, sets: 1, min: 10, max: 10 }] },
] }] });
const serve = (...replies: (object | number)[]) => {
  const f = vi.fn(async (_url: string, _init: RequestInit) => { const r = replies.shift()!; return typeof r === 'number' ? new Response('{}', { status: r }) : Response.json(r); });
  vi.stubGlobal('fetch', f);
  return f;
};
const open = async () => { await repo.saveAiLink(link); render(<RoutinesScreen />); fireEvent.click(await screen.findByRole('button', { name: 'AI 추천' })); };
const ask = async () => fireEvent.click(await screen.findByRole('button', { name: '추천받기' }));
const names = async () => (await repo.listRoutines()).map((r) => r.name);

test('AI를 연결하지 않으면 추천 버튼이 없다', async () => {
  render(<RoutinesScreen />);
  await screen.findByRole('button', { name: '+ 루틴' });
  expect(screen.queryByRole('button', { name: 'AI 추천' })).toBeNull();
});

test('추천받아 고치고 지금 루틴 대신 등록한 뒤, 이전 순환으로 돌아간다', async () => {
  const f = serve(answer());
  await open(); await ask();
  expect(await screen.findByText('무겁게 시작')).toBeInTheDocument();
  expect(f).toHaveBeenCalledTimes(1);
  expect(screen.getByText(/새로 만들 운동/).parentElement).toHaveTextContent('박스 점프(맨몸 · 하체)');
  fireEvent.change(screen.getAllByLabelText('1일째 벤치프레스 시작 무게')[0], { target: { value: '80' } });
  fireEvent.click(screen.getByRole('button', { name: '등록하기' }));
  expect(await names()).toEqual(['옛 루틴']);
  fireEvent.click(screen.getByRole('button', { name: '지금 루틴 대신 쓰기' }));
  await waitFor(async () => expect(await names()).toEqual(['상체', '휴식']));
  expect((await repo.listRoutines())[0].items[0]).toMatchObject({ exerciseId: bench.id, targetSets: 5, startReps: 4, startWeightKg: 80 });
  fireEvent.click(await screen.findByText('보관한 루틴 (1)'));
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  fireEvent.click(screen.getByRole('button', { name: '이전 순환으로 바꾸기' }));
  await waitFor(async () => expect(await names()).toEqual(['옛 루틴']));
});

test('뒤에 덧붙이면 몇 칸이 되는지 보여준다', async () => {
  serve(answer());
  await open(); await ask();
  fireEvent.click(await screen.findByRole('button', { name: '등록하기' }));
  expect(screen.getByText('순환이 1칸에서 3칸으로 길어져요.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '뒤에 덧붙이기' }));
  await waitFor(async () => expect(await names()).toEqual(['옛 루틴', '상체', '휴식']));
});

test('어긋나면 한 번 더 받고, 그래도 어긋나면 알려 준다. 고치면 사라진다', async () => {
  const f = serve(answer(8, 10), answer(8, 10));
  await open(); await ask();
  const note = await screen.findByRole('note', { name: '조건과 다른 점' });
  expect(note).toHaveTextContent('고중량 복합 운동이 없음');
  expect(JSON.parse(f.mock.calls[1][1].body as string).fix.problems).toHaveLength(1);
  fireEvent.change(screen.getAllByLabelText('1일째 벤치프레스 목표 최소')[0], { target: { value: '4' } });
  fireEvent.change(screen.getAllByLabelText('1일째 벤치프레스 목표 최대')[0], { target: { value: '6' } });
  expect(screen.queryByRole('note', { name: '조건과 다른 점' })).toBeNull();
});

test('잘못 적은 칸이 있으면 등록하지 않고, 운동을 빼면 세션도 사라진다', async () => {
  serve(answer());
  await open(); await ask();
  fireEvent.change((await screen.findAllByLabelText('1일째 벤치프레스 목표 최대'))[0], { target: { value: '1' } });
  fireEvent.click(screen.getByRole('button', { name: '등록하기' }));
  fireEvent.click(screen.getByRole('button', { name: '뒤에 덧붙이기' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('1. 상체 벤치프레스: 목표 횟수를 확인해 주세요');
  expect(await names()).toEqual(['옛 루틴']);
  fireEvent.click(screen.getAllByRole('button', { name: '1일째 벤치프레스 빼기' })[0]);
  expect(screen.queryByText('스트렝스')).toBeNull();
});

test('운동을 바꾸면 그 운동으로 등록된다', async () => {
  await repo.saveExercise({ id: 'zz', name: '러닝', type: 'cardio', incrementKg: 0, primaryMuscles: [], secondaryMuscles: [], note: '' });
  serve(answer());
  await open(); await ask();
  fireEvent.click(await screen.findByRole('button', { name: '1일째 박스 점프 바꾸기' }));
  fireEvent.change(screen.getByPlaceholderText(/운동/), { target: { value: '러닝' } });
  fireEvent.click(await screen.findByRole('option', { name: '러닝' }));
  expect(await screen.findByLabelText('1일째 러닝 시간(분)')).toHaveValue('10');
  expect(screen.queryByText(/새로 만들 운동/)).toBeNull();
});

test.each<[string, number, RegExp]>([['사용량', 429, /무료 사용량을 다 썼어요/], ['키', 401, /접속 키가 맞지 않아요/], ['서버', 502, /추천을 받지 못했어요/]])('%s 오류를 알리고 고른 조건을 그대로 둔다', async (_, status, text) => {
  serve(status);
  await open();
  fireEvent.click(await screen.findByLabelText('근비대', { selector: 'input[type=radio]' }));
  await ask();
  expect(await screen.findByRole('alert')).toHaveTextContent(text);
  expect(screen.getByLabelText('근비대', { selector: 'input[type=radio]' })).toBeChecked();
  expect(screen.getByLabelText('스트렝스', { selector: 'input[type=checkbox]' })).toBeChecked();
});

test('기다리다 취소하면 조건 화면으로 돌아온다', async () => {
  vi.stubGlobal('fetch', vi.fn((_u: string, init: RequestInit) => new Promise((_, no) => { init.signal!.addEventListener('abort', () => no(new Error('abort'))); })));
  await open(); await ask();
  fireEvent.click(within(await screen.findByRole('status')).getByRole('button', { name: '취소' }));
  expect(await screen.findByRole('button', { name: '추천받기' })).toBeInTheDocument();
  expect(screen.queryByRole('alert')).toBeNull();
});

test('편집해도 추천 값을 잃지 않고, 목표 횟수를 바꾸면 어림한 시작 무게는 버린다', async () => {
  const item = { exerciseId: bench.id, order: 0, targetRepsMin: 4, targetRepsMax: 6, targetSets: 4, startReps: 4, startWeightKg: 80 };
  const r = (await repo.listRoutines())[0];
  await repo.saveRoutine({ ...r, items: [item] });
  const save = async (edit: () => void) => {
    fireEvent.click(await screen.findByRole('button', { name: '옛 루틴 편집' })); edit();
    fireEvent.click(screen.getByRole('button', { name: '루틴 저장' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: '루틴 저장' })).toBeNull());
    return (await repo.listRoutines())[0].items[0];
  };
  render(<RoutinesScreen />);
  expect(await save(() => fireEvent.change(screen.getByLabelText('벤치프레스 세트 수'), { target: { value: '5' } }))).toEqual({ ...item, targetSets: 5 });
  const { startWeightKg: _, targetSets: __, ...rest } = item;
  expect(await save(() => {
    fireEvent.change(screen.getByLabelText('벤치프레스 목표 최소'), { target: { value: '5' } });
    fireEvent.change(screen.getByLabelText('벤치프레스 세트 수'), { target: { value: '' } });
  })).toEqual({ ...rest, targetRepsMin: 5, startReps: 5 });
});

test('편집 창을 연 채 이전 순환으로 바꾸면 창을 닫아 보관한 루틴이 다시 섞이지 않는다', async () => {
  await repo.registerPlan([{ name: '새', kind: 'workout', intensity: null, items: [] }], 'replace');
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  render(<RoutinesScreen />);
  fireEvent.click(await screen.findByRole('button', { name: '새 편집' }));
  fireEvent.click(screen.getByText('보관한 루틴 (1)'));
  fireEvent.click(screen.getByRole('button', { name: '이전 순환으로 바꾸기' }));
  await waitFor(async () => expect(await names()).toEqual(['옛 루틴']));
  expect(screen.queryByRole('button', { name: '루틴 저장' })).toBeNull();
});

test('바꾸기를 연 채 앞 운동을 빼면 다른 운동에 붙지 않고 닫힌다', async () => {
  serve(answer());
  await open(); await ask();
  fireEvent.click(await screen.findByRole('button', { name: '1일째 박스 점프 바꾸기' }));
  fireEvent.click(screen.getAllByRole('button', { name: '1일째 벤치프레스 빼기' })[0]);
  expect(screen.queryByLabelText('운동 추가')).toBeNull();
});
