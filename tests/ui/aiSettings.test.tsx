import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { db } from '../../src/data/db';
import { repo } from '../../src/data/repo';
import { SettingsScreen } from '../../src/ui/settings/SettingsScreen';

beforeEach(async () => { await db.delete(); await db.open(); });
afterEach(() => { vi.unstubAllGlobals(); });
const answer = (status: number, body: object = {}) => { const f = vi.fn(async () => new Response(JSON.stringify(body), { status })); vi.stubGlobal('fetch', f); return f; };
const fill = async (url = 'a.workers.dev', key = ' my-key ') => {
  render(<SettingsScreen />);
  fireEvent.change(await screen.findByLabelText('서버 주소'), { target: { value: url } });
  fireEvent.change(screen.getByLabelText('접속 키'), { target: { value: key } });
  fireEvent.click(screen.getByRole('button', { name: '연결 확인' }));
};

test('확인되면 저장하고, 바로 기록은 켜진 채로 시작한다', async () => {
  answer(200, { ok: true });
  await fill();
  expect(await screen.findByText('연결됨')).toBeInTheDocument();
  expect(await repo.getAiLink()).toEqual({ url: 'https://a.workers.dev', key: 'my-key', auto: true });
  expect(screen.queryByLabelText('접속 키')).toBeNull();
  fireEvent.click(screen.getByLabelText('확실하면 확인 없이 바로 기록'));
  await waitFor(async () => expect((await repo.getAiLink())?.auto).toBe(false));
});
test.each<[number, RegExp]>([[401, /접속 키가 맞지 않아요/], [500, /서버에 연결하지 못했어요/]])('안 되면 저장하지 않고 이유를 알린다: %i', async (status, text) => {
  answer(status);
  await fill();
  expect(await screen.findByText(text)).toBeInTheDocument();
  expect(await repo.getAiLink()).toBeNull();
  expect(screen.getByLabelText('접속 키')).toHaveValue(' my-key ');
});
test('주소가 이상하면 키를 보내지 않는다', async () => {
  const f = answer(200, { ok: true });
  await fill('http://a.workers.dev');
  expect(await screen.findByText(/https로 시작하는 주소/)).toBeInTheDocument();
  expect(f).not.toHaveBeenCalled();
});
test('연결을 끊으면 키를 지운다', async () => {
  await repo.saveAiLink({ url: 'https://a.workers.dev', key: 'k', auto: true });
  render(<SettingsScreen />);
  fireEvent.click(await screen.findByRole('button', { name: '연결 끊기' }));
  expect(await screen.findByLabelText('접속 키')).toHaveValue('');
  expect(await repo.getAiLink()).toBeNull();
});
