import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { db } from '../../src/data/db';
import { repo } from '../../src/data/repo';
import type { Exercise } from '../../src/types';
import { EntryModal } from '../../src/ui/entry/EntryModal';

const DAY = '2026-12-20';
let bench: Exercise; let tracks: { stop: ReturnType<typeof vi.fn> }[]; let getUserMedia: ReturnType<typeof vi.fn>;
const sent: { path: string; body: Record<string, unknown> }[] = [];
const make = (name: string) => repo.saveExercise({ name, type: 'weight', incrementKg: 2.5, primaryMuscles: [], secondaryMuscles: [], note: '' });

class FakeRecorder {
  static isTypeSupported = (t: string) => t === 'audio/mp4';
  state = 'inactive'; mimeType: string; ondataavailable?: (e: { data: Blob }) => void; onstop?: () => void;
  constructor(_: unknown, o: { mimeType: string }) { this.mimeType = o.mimeType; }
  start() { this.state = 'recording'; }
  stop() { this.state = 'inactive'; queueMicrotask(() => { this.ondataavailable?.({ data: new Blob(['ABC']) }); this.onstop?.(); }); }
}
const server = (heard: object | number, hold?: Promise<void>) => vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
  const path = new URL(url).pathname; const body = JSON.parse(init.body as string); sent.push({ path, body });
  if (path === '/v1/listen') { await hold; return typeof heard === 'number' ? new Response('{}', { status: heard }) : new Response(JSON.stringify(heard)); }
  const n = body.exercises.find((e: { name: string }) => e.name === '벤치프레스').n;
  return new Response(JSON.stringify({ v: 1, sessions: [], unknown: [], items: [{ said: '벤치프레스', exercise: n, candidates: [], session: null, weightDeltaKg: null, bouts: [{ weightKg: 65, counts: [8], unit: 'reps', distanceKm: null, sets: 3 }] }] }));
}));

beforeEach(async () => {
  await db.delete(); await db.open(); sent.length = 0;
  bench = await make('벤치프레스'); await make('바벨 스쿼트');
  await repo.saveEntry({ date: '2026-12-15', routineId: null, isDeload: false, memo: '', exercises: [{ exerciseId: bench.id, order: 0, sets: [{ isWarmup: false, weightKg: 60, reps: 8 }] }] });
  await repo.saveAiLink({ url: 'https://a.workers.dev', key: 'k', auto: true });
  tracks = [{ stop: vi.fn() }]; getUserMedia = vi.fn(async () => ({ getTracks: () => tracks }));
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
});
afterEach(() => { vi.unstubAllGlobals(); Reflect.deleteProperty(navigator, 'mediaDevices'); });
const open = () => render(<EntryModal date={DAY} onClose={() => {}} />);
const speak = async () => { fireEvent.click(await screen.findByRole('button', { name: '🎤 말하기' })); fireEvent.click(await screen.findByRole('button', { name: '다 말했어요' })); };
const TEXT = '벤치프레스 65에 8회 3세트';

test('말하면 받아 적고 이어서 기록한다', async () => {
  server({ text: TEXT, sure: true }); open(); await speak();
  expect(within(await screen.findByRole('group', { name: '기록했어요' })).getByText(/65kg × 8,8,8/)).toBeInTheDocument();
  expect(sent.map((s) => s.path)).toEqual(['/v1/listen', '/v1/parse']);
  expect(sent[0].body).toEqual({ v: 1, audio: 'QUJD', names: ['벤치프레스', '바벨 스쿼트'] });
  expect(sent[1].body.text).toBe(TEXT);
  expect(tracks[0].stop).toHaveBeenCalled();
});
test('숫자가 또렷하지 않으면 확인받는다', async () => {
  server({ text: TEXT, sure: false }); open(); await speak();
  expect(within(await screen.findByRole('group', { name: '알아들은 내용' })).getByText(/또렷하게 들리지 않았어요/)).toBeInTheDocument();
  expect(screen.queryByRole('group', { name: '기록했어요' })).toBeNull();
});
test.each<[string, object | number, RegExp]>([['말소리 없음', { text: '', sure: true }, /말소리를 듣지 못했어요/], ['사용량', 429, /사용량을 다 썼어요/], ['예전 서버', 404, /연결하지 못했어요/]])('안 되면 알리고 다시 누를 수 있다: %s', async (_, heard, want) => {
  server(heard); open(); await speak();
  expect(await screen.findByRole('alert')).toHaveTextContent(want);
  expect(screen.getByRole('button', { name: '🎤 말하기' })).toBeEnabled();
});
test('마이크를 허락하지 않으면 키보드로 안내한다', async () => {
  getUserMedia.mockRejectedValue(new Error('NotAllowedError')); open();
  fireEvent.click(await screen.findByRole('button', { name: '🎤 말하기' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/마이크를 쓸 수 없어요/);
});
test('취소하면 마이크를 끄고, 늦게 온 글은 버린다', async () => {
  let go!: () => void; server({ text: TEXT, sure: true }, new Promise<void>((r) => { go = r; })); open(); await speak();
  await waitFor(() => expect(sent).toHaveLength(1));
  fireEvent.click(screen.getByRole('button', { name: '취소' }));
  await act(async () => { go(); await new Promise((r) => setTimeout(r, 30)); });
  expect(screen.getByLabelText('운동 추가')).toHaveValue('');
  fireEvent.click(screen.getByRole('button', { name: '🎤 말하기' }));
  fireEvent.click(await screen.findByRole('button', { name: '취소' }));
  expect(tracks[0].stop).toHaveBeenCalledTimes(2);
  expect(sent).toHaveLength(1);
});
test('창을 닫으면 마이크를 끈다', async () => {
  const { unmount } = open();
  fireEvent.click(await screen.findByRole('button', { name: '🎤 말하기' })); await screen.findByText('듣고 있어요…');
  unmount();
  expect(tracks[0].stop).toHaveBeenCalled();
});
test('AI를 연결하지 않았거나 녹음할 수 없으면 버튼이 없다', async () => {
  await repo.clearAiLink(); const { unmount } = open(); await screen.findByLabelText('운동 추가');
  expect(screen.queryByRole('button', { name: '🎤 말하기' })).toBeNull(); unmount();
  await repo.saveAiLink({ url: 'https://a.workers.dev', key: 'k', auto: true }); vi.stubGlobal('MediaRecorder', undefined);
  open(); await screen.findByLabelText('운동 추가'); await new Promise((r) => setTimeout(r, 30));
  expect(screen.queryByRole('button', { name: '🎤 말하기' })).toBeNull();
});
