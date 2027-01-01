import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { db } from '../../src/data/db';
import { repo } from '../../src/data/repo';
import { CalendarScreen } from '../../src/ui/calendar/CalendarScreen';
import { SettingsScreen } from '../../src/ui/settings/SettingsScreen';

const LINK = { url: 'https://a.workers.dev', key: 'k', auto: true };
const rec = (id: string, name: string, p: object = {}) => ({ id, at: 1, log: { date: '2027-01-01', memo: '', exercises: [{ name, section: 'general', sets: [{ weight_kg: 60, reps: 8 }] }], ...p } });
let items: object[]; let done: string[][]; let doneStatus: number;
beforeEach(async () => {
  await db.delete(); await db.open();
  items = []; done = []; doneStatus = 200;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/v1/inbox')) return Response.json({ items });
    done.push((JSON.parse(String(init?.body)) as { ids: string[] }).ids);
    return Response.json({ ok: true }, { status: doneStatus });
  }));
  await repo.saveAiLink(LINK);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const make = (name: string) => repo.saveExercise({ name, type: 'weight', incrementKg: 2.5, primaryMuscles: [], secondaryMuscles: [], note: '' });
const show = () => render(<CalendarScreen today="2027-01-02" onOpenDate={() => {}} />);
const open = async () => { show(); fireEvent.click(await screen.findByRole('button', { name: /받은 기록 \d건/ })); return screen.findByRole('group', { name: /받은 기록/ }); };

