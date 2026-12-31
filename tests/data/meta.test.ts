import { buildBackup } from '../../src/data/backup';
import { db } from '../../src/data/db';
import { repo } from '../../src/data/repo';

beforeEach(async () => { await db.delete(); await db.open(); });
const DAY = '2026-12-31';
const draft = { date: DAY, routineId: null, isDeload: false, memo: 'm', exercises: [] };

test('접속 키는 백업에 들어가지 않는다', async () => {
  await repo.saveAiLink({ url: 'https://a.workers.dev', key: 'top-secret', auto: true });
  expect(await repo.getAiLink()).toEqual({ url: 'https://a.workers.dev', key: 'top-secret', auto: true });
  expect(JSON.stringify(await buildBackup())).not.toContain('top-secret');
  await repo.clearAiLink();
  expect(await repo.getAiLink()).toBeNull();
});
test('고른 이름을 기억하고 잊는다', async () => {
  await repo.saveAliases({ 사레레: 'a' }); await repo.saveAliases({ 턱걸이: 'b' });
  expect(await repo.getAliases()).toEqual({ 사레레: 'a', 턱걸이: 'b' });
  await repo.forgetAliases(['사레레']);
  expect(await repo.getAliases()).toEqual({ 턱걸이: 'b' });
});
test('미리 채운 값은 그 날짜에만 돌려준다', async () => {
  await repo.saveEntry(draft, { 'base:a': '[]' });
  expect(await repo.getPrefilled(DAY)).toEqual({ 'base:a': '[]' });
  expect(await repo.getPrefilled('2026-12-30')).toEqual({});
  await repo.saveEntry(draft);
  expect(await repo.getPrefilled(DAY)).toEqual({ 'base:a': '[]' });
});
