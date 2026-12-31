import type { SessionKind } from '../types';

/** 숫자 뒤에 붙는 말. at은 "60에"처럼 무게를 가리키는 조사, kilo는 유산소면 거리·아니면 무게 */
export type Unit = 'kg' | 'kilo' | 'km' | 'm' | 'reps' | 'sets' | 'rounds' | 'sec' | 'min' | 'hour' | 'at';
export interface Num { t: 'num'; v: number; raw: string; unit?: Unit; text: string; /** 한 글자 한글 숫자라 이름의 일부일 수 있음 */ soft?: boolean }
export type Token = Num | { t: 'word'; text: string } | { t: 'kind'; kind: SessionKind; text: string } | { t: 'sep' } | { t: 'unknown'; text: string };

const UNITS: [string, Unit][] = ([
  ['킬로그램', 'kg'], ['키로그램', 'kg'], ['킬로미터', 'km'], ['키로미터', 'km'], ['킬로', 'kilo'], ['키로', 'kilo'], ['kg', 'kg'], ['km', 'km'],
  ['미터', 'm'], ['m', 'm'], ['회', 'reps'], ['번', 'reps'], ['개', 'reps'], ['렙', 'reps'], ['reps', 'reps'], ['rep', 'reps'],
  ['세트', 'sets'], ['셋트', 'sets'], ['셋', 'sets'], ['sets', 'sets'], ['set', 'sets'], ['라운드', 'rounds'], ['바퀴', 'rounds'], ['rounds', 'rounds'], ['round', 'rounds'],
  ['초', 'sec'], ['sec', 'sec'], ['s', 'sec'], ['시간', 'hour'], ['분', 'min'], ['min', 'min'],
] as [string, Unit][]).sort((a, b) => b[0].length - a[0].length);
const PARTICLE = /^(?:으로|로|씩|에|을|를|은|는|이|가|도|만|동안|하고|이랑|랑)+$/;
const AT = /^(?:에|의|으로|로|에서)$/;

/** 기록할 내용이 없는 말 */
export const FILLER: ReadonlySet<string> = new Set(['그리고', '다음', '다음에', '다음은', '하고', '이랑', '랑', '했어', '했어요', '했고', '했다', '했음', '함', '완료', '끝', '오늘', '각각', '각', '씩', '총', '세션', '세션에', '세션은']);
const KINDS: [RegExp, SessionKind][] = [
  [/^(?:워밍업|웜업|워밍엎)/, 'warmup'], [/^(?:스트렝스|스트랭스|스트렝쓰|스트렝쎄)/, 'strength'], [/^(?:슈퍼|수퍼)(?:세트|셋트|셋)/, 'superset'],
  [/^(?:서킷|써킷)/, 'circuit'], [/^(?:메트콘|멧콘|매트콘)/, 'metcon'], [/^(?:유산소|카디오)/, 'cardio'],
];

const SINO = '일이삼사오육칠팔구';
const NATIVE_TENS = ['열', '스물', '서른', '마흔', '쉰', '예순', '일흔', '여든', '아흔'];
const NATIVE_ONES: Record<string, number> = { 하나: 1, 한: 1, 둘: 2, 두: 2, 셋: 3, 세: 3, 넷: 4, 네: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9 };