test('확인하고 등록하면 일지에 들어가고 서버에서 지운다', async () => {
  const bench = await make('벤치프레스'); items = [rec('a', '벤치프레스')];
  const card = await open();
  expect(within(card).getByText(/60kg × 8/)).toBeInTheDocument();
  fireEvent.click(within(card).getByRole('button', { name: '등록' }));
  await waitFor(() => expect(screen.queryByText(/받은 기록/)).toBeNull());
  expect((await repo.getEntry('2027-01-01'))?.exercises).toEqual([{ exerciseId: bench.id, order: 0, sets: [{ isWarmup: false, weightKg: 60, reps: 8 }] }]);
  await waitFor(() => expect(done).toEqual([['a']]));
});
test('모르는 운동은 골라야 등록되고, 고른 이름을 기억한다', async () => {
  const row = await make('바벨로우'); items = [rec('a', '빠빠로')];
  const card = await open();
  expect(within(card).getByRole('button', { name: '등록' })).toBeDisabled();
  fireEvent.change(within(card).getByLabelText('운동 추가'), { target: { value: '바벨' } });
  fireEvent.click(await within(card).findByRole('option', { name: '바벨로우' }));
  fireEvent.click(within(card).getByRole('button', { name: '등록' }));
  await waitFor(async () => expect((await repo.getEntry('2027-01-01'))?.exercises[0].exerciseId).toBe(row.id));
  expect(await repo.getAliases()).toEqual({ 빠빠로: row.id });
});
test('날짜를 바꿔 등록한다', async () => {
  await make('벤치프레스'); items = [rec('a', '벤치프레스')];
  const card = await open();
  fireEvent.change(within(card).getByLabelText('날짜'), { target: { value: '2026-12-30' } });
  fireEvent.click(within(card).getByRole('button', { name: '등록' }));
  await waitFor(async () => expect(await repo.getEntry('2026-12-30')).toBeDefined());
  expect(await repo.getEntry('2027-01-01')).toBeUndefined();
});
test('서버에서 지우지 못해도 다시 나오지 않고, 다음에 다시 지운다', async () => {
  await make('벤치프레스'); items = [rec('a', '벤치프레스')]; doneStatus = 500;
  fireEvent.click(within(await open()).getByRole('button', { name: '등록' }));
  await waitFor(() => expect(done).toHaveLength(1));
  items = [...items, rec('b', '벤치프레스', { date: '2026-12-31' })];
  document.dispatchEvent(new Event('visibilitychange'));
  expect(await screen.findByText(/받은 기록 1건/)).toBeInTheDocument();
  await waitFor(() => expect(done).toEqual([['a'], ['a']]));
  expect((await repo.getEntry('2027-01-01'))?.exercises[0].sets).toHaveLength(1);
});
test('지우면 일지는 그대로다', async () => {
  await make('벤치프레스'); items = [rec('a', '벤치프레스')];
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  fireEvent.click(within(await open()).getByRole('button', { name: '지우기' }));
  await waitFor(() => expect(done).toEqual([['a']]));
  expect(await repo.listEntries()).toEqual([]);
});
test('이미 같은 세트가 있으면 알린다', async () => {
  const bench = await make('벤치프레스'); items = [rec('a', '벤치프레스')];
  await repo.saveEntry({ date: '2027-01-01', routineId: null, isDeload: false, memo: '', exercises: [{ exerciseId: bench.id, order: 0, sets: [{ isWarmup: false, weightKg: 60, reps: 8 }] }] });
  expect(await within(await open()).findByText(/이미 같은 세트/)).toBeInTheDocument();
});
test('연결하지 않았으면 서버를 부르지 않는다', async () => {
  await repo.clearAiLink();
  show();
  await screen.findByRole('button', { name: '이전 달' });
  await new Promise((r) => setTimeout(r, 30));
  expect(fetch).not.toHaveBeenCalled();
});
test('설정에 Claude에 넣을 주소가 보인다', async () => {
  render(<SettingsScreen />);
  expect(await screen.findByText('https://a.workers.dev/mcp')).toBeInTheDocument();
});
const day = (date: string, routineId: string | null, exerciseId: string) => repo.saveEntry({ date, routineId, isDeload: false, memo: '', exercises: [{ exerciseId, order: 0, sets: [{ isWarmup: false, weightKg: 50, reps: 5 }] }] });
const plan = (name: string, exerciseId: string, order = 0) => repo.saveRoutine({ name, kind: 'workout', intensity: null, order, items: [{ exerciseId, order: 0, targetRepsMin: 8, targetRepsMax: 10 }] });
test('이미 적힌 날의 루틴은 보관했거나 없어도 그대로 둔다', async () => {
  const bench = await make('벤치프레스');
  const old = await plan('옛 루틴', bench.id); await repo.saveRoutine({ ...old, archivedAt: 5 }); await plan('새 루틴', bench.id);
  await day('2027-01-01', old.id, bench.id); await day('2026-12-31', null, bench.id);
  items = [rec('a', '벤치프레스'), rec('b', '벤치프레스', { date: '2026-12-31' })];
  show(); fireEvent.click(await screen.findByRole('button', { name: /받은 기록 2건/ }));
  for (const date of ['2027-01-01', '2026-12-31']) {
    const card = await screen.findByRole('group', { name: `받은 기록 ${date}` });
    if (date === '2027-01-01') expect(within(card).getByRole('option', { name: '옛 루틴', selected: true })).toBeInTheDocument();
    fireEvent.click(within(card).getByRole('button', { name: '등록' }));
    await waitFor(async () => expect((await repo.getEntry(date))?.exercises[0].sets).toHaveLength(2));
  }
  expect((await repo.getEntry('2027-01-01'))?.routineId).toBe(old.id);
  expect((await repo.getEntry('2026-12-31'))?.routineId).toBeNull();
});
test('날짜를 바꾸면 고른 루틴을 다시 정한다', async () => {
  const bench = await make('벤치프레스'); const a = await plan('A', bench.id); const b = await plan('B', bench.id, 1);
  await day('2026-12-30', b.id, bench.id); items = [rec('a', '벤치프레스')];
  const card = await open();
  fireEvent.change(within(card).getByLabelText('루틴'), { target: { value: a.id } });
  fireEvent.change(within(card).getByLabelText('날짜'), { target: { value: '2026-12-30' } });
  expect(within(card).getByLabelText('루틴')).toHaveValue(b.id);
});
test('똑같은 이름을 다른 운동으로 바꾼 것은 기억하지 않는다', async () => {
  await make('벤치프레스'); const db2 = await make('덤벨 벤치프레스'); items = [rec('a', '벤치프레스')];
  const card = await open();
  fireEvent.click(within(card).getByRole('button', { name: '벤치프레스 바꾸기' }));
  fireEvent.change(within(card).getByLabelText('운동 추가'), { target: { value: '덤벨' } });
  fireEvent.click(await within(card).findByRole('option', { name: '덤벨 벤치프레스' }));
  fireEvent.click(within(card).getByRole('button', { name: '등록' }));
  await waitFor(async () => expect((await repo.getEntry('2027-01-01'))?.exercises[0].exerciseId).toBe(db2.id));
  expect(await repo.getAliases()).toEqual({});
});
test('적을 칸이 없는 값은 메모로 간다고 알린다', async () => {
  await make('케틀벨 캐리'); items = [rec('a', '케틀벨 캐리', { exercises: [{ name: '케틀벨 캐리', section: 'general', sets: [{ weight_kg: 24, distance_km: 0.04 }] }] })];
  expect(within(await open()).getByText(/메모에 적어/)).toBeInTheDocument();
});
test('지우지 못하면 알린다', async () => {
  await make('벤치프레스'); items = [rec('a', '벤치프레스')];
  vi.spyOn(window, 'confirm').mockReturnValue(true); vi.spyOn(repo, 'receive').mockRejectedValue(new Error('저장 공간'));
  const card = await open();
  fireEvent.click(within(card).getByRole('button', { name: '지우기' }));
  expect(await within(card).findByRole('alert')).toBeInTheDocument();
});
test('펼쳐 둔 동안은 앱이 새 버전으로 바뀌지 않게 알린다', async () => {
  await make('벤치프레스'); items = [rec('a', '벤치프레스')]; const busy = vi.fn();
  render(<CalendarScreen today="2027-01-02" onOpenDate={() => {}} onBusy={busy} />);
  fireEvent.click(await screen.findByRole('button', { name: /받은 기록 1건/ }));
  await waitFor(() => expect(busy).toHaveBeenLastCalledWith(true));
  fireEvent.click(within(await screen.findByRole('group', { name: /받은 기록/ })).getByRole('button', { name: '등록' }));
  await waitFor(() => expect(busy).toHaveBeenLastCalledWith(false));
});
test('메트콘 구성을 보여주고 등록한다', async () => {
  await make('푸쉬업'); await make('풀업');
  items = [{ id: 'a', at: 1, log: { date: '2027-01-01', memo: '', exercises: [], metcons: [{ name: 'A1', type: 'amrap', time_sec: 720, exercises: [{ name: '푸쉬업', reps: 10 }, { name: '풀업', amount_text: '3~5회' }] }] } }];
  const card = await open();
  expect(within(card).getByText(/메트콘 A1 · 12분 AMRAP · 라운드 수 모름/)).toBeInTheDocument();
  expect(within(card).getByText('3~5회')).toBeInTheDocument();
  fireEvent.click(within(card).getByRole('button', { name: '등록' }));
  await waitFor(async () => expect((await repo.getEntry('2027-01-01'))?.sessions).toMatchObject([{ kind: 'metcon', result: { durationSec: 720 } }]));
});
