import type { Exercise } from '../types';
import { measureOf } from '../workout/measure';
import { nameKey, ordinals, PARTICLES } from '../workout/speech';
import { splitReps, splitScheme, type Num, type Token } from '../workout/speechTokens';
import type { ParsedItem, ParseResponse } from './contract';

// 말한 낱말·숫자를 AI의 답과 하나씩 맞춰 본다. 맞지 않는 것은 모두 확인받을 이유가 된다.

// ── 낱말 ─────────────────────────────────────────────────

/** 기록할 내용이 없어 답에 없어도 되는 말 */
const EMPTY_WORDS = /^(?:했(?:는데|는데요|고|고요|어|어요|다|음|지|습니다)|하고|하고서|하고나서|그리고|그다음|그다음에|근데|그런데|마지막(?:은|엔|에|에는|으로)?|지난번보다|저번보다|전보다|(?:올|내)(?:려|려서|리고|렸고|렸어)|늘려|늘려서|줄여|줄여서|더|추가|추가로|뛰었(?:어|어요|다|고|음)|뛰고|달렸(?:어|어요|다|고|음)|달리고|들고|들었(?:어|어요|다|고)|달고|무게|횟수|운동|기록|기록해|기록해줘|모두|전부|둘다)$/;

const trim = (key: string) => { const p = PARTICLES.map(nameKey).find((x) => key.endsWith(x) && key.length > x.length + 1); return p ? key.slice(0, -p.length) : key; };
const sameName = (a: string, b: string) => { const [x, y] = [nameKey(a), nameKey(b)]; return x === y || trim(x) === y || x === trim(y); };

/** 답의 운동마다 말한 자리(낱말 번호)를 찾는다. 못 찾은 운동은 undefined, 아무 데도 쓰이지 않은 낱말은 left */
export function matchWords(tokens: Token[], res: ParseResponse): { at: (number | undefined)[]; left: string[] } {
  const used = new Set<number>();
  const at: (number | undefined)[] = res.items.map(() => undefined);
  const word = (i: number) => { const x = tokens[i]; return x?.t === 'word' ? x.text : undefined; };
  const claim = (said: string): number | undefined => {
    for (let from = 0; from < tokens.length; from++) {
      let name = '';
      for (let i = from; word(i) !== undefined && !used.has(i); i++) {
        name += word(i);
        if (sameName(name, said)) { for (let k = from; k <= i; k++) used.add(k); return from; }
      }
    }
    return undefined;
  };
  // 긴 이름부터 찾아야 "인클라인 벤치프레스"의 뒷말을 벤치프레스로 쓰지 않는다
  const order = res.items.map((_, i) => i).sort((a, b) => res.items[b].said.length - res.items[a].said.length);
  for (const i of order) at[i] = claim(res.items[i].said);
  // 같은 운동을 두 번 말했는데 하나로 묶어 답한 경우
  for (const i of order) while (claim(res.items[i].said) !== undefined);
  const heard = res.unknown.map(nameKey);
  const left = tokens.flatMap((x, i) => {
    if (x.t !== 'word' || used.has(i) || EMPTY_WORDS.test(x.text) || heard.some((h) => h.includes(nameKey(x.text)))) return [];
    if (x.text === '못했어' && word(i - 1) === '밖에') return [];
    if (x.text === '밖에' && word(i + 1) === '못했어') return [];
    if (x.text === '반' && isLong(tokens[i - 1])) return [];
    return [x.text];
  });
  return { at, left };
}

// ── 숫자 ─────────────────────────────────────────────────

type Role = 'weight' | 'delta' | 'count' | 'time' | 'distance' | 'sets' | 'total' | 'rounds';
/** 답에 든 숫자. need가 아니면 말하지 않았어도 되는 숫자(되풀이한 무게, 풀어 센 세트 수) */
interface Given { role: Role; v: number; need: boolean; ex?: Exercise; used?: boolean }
/** 말한 숫자. ways 중 하나가 답에 통째로 있어야 한다. rank가 작을수록 뜻이 분명해 먼저 맞춘다 */
interface Said { text: string; ways: number[][]; rank: number; fits: (g: Given) => boolean }

const SECONDS = { hour: 3600, min: 60, sec: 1 } as const;
type Time = Num & { unit: keyof typeof SECONDS };
const isTime = (x: Token | undefined): x is Time => x?.t === 'num' && (x.unit === 'hour' || x.unit === 'min' || x.unit === 'sec');
const isLong = (x: Token | undefined): x is Time => isTime(x) && x.unit !== 'sec';
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
const inSeconds = (ex: Exercise | undefined) => !!ex && (ex.type === 'cardio' || measureOf(ex) === 'seconds');
/** 단위 없이 말한 숫자는 그 운동이 세는 단위로만 읽는다 */
const natural = (g: Given) => (g.role === 'time' ? inSeconds(g.ex) : g.role === 'count' && !inSeconds(g.ex));

