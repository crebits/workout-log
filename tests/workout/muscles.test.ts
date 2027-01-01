import { musclesOf, weeklySets } from '../../src/workout/muscles';
import { block, entry, ex, w } from '../fixtures';

test.each([
  ['벤치프레스', '가슴'], ['인클라인 덤벨 컬', '이두'], ['레그컬', '하체'], ['행잉 레그레이즈', '복근'], ['체스트 서포티드 로우', '등'], ['업라이트 로우', '어깨'],
  ['백스쿼트', '하체'], ['오버헤드 스쿼트', '하체'], ['사이드 플랭크', '복근'], ['리어 델트 플라이', '어깨'], ['케이블 푸쉬다운', '삼두'], ['랫풀다운', '등'], ['사레레', '어깨'], ['데드행', '전완'], ['클로즈그립 벤치프레스', '가슴'], ['와이드그립 랫풀다운', '등'], ['스내치그립 데드리프트', '하체'], ['리버스 펙덱', '어깨'],
])('%s → %s', (name, muscle) => expect(musclesOf(ex({ name }))).toEqual([muscle]));

test('적어 둔 부위가 먼저고, 모르는 이름과 유산소는 비운다', () => {
  expect(musclesOf(ex({ name: '벤치프레스', primaryMuscles: ['삼두'] }))).toEqual(['삼두']);
  expect(musclesOf(ex({ name: '메디신볼 스로우' }))).toEqual([]);
  expect(musclesOf(ex({ name: '등산', type: 'cardio' }))).toEqual([]);
});

test('최근 4주의 주간 세트만 센다 (워밍업·디로드·앞날·옛 기록 제외)', () => {
  const bench = ex({ name: '벤치프레스' });
  const sets = [w(20, 10, true), w(60, 8), w(60, 8), w(60, 8), w(60, 8)];
  const day = (date: string, p = {}) => entry(date, { exercises: [block(bench.id, sets)], ...p });
  expect(weeklySets([bench], [day('2027-01-01'), day('2026-12-05'), day('2026-12-04'), day('2026-12-20', { isDeload: true }), day('2027-01-02')], '2027-01-01')).toEqual({ 가슴: 2 });
});