/** 한글 숫자 낱말 전체가 숫자일 때만 값을 돌려준다: 육십 → 60, 백이십 → 120, 열두 → 12, 육십이점오 → 62.5 */
export function koreanNumber(s: string): number | undefined {
  const dot = s.match(/^(.+)점([일이삼사오육칠팔구])$/);
  if (dot) { const n = koreanNumber(dot[1]); return n === undefined ? undefined : n + (SINO.indexOf(dot[2]) + 1) / 10; }
  if (s === '스무') return 20;
  const m = s.match(/^(?:([이삼사오육칠팔구])?(백))?(?:([이삼사오육칠팔구])?(십))?([일이삼사오육칠팔구])?$/);
  const d = (c: string | undefined) => (c ? SINO.indexOf(c) + 1 : 1);
  if (m && s) return (m[2] ? d(m[1]) * 100 : 0) + (m[4] ? d(m[3]) * 10 : 0) + (m[5] ? d(m[5]) : 0);
  const ti = NATIVE_TENS.findIndex((t) => s.startsWith(t));
  const rest = ti < 0 ? s : s.slice(NATIVE_TENS[ti].length);
  if (rest === '') return ti < 0 ? undefined : (ti + 1) * 10;
  const one = Object.hasOwn(NATIVE_ONES, rest) ? NATIVE_ONES[rest] : undefined;
  return one === undefined ? undefined : (ti + 1) * 10 + one;
}

/** 낱말 앞의 단위를 떼어 낸다. 뒤에 남은 말이 조사면 버린다 */
function takeUnit(s: string, whole: boolean): { unit: Unit; rest: string } | undefined {
  for (const [name, unit] of UNITS) {
    if (!s.startsWith(name)) continue;
    const rest = s.slice(name.length);
    if (rest === '' || PARTICLE.test(rest)) return { unit, rest: '' };
    if (FILLER.has(rest) || (!whole && !/^[a-z]/.test(name))) return { unit, rest };
  }
  return undefined;
}

/** 낱말이 세션 종류나 한글 숫자로 읽히는지. 그런 낱말이 든 운동 이름은 먼저 묶어 둬야 한다 */
export const readsAsOther = (w: string) => koreanNumber(w) !== undefined || KINDS.some(([re]) => w.match(re)?.[0] === w);

/**
 * 글을 낱말·숫자·세션 이름으로 나눈다.
 * isName은 등록된 운동 이름과 똑같은 말인지, inName은 이어진 낱말이 등록된 이름의 일부인지
 */
export function tokenize(text: string, isName: (s: string) => boolean = () => false, inName: (words: string[]) => boolean = () => false): Token[] {
  const src = text.normalize('NFC').toLowerCase()
    // 받아쓰기가 4333을 4,333으로 적는 경우
    .replace(/(^|[^\d,.])(\d{1,3}),(\d{3})(?![\d,])/g, '$1$2$3')
    .replace(/(슈퍼|수퍼)\s+(세트|셋트|셋)/g, '$1$2');
  const out: Token[] = [];
  const pushWord = (w: string) => {
    if (!w || FILLER.has(w)) return;
    if (!isName(w)) {
      for (const [re, kind] of KINDS) {
        const m = w.match(re);
        if (m && /^(?:세션)?(?:에서|에는|에|은|는|으로|로)?$/.test(w.slice(m[0].length))) { out.push({ t: 'kind', kind, text: w }); return; }
      }
    }
    out.push({ t: 'word', text: w });
  };
  const re = /(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)|(\d{1,3}):(\d{2})(?!\d)|(\d+(?:\.\d+)?)|([가-힣a-z\uE000-\uF8FF]+)|([,\n;/·]|\.(?=\s|$))/g;
  let end = 0;
  for (const m of src.matchAll(re)) {
    const attached = m.index === end && m.index > 0;
    end = m.index + m[0].length;
    const prev = out[out.length - 1];
    if (m[1]) { out.push({ t: 'unknown', text: m[0] }); continue; } // 5x5는 횟수×세트인지 세트×횟수인지 알 수 없다
    if (m[3]) { out.push({ t: 'num', v: Number(m[3]) * 60 + Number(m[4]), raw: '', unit: 'sec', text: m[0] }); continue; }
    if (m[5]) {
      // "-20kg"의 빼기. 21-15-9처럼 숫자를 잇는 줄은 아니다
      const minus = src[m.index - 1] === '-' && !/\d\s*$/.test(src.slice(0, m.index - 1));
      out.push({ t: 'num', v: minus ? -Number(m[5]) : Number(m[5]), raw: m[5], text: minus ? `-${m[5]}` : m[5] }); continue;
    }
    if (m[7]) { out.push({ t: 'sep' }); continue; }
    const w = m[6];
    // 숫자 바로 뒤의 말은 단위부터 본다 (붙여 쓰면 "12회스쿼트"도 나눈다)
    if (prev?.t === 'num' && !prev.unit) {
      if (AT.test(w)) { prev.unit = 'at'; prev.soft = false; prev.text += w; continue; }
      const u = takeUnit(w, !attached);
      if (u) { prev.unit = u.unit; prev.soft = false; prev.text += w.slice(0, w.length - u.rest.length); pushWord(u.rest); continue; }
    }
    if (isName(w)) { out.push({ t: 'word', text: w }); continue; }
    const k = koreanToken(w);
    if (k) out.push(k); else pushWord(w);
  }
  // "백 익스텐션", "한 팔 로우"의 백·한·팔은 이름의 일부다
  for (let i = out.length - 1; i >= 0; i--) {
    const x = out[i]; const before = out[i - 1];
    if (x.t === 'num' && x.v < 0) { out[i] = { t: 'unknown', text: x.text }; continue; }
    if (x.t === 'num' && x.soft) {
      const words = [x.text];
      let hit = false;
      for (let k = i + 1; !hit && out[k]?.t === 'word'; k++) { words.push((out[k] as { text: string }).text); hit = inName(words); }
      if (hit) { out[i] = { t: 'word', text: x.text }; continue; }
    }
    if (x.t === 'num' && x.soft && out[i + 1]?.t === 'word' && !(before?.t === 'num' && (!before.unit || before.unit === 'at') && !before.soft)) out[i] = { t: 'word', text: x.text };
  }
  return out;
}