const UP = /^(?:올|늘|더|추가|증|무겁|높)/; const DOWN = /^(?:내려|내리|내렸|줄|덜|감|빼|가볍|낮)/;
const TO = /(?:kg|킬로그램|키로그램|킬로|키로)(?:으로|로|까지)$/;

/** "5키로 올려서"처럼 차이를 말한 숫자면 그 부호. 방향을 모르면 0, 차이가 아니면 undefined */
function change(tokens: Token[], i: number): number | undefined {
  const x = tokens[i] as Num;
  if (x.unit === 'sets' || x.unit === 'rounds' || x.unit === 'at' || TO.test(x.text)) return undefined;
  const next = tokens[i + 1]; const prev = tokens[i - 1];
  if (next?.t === 'word' && UP.test(next.text)) return 1;
  if (next?.t === 'word' && DOWN.test(next.text)) return -1;
  return prev?.t === 'word' && prev.text.endsWith('보다') ? 0 : undefined;
}

function readSaid(tokens: Token[], starts: ReadonlySet<number>): Said[] {
  const out: Said[] = [];
  // 운동마다 말한 숫자를 나눠 "1세트 …, 2세트 …"의 차례와 맨 앞에 말한 전체 세트 수를 가린다
  const segments: number[][] = [[]];
  tokens.forEach((x, i) => { if (starts.has(i) || x.t === 'kind') segments.push([]); if (x.t === 'num') segments[segments.length - 1].push(i); });
  const order = new Set<number>(); const whole = new Set<number>();
  for (const seg of segments) {
    const nums = seg.map((i) => tokens[i] as Num);
    if (ordinals(nums)) {
      const sets = seg.filter((i) => (tokens[i] as Num).unit === 'sets');
      sets.forEach((i) => order.add(i));
      out.push({ text: `${sets.length}세트`, ways: [[sets.length]], rank: 0, fits: (g) => g.role === 'total' });
    } else if (nums[0]?.v > 1 && nums.length > 1 && (nums[0].unit === 'sets' || (nums[0].unit === 'reps' && nums[0].text.includes('번')))) whole.add(seg[0]);
  }
  for (let i = 0; i < tokens.length; i++) {
    const x = tokens[i];
    if (x.t === 'unknown') {
      // "5x5"는 숫자마다 보고, "-20"의 빼기는 어떤 값으로도 쓸 수 없다
      for (const m of x.text.matchAll(/-?\d+(?:\.\d+)?/g)) out.push({ text: x.text, ways: [[Number(m[0])]], rank: 3, fits: (g) => g.role === 'weight' || g.role === 'sets' || natural(g) });
    }
    if (x.t !== 'num' || order.has(i)) continue;
    const sign = change(tokens, i);
    if (sign !== undefined) {
      const kg = !x.unit || x.unit === 'kg' || x.unit === 'kilo';
      out.push({ text: x.text, ways: [[x.v * sign]], rank: 0, fits: (g) => kg && sign !== 0 && g.role === 'delta' });
      continue;
    }
    if (isTime(x)) {
      let sec = 0; let said = ''; let by = Infinity;
      for (let y: Token | undefined = x; isTime(y) && SECONDS[y.unit] < by; y = tokens[++i]) { by = SECONDS[y.unit]; sec += y.v * by; said += (said && ' ') + y.text; }
      const half = tokens[i];
      if (by > 1 && half?.t === 'word' && half.text === '반') { sec += by / 2; said += ' 반'; } else i--;
      out.push({ text: said, ways: [[Math.round(sec)]], rank: 1, fits: (g) => g.role === 'time' });
      continue;
    }
    const all = whole.has(i); const times = x.unit === 'reps' && x.text.includes('번');
    const fits = (g: Given): boolean => {
      switch (x.unit) {
        case 'kg': return g.role === 'weight';
        case 'kilo': return g.role === 'weight' || g.role === 'distance';
        case 'at': return g.role === 'weight' || (g.ex?.type === 'bodyweight' && natural(g));
        case 'km': case 'm': return g.role === 'distance';
        case 'rounds': return g.role === 'rounds';
        case 'sets': return g.role === 'rounds' || g.role === (all ? 'total' : 'sets');
        case 'reps': return g.role === 'count' || (times && g.role === (all ? 'total' : 'sets'));
        default: return g.role === 'weight' || g.role === 'distance' || (g.role === 'sets' && g.need) || natural(g);
      }
    };
    const ways = [[x.unit === 'm' ? x.v / 1000 : x.v]];
    // 4333, 21159처럼 붙은 숫자
    if (Number.isInteger(x.v) && x.raw.length >= 3) ways.push(splitReps(x.raw), splitScheme(x.raw) ?? []);
    out.push({ text: x.text, ways: ways.filter((w) => w.length), rank: x.unit ? (times ? 2 : 1) : 3, fits });
  }
  return out.sort((a, b) => a.rank - b.rank);
}

const setsOf = (b: ParsedItem['bouts'][number]) => (b.counts.length > 1 ? b.counts.length : b.sets ?? 1);
const totalOf = (i: ParsedItem) => i.bouts.reduce((n, b) => n + setsOf(b), 0);

