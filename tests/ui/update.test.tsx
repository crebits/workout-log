import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { db } from '../../src/data/db';
import * as update from '../../src/platform/update';
import App from '../../src/ui/App';

/** 가짜 서비스 워커. swap은 새 버전이 이 화면을 맡은 때 */
const worker = (controlled = true) => {
  const sw = Object.assign(new EventTarget(), { controller: controlled ? {} : null, getRegistration: async () => ({ update: check }) });
  const check = vi.fn(async () => {});
  Object.defineProperty(navigator, 'serviceWorker', { value: sw, configurable: true });
  return { check, swap: () => act(() => { sw.dispatchEvent(new Event('controllerchange')); }) };
};
let reload: ReturnType<typeof vi.spyOn>;
beforeEach(async () => { await db.delete(); await db.open(); reload = vi.spyOn(update, 'reloadApp').mockImplementation(() => {}); });
afterEach(() => { Reflect.deleteProperty(navigator, 'serviceWorker'); vi.restoreAllMocks(); });

test('다시 꺼내면 새 버전이 있는지 확인한다', async () => {
  const { check } = worker(); render(<App />);
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  await waitFor(() => expect(check).toHaveBeenCalled());
});
test('달력을 보고 있으면 새 버전으로 바로 바꾼다', () => {
  const { swap } = worker(); render(<App />);
  expect(reload).not.toHaveBeenCalled();
  swap(); expect(reload).toHaveBeenCalledTimes(1);
});
test('처음 설치할 때는 다시 열지 않는다', () => {
  const { swap } = worker(false); render(<App />);
  swap(); expect(reload).not.toHaveBeenCalled();
});
test('일지를 적는 중에는 닫을 때까지 기다린다', async () => {
  const { swap } = worker(); render(<App />);
  fireEvent.click((await screen.findAllByRole('button', { name: /15일/ }))[0]);
  await screen.findByRole('dialog');
  swap(); expect(reload).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', { name: '닫기' }));
  await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
});
test('다른 화면에서는 달력으로 갈 때까지 기다린다', async () => {
  const { swap } = worker(); render(<App />);
  fireEvent.click(screen.getByRole('button', { name: /설정/ }));
  swap(); expect(reload).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /달력/ }));
  await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
});