function koreanToken(w: string): Num | undefined {
  for (let i = w.length; i > 0; i--) {
    const v = koreanNumber(w.slice(0, i));
    if (v === undefined) continue;
    const rest = w.slice(i);
    const num: Num = { t: 'num', v, raw: String(v), text: w };
    if (rest === '') return { ...num, ...(w.length === 1 ? { soft: true } : {}) };
    if (AT.test(rest)) return v >= 10 ? { ...num, unit: 'at' } : undefined;
    const u = takeUnit(rest, true);
    // "이번에"는 2번이 아니다
    if (u && u.rest === '' && !(rest.startsWith('번') && i === 1 && SINO.includes(w[0]))) return { ...num, unit: u.unit };
  }
  return undefined;
}

/** 붙여 말한 횟수: 4333 → 4,3,3,3 / 1088 → 10,8,8. 나눌 수 없으면 그대로 */
export function splitReps(raw: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < raw.length;) {
    if (raw[i] === '0') return [Number(raw)];
    const two = i + 1 < raw.length && (raw[i] === '1' || raw[i + 1] === '0');
    out.push(Number(raw.slice(i, i + (two ? 2 : 1))));
    i += two ? 2 : 1;
  }
  return out;
}

/** 붙여 적힌 공통 횟수: 21159 → 21,15,9. 일정하게 줄어드는 경우만 */
export function splitScheme(raw: string): number[] | undefined {
  const walk = (at: number, got: number[]): number[] | undefined => {
    if (at === raw.length) return got.length >= 3 ? got : undefined;
    if (raw[at] === '0') return undefined;
    for (const len of [2, 1]) {
      if (at + len > raw.length) continue;
      const n = Number(raw.slice(at, at + len));
      const k = got.length;
      if (n > 50 || (k > 0 && n >= got[k - 1]) || (k > 1 && got[k - 1] - n !== got[k - 2] - got[k - 1])) continue;
      const r = walk(at + len, [...got, n]);
      if (r) return r;
    }
    return undefined;
  };
  return walk(0, []);
}