function readGiven(res: ParseResponse, picks: { exercise?: Exercise }[], tokens: Token[], each: boolean): Given[] {
  const out: Given[] = [];
  const saidSets = new Set(tokens.flatMap((x) => (x.t === 'num' && (x.unit === 'sets' || x.text.includes('번')) ? [x.v] : [])));
  res.items.forEach((i, k) => {
    const ex = picks[k].exercise;
    const add = (role: Role, v: number, need = true) => out.push({ role, v, ex, need: need && !(each && out.some((g) => g.role === role && near(g.v, v))) });
    const total = totalOf(i);
    const oneWeight = i.bouts.every((b) => b.weightKg === i.bouts[0].weightKg);
    if (i.weightDeltaKg !== null) add('delta', i.weightDeltaKg);
    i.bouts.forEach((b, n) => {
      // 무게를 다시 말하지 않고 횟수만 이어 말한 묶음
      if (b.weightKg !== null) add('weight', b.weightKg, i.bouts[n - 1]?.weightKg !== b.weightKg);
      // 거리 하나에 시간이 여럿이면 거리도 그만큼 기록된다
      if (b.distanceKm !== null) for (let c = 0; c < Math.max(1, b.counts.length); c++) add('distance', b.distanceKm);
      // "8개씩 3세트"를 8, 8, 8로 풀어 적은 것. 세트 수를 말했을 때만
      const spelled = saidSets.has(b.counts.length) && new Set(b.counts).size < b.counts.length;
      b.counts.forEach((v, c) => add(b.unit === 'seconds' ? 'time' : 'count', v, !(spelled && b.counts.indexOf(v) < c) && !res.sessions.some((s) => s.reps?.join() === b.counts.join())));
      const implied = b.sets === null || (b.counts.length > 1 && b.sets === b.counts.length) || (i.bouts.length > 1 && b.sets === 1) || res.sessions.some((s) => s.rounds === b.sets);
      if (b.sets !== null || b.counts.length > 1 || i.bouts.length > 1) add('sets', b.sets ?? setsOf(b), !implied || spelled);
    });
    if (i.bouts.length > 1 && oneWeight) add('sets', total, false);
    if (i.bouts.length) add('total', total, false);
  });
  for (const s of res.sessions) {
    if (s.rounds !== null) out.push({ role: 'rounds', v: s.rounds, need: s.rounds !== s.reps?.length && !res.items.some((i) => i.bouts.some((b) => b.sets === s.rounds)) });
    for (const v of s.reps ?? []) out.push({ role: 'count', v, need: true });
  }
  return out;
}

/** 말하지 않았는데 답에 있는 숫자와, 말했는데 답에 없는 숫자. each는 "각각 10개"처럼 한 번 말한 숫자를 여러 운동에 쓰는지 */
export function compareNumbers(tokens: Token[], res: ParseResponse, picks: { exercise?: Exercise }[], starts: ReadonlySet<number>, each: boolean): { invented: string[]; unused: string[] } {
  // 꼭 있어야 하는 숫자부터 맞춘다
  const given = readGiven(res, picks, tokens, each).sort((a, b) => Number(b.need) - Number(a.need));
  const take = (s: Said, want: number[]): boolean => {
    const got: Given[] = [];
    for (const v of want) {
      const g = given.find((x) => !x.used && !got.includes(x) && near(x.v, v) && s.fits(x));
      if (!g) return false;
      got.push(g);
    }
    for (const g of got) g.used = true;
    // 전체 세트 수로 말한 값은 묶음의 세트 수로 다시 적혀 있어도 된다
    if (got[0].role === 'total') for (const g of given) if (g.role === 'sets' && g.ex === got[0].ex && near(g.v, got[0].v) && isOnly(res, picks, g.ex)) g.used = true;
    return true;
  };
  const unused = readSaid(tokens, starts).filter((s) => !s.ways.some((w) => take(s, w))).map((s) => s.text);
  const invented = given.filter((g) => g.need && !g.used).map((g) => String(g.v));
  return { invented: [...new Set(invented)], unused: [...new Set(unused)] };
}

/** 그 운동을 한 묶음으로만 답했는지 */
const isOnly = (res: ParseResponse, picks: { exercise?: Exercise }[], ex: Exercise | undefined) =>
  res.items.filter((_, k) => picks[k].exercise === ex).every((i) => i.bouts.length === 1);

/** "마지막은 6개"를 앞 세트를 바꾼 것이 아니라 한 세트를 더한 것으로 읽었는지 */
export function addsLastSet(tokens: Token[], i: ParsedItem): boolean {
  if (!tokens.some((x) => x.t === 'word' && /^(?:마지막|막판)/.test(x.text))) return false;
  if (tokens.some((x) => x.t === 'num' && x.unit === 'sets' && x.v === 1)) return false;
  const last = i.bouts[i.bouts.length - 1];
  return i.bouts.length > 1 && setsOf(last) === 1 && i.bouts.slice(0, -1).some((b) => setsOf(b) > 1);
}
