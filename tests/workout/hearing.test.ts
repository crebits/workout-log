import { CASES } from '../../server/eval/cases';
import { EXERCISES } from '../../server/eval/fixtures';
import { fixNames } from '../../src/workout/hearing';
import { ex } from '../fixtures';

const LIST = ['백스쿼트', '프론트 스쿼트', '벤치프레스', '인클라인 벤치프레스', '데드리프트', '루마니안 데드리프트', '사이드 레터럴 레이즈', '랫풀다운', '케틀벨 스윙', '버피', '푸시업', '레그 프레스', '레그 컬', '바벨 로우', '풀업', '45도 레그프레스'].map((name) => ex({ name }));
const fix = (text: string, list = LIST, saved = {}, rejected: string[] = []) => fixNames(text, list, saved, rejected);

test.each([
  ['100스커트 100에 5회 5세트', '백스쿼트 100에 5회 5세트'],
  ['100 스커트 80에 8회', '백스쿼트 80에 8회'],
  ['백 스커트 80에 8회', '백스쿼트 80에 8회'],
  ['100스커트는 80에 8회', '백스쿼트는 80에 8회'],
  ['오늘 100스커트 백에 다섯 개', '오늘 백스쿼트 백에 다섯 개'],
  ['프런트 스커트 60에 8회', '프론트 스쿼트 60에 8회'],
  ['배치 프레스 60에 8회', '벤치프레스 60에 8회'],
  ['인클라인 배치 프레스 50에 10회', '인클라인 벤치프레스 50에 10회'],
  ['루마니아 데드리프트 80에 8회', '루마니안 데드리프트 80에 8회'],
  ['바벨 노우 50에 8회', '바벨 로우 50에 8회'],
  ['퍼피 10개 푸시업 10개', '버피 10개 푸시업 10개'],
  ['벤치프레스 60에 8회 100스커트 100에 5회', '벤치프레스 60에 8회 백스쿼트 100에 5회'],
])('바로잡는다: %s', (text, want) => expect(fix(text).text).toBe(want));

test.each([
  '백스쿼트 100에 5회 5세트', '벤치 100에 5회 5세트', '벤치 100 스쿼트 80', '렛풀다운 50 12 10 8', '45도 레그프레스 150에 10회', '데드 120 5개 3세트',
  '커피 10개', '벤치 60에 8회 하고 샤워함', '덤벨 로우 20에 10회', '레그 익스텐션 40에 12회', '서킷 3라운드 버피 10개', '스트레칭 10분', '프론트 60에 여덟 번 세 세트', '벤치 60에 8회\n풀업 8회',
])('그대로 둔다: %s', (text) => expect(fix(text)).toEqual({ text, fixes: [] }));

test('이름의 일부만 말해도 바로잡는다', () => expect(fix('스커트 100에 5회', [ex({ name: '바벨 스쿼트' })]).text).toBe('스쿼트 100에 5회'));
test('비슷한 운동이 둘이면 고르지 않는다', () => expect(fix('바벨 코우 50에 8회', [ex({ name: '바벨 로우' }), ex({ name: '바벨 호우' })]).fixes).toEqual([]));
test('지운 운동으로 바로잡지 않는다', () => expect(fix('100스커트 100에 5회', [ex({ name: '백스쿼트', deletedAt: 1 })]).fixes).toEqual([]));

test('확인받은 것은 표시하고, 아니라고 한 것은 바꾸지 않는다', () => {
  expect(fix('100스커트 5회').fixes).toEqual([{ heard: '100스커트', name: '백스쿼트', known: false }]);
  expect(fix('100스커트 5회', LIST, { '100스커트': '백스쿼트' }).fixes[0].known).toBe(true);
  expect(fix('100스커트 5회', LIST, { '100스커트': '프론트 스쿼트' }).fixes).toEqual([{ heard: '100스커트', name: '백스쿼트', known: false }]);
  expect(fix('100스커트 5회', LIST, {}, ['100스커트'])).toEqual({ text: '100스커트 5회', fixes: [] });
});
test('시험 문장 중 알아듣던 것을 망치지 않는다', () => {
  const changed = CASES.map((c) => [c.text, fix(c.text, EXERCISES).text]).filter(([a, b]) => a !== b);
  expect(changed).toEqual([['푸쉬업 20개씩 3세트, 풀업은 8개씩 3세트', '푸시업 20개씩 3세트, 풀업은 8개씩 3세트']]);
});
