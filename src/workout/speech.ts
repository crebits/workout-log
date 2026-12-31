import type { Entry, EntryExercise, Exercise, ISODate, Session, SessionKind, WorkoutSet } from '../types';
import { measureOf, toMeasure, withCount } from './measure';
import { DEFAULT_SET_COUNT, isValidSetCount, lastWorking, MAX_SET_COUNT } from './quickAdd';
import {
  applyReps, arrange, blockKey, countsReps, DEFAULT_ROUNDS, defaultMode, follows, hasSeconds, losesInRounds, MAX_ROUNDS, newSession, repsOf, resizeReps, sessionOf, toRounds, toSets,
} from './sessions';
import { readsAsOther, splitReps, splitScheme, tokenize, type Num, type Token } from './speechTokens';

export interface SpeechContext {
  exercises: Exercise[]; entries: Entry[]; date: ISODate;
  /** 오늘 일지 */
  sessions: Session[]; blocks: EntryExercise[];
  /** 말한 칸이 있는 세션 */
  sessionId: string;
  /** 사용자가 직접 고른 운동: 말한 이름 → 운동 id */
  choices?: Record<string, string>;
}

/** 말하지 않아 채운 값의 출처. now: 오늘 일지, last: 지난번, basic: 기본 3세트 */
export type Source = 'now' | 'last' | 'basic';
export interface SpeechItem {
  said: string;
  exercise?: Exercise;
  sets: WorkoutSet[];
  ownReps?: boolean;
  /** 말하지 않아 채운 값 */
  filled: { what: '무게' | '횟수' | '세트 수' | '시간' | '거리'; from: Source }[];
  /** 그 세션에 이미 있는 같은 운동 */
  existing?: EntryExercise;
  notes: string[];
}
export interface SpeechGroup {
  /** 말한 내용을 반영한 세션. 새로 만들 세션의 id는 추가할 때 정한다 */
  session: Session;
  isNew: boolean;
  /** 라운드 수나 공통 횟수를 말했는지 */
  changed: boolean;
  /** 라운드로 바꾸면서 적어 둔 값이나 워밍업이 사라지는지 */
  loses: boolean;
  items: SpeechItem[];
}
export interface SpeechPlan { groups: SpeechGroup[]; unknown: string[] }

// ── 이름 찾기 ─────────────────────────────────────────────

const FOLD: Record<string, string> = { ᅢ: 'ᅦ', ᅤ: 'ᅨ', ᅫ: 'ᅰ', ᅬ: 'ᅰ', ᄁ: 'ᄀ', ᄄ: 'ᄃ', ᄈ: 'ᄇ', ᄊ: 'ᄉ', ᄍ: 'ᄌ' };
/** 비교용 이름: 띄어쓰기·기호를 빼고, 소리가 비슷한 글자(래/레, 쓰/스)를 하나로 본다 */
export const nameKey = (s: string) =>
  s.normalize('NFD').replace(/[ᅢᅤᅫᅬᄁᄄᄈᄊᄍ]/g, (c) => FOLD[c]).normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
export const PARTICLES = ['이랑', '하고', '에서', '으로', '은', '는', '을', '를', '이', '가', '도', '랑', '과', '와', '에', '로'];

/** 말한 이름에 맞는 운동을 어울리는 순서로. 조사는 그대로 찾아 없을 때만 뗀다 */
export function findExercises(said: string, ctx: SpeechContext, session: Session): Exercise[] {
  const tail = PARTICLES.find((p) => said.endsWith(p) && said.length > p.length + 1);
  for (const text of tail ? [said, said.slice(0, -tail.length)] : [said]) {
    const key = nameKey(text);
    const words = text.split(' ').map(nameKey).filter(Boolean);
    const hits = ctx.exercises.filter((e) => !e.deletedAt).filter((e) => {
      const k = nameKey(e.name);
      return k === key || (key.length >= 2 && (k.includes(key) || words.every((w) => k.includes(w))));
    });
    if (hits.length) return rank(hits, key, ctx, session);
  }
  return [];
}

export function rank(hits: Exercise[], key: string, ctx: SpeechContext, session: Session): Exercise[] {
  const latest = (id: string, kind?: SessionKind) => ctx.entries.reduce((d, e) => (!e.deletedAt && e.date > d &&
    e.exercises.some((b) => b.exerciseId === id && (!kind || (sessionOf(e.sessions, b)?.kind ?? 'general') === kind)) ? e.date : d), '');
  const score = (e: Exercise): (string | number)[] => [
    nameKey(e.name) === key ? 1 : 0,
    ctx.blocks.some((b) => b.exerciseId === e.id && b.sessionId === session.id) ? 1 : 0,
    ctx.blocks.some((b) => b.exerciseId === e.id) ? 1 : 0,
    latest(e.id, session.kind), latest(e.id), -e.name.length,
  ];
  const scored = hits.map((e) => ({ e, s: score(e) }));
  return scored.sort((a, b) => { for (let i = 0; i < a.s.length; i++) if (a.s[i] !== b.s[i]) return a.s[i] > b.s[i] ? -1 : 1; return 0; }).map(({ e }) => e);
}

// ── 문장 나누기 ───────────────────────────────────────────

interface RawItem { said: string; exercise?: Exercise; nums: Num[] }
interface RawGroup { kind?: SessionKind; session: Session; isNew: boolean; lead: Num[]; items: RawItem[] }

/** 숫자나 세션 이름이 든 이름("45도 레그프레스", "서킷 트레이닝")을 먼저 한 낱말로 묶는다 */
function protectNames(text: string, exercises: Exercise[]): { text: string; names: string[] } {
  const names = exercises.filter((e) => !e.deletedAt && (/\d/.test(e.name) || (/\s/.test(e.name.trim()) && e.name.toLowerCase().split(/\s+/).some(readsAsOther)))).map((e) => e.name).sort((a, b) => b.length - a.length);
  let out = text;
  names.forEach((n, i) => {
    const re = [...n.replace(/\s+/g, '')].map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*');
    out = out.replace(new RegExp(`(^|[^\\d가-힣])${re}(?:이랑|하고|은|는|을|를|랑)?(?![\\d가-힣])`, 'gi'), `$1 ${String.fromCharCode(0xe000 + i)} `);
  });
  return { text: out, names };
}

export function parseTokens(text: string, exercises: Exercise[]): Token[] {
  // 붙여넣은 목록의 "1. " "2) "는 순서 번호다
  const { text: safe, names } = protectNames(text.normalize('NFC').replace(/^[ \t]*\d+[.)][ \t]+/gm, ''), exercises);
  const keys = new Set(exercises.filter((e) => !e.deletedAt).map((e) => nameKey(e.name)));
  const inName = (words: string[]) => { const k = nameKey(words.join('')); return [...keys].some((n) => n.includes(k)); };
  return tokenize(safe, (s) => /[\uE000-\uF8FF]/.test(s) || keys.has(nameKey(s)), inName)
    .map((x) => (x.t === 'word' ? { ...x, text: x.text.replace(/[\uE000-\uF8FF]/g, (c) => names[c.charCodeAt(0) - 0xe000]) } : x));
}

/** 이름 찾기가 아니라 기록하는 말인지. 등록된 이름을 적는 중이면 아니다 */
export function isSpeech(text: string, exercises: Exercise[]): boolean {
  const key = nameKey(text);
  if (!key || exercises.some((e) => !e.deletedAt && nameKey(e.name).includes(key))) return false;
  if (/\n\s*\S/.test(text)) return true;
  const tokens = parseTokens(text, exercises);
  return tokens.some((x) => x.t === 'num' || x.t === 'unknown') && (/\d/.test(text) || tokens.some((x) => x.t === 'word' || x.t === 'kind'));
}

/** 말한 칸이 있는 세션 */
export const boxOf = (ctx: SpeechContext): Session => ctx.sessions.find((s) => s.id === ctx.sessionId) ?? ctx.sessions[0];

/** 그 종류로 기록할 세션: 말한 칸의 세션, 같은 종류의 마지막 세션, 없으면 새 세션 */
export function sessionFor(kind: SessionKind, ctx: SpeechContext): { session: Session; isNew: boolean } {
  const box = boxOf(ctx);
  const found = box.kind === kind ? box : ctx.sessions.filter((s) => s.kind === kind).pop();
  return found ? { session: found, isNew: false } : { session: { id: `new:${kind}`, kind, ...defaultMode(kind) }, isNew: true };
}

function group(tokens: Token[], ctx: SpeechContext, unknown: string[]): RawGroup[] {
  const box = boxOf(ctx);
  const groups: RawGroup[] = [{ session: box, isNew: false, lead: [], items: [] }];
  let words: string[] = [];
  const endName = () => {
    if (!words.length) return;
    const g = groups[groups.length - 1];
    for (const said of splitNames(words, ctx, g.session)) g.items.push({ ...said, nums: [] });
    words = [];
  };
  for (const x of tokens) {
    if (x.t === 'word') { words.push(x.text); continue; }
    endName();
    const g = groups[groups.length - 1];
    if (x.t === 'unknown') unknown.push(x.text);
    if (x.t === 'num') (g.items.length ? g.items[g.items.length - 1].nums : g.lead).push(x);
    if (x.t === 'kind') {
      const next = sessionFor(x.kind, ctx);
      // "5라운드 서킷에 …"처럼 세션보다 먼저 말한 라운드 수는 그 세션 것
      const lead = g.items.length ? [] : g.lead.splice(0);
      const same = groups.find((y) => y.session.id === next.session.id);
      if (same) { groups.splice(groups.indexOf(same), 1); groups.push(same); same.lead.push(...lead); } else groups.push({ ...next, kind: x.kind, lead, items: [] });
    }
  }
  endName();
  return groups.filter((g) => g.kind || g.lead.length || g.items.length);
}

/** 이어 말한 낱말들을 운동 이름으로. 통째로 없으면 "풀업 버피"처럼 여러 운동으로 나눠 본다 */
function splitNames(words: string[], ctx: SpeechContext, session: Session): { said: string; exercise?: Exercise }[] {
  const pick = (said: string) => {
    const chosen = ctx.choices?.[said];
    return (chosen && ctx.exercises.find((e) => e.id === chosen && !e.deletedAt)) || findExercises(said, ctx, session)[0];
  };
  const whole = words.join(' ');
  const hit = pick(whole);
  if (hit) return [{ said: whole, exercise: hit }];
  const parts: { said: string; exercise: Exercise }[] = [];
  for (let i = 0; i < words.length;) {
    let n = words.length - i; let ex: Exercise | undefined;
    for (; n > 0 && !(ex = pick(words.slice(i, i + n).join(' '))); n--);
    if (!ex) return [{ said: whole }];
    parts.push({ said: words.slice(i, i + n).join(' '), exercise: ex });
    i += n;
  }
  return parts;
}

// ── 숫자 읽기 ─────────────────────────────────────────────

export interface Count { v: number; sec: boolean; text: string }
/** 같은 무게로 한 세트들 */
export interface Bout { weight?: number; counts: Count[]; sets?: number }
/** 유산소 한 구간 */
export interface Leg { duration?: number; distance?: number; sets?: number; text: string }
export interface Spoken { bouts: Bout[]; legs: Leg[] }

const MAX_REPS_ALONE = 30;
const isTime = (n: Num | undefined) => n?.unit === 'hour' || n?.unit === 'min' || n?.unit === 'sec';
const isWeightUnit = (n: Num) => n.unit === 'kg' || n.unit === 'kilo' || n.unit === 'at';

/** "1세트 60에 10회 2세트 70에 8회"의 1·2세트는 세트 수가 아니라 차례다 */
export function ordinals(nums: Num[]): boolean {
  const at = nums.flatMap((n, i) => (n.unit === 'sets' ? [i] : []));
  return at.length > 1 && at[0] === 0 && at.every((i, k) => nums[i].v === k + 1 && nums[i + 1] !== undefined && nums[i + 1].unit !== 'sets');
}

/** 시·분·초를 이어 읽어 초로. 다음에 읽을 자리도 돌려준다 */
function readTime(nums: Num[], i: number): { sec: number; text: string; next: number } {
  let sec = 0; let text = ''; let k = i;
  for (const [unit, by] of [['hour', 3600], ['min', 60], ['sec', 1]] as const) {
    if (nums[k]?.unit === unit) { sec += nums[k].v * by; text += (text && ' ') + nums[k].text; k++; }
  }
  return { sec: Math.round(sec), text, next: k };
}

function readLegs(nums: Num[], unknown: string[]): Leg[] {
  const legs: Leg[] = [{ text: '' }];
  const put = (v: Omit<Leg, 'text'>, text: string) => {
    if (Object.keys(v).some((k) => legs[legs.length - 1][k as keyof Leg] !== undefined)) legs.push({ text: '' });
    const leg = legs[legs.length - 1];
    Object.assign(leg, v); leg.text += (leg.text && ' ') + text;
  };
  for (let i = 0; i < nums.length; i++) {
    const n = nums[i];
    if (isTime(n)) { const t = readTime(nums, i); put({ duration: t.sec }, t.text); i = t.next - 1; }
    else if (n.unit === 'km' || n.unit === 'm' || n.unit === 'kilo') put({ distance: n.unit === 'm' ? n.v / 1000 : n.v }, n.text);
    else if (n.unit === 'sets' && isValidSetCount(n.v)) put({ sets: n.v }, n.text);
    else unknown.push(n.text);
  }
  return legs;
}

function readNums(ex: Exercise, nums: Num[], shared: boolean, unknown: string[]): Spoken {
  if (ex.type === 'cardio') return { bouts: [{ counts: [] }], legs: readLegs(nums, unknown) };
  const bouts: Bout[] = [{ counts: [] }];
  const cur = () => bouts[bouts.length - 1];
  const seconds = measureOf(ex) === 'seconds';
  const ordinal = ordinals(nums);
  const isCount = (n: Num) => !n.unit || n.unit === 'reps' || isTime(n);
  const firstCount = nums.findIndex(isCount); const firstWeight = nums.findIndex(isWeightUnit);
  // "8회 3세트 60kg"처럼 무게를 뒤에 말했는지
  const weightLast = !ordinal && firstCount >= 0 && firstWeight > firstCount && !(!nums[firstCount].unit && ex.type === 'weight' && nums[firstCount].v > MAX_REPS_ALONE)
    && !nums.slice(nums.findLastIndex(isWeightUnit)).some(isCount);
  const open = () => { bouts.push({ counts: [] }); };
  const setWeight = (v: number) => {
    if (cur().weight !== undefined || (cur().counts.length && !weightLast)) { if (!ordinal) open(); else if (cur().counts.length) open(); }
    cur().weight = v;
  };
  const addCounts = (vs: number[], sec: boolean, text: string) => {
    if (vs.some((v) => !Number.isInteger(v) || v < 1)) { unknown.push(text); return; }
    if (weightLast && cur().weight !== undefined) open();
    cur().counts.push(...vs.map((v) => ({ v, sec, text })));
  };

  for (let i = 0; i < nums.length; i++) {
    const n = nums[i];
    if (isTime(n)) {
      const t = readTime(nums, i);
      addCounts([t.sec], true, t.text); i = t.next - 1;
    } else if (n.unit === 'km' || n.unit === 'm') {
      unknown.push(n.text);
    } else if (n.unit === 'sets') {
      if (ordinal) {
        // 무게를 다시 말하지 않으면 앞 세트의 무게를 잇는다
        const before = cur().weight;
        if (n.v > 1) open();
        cur().sets = 1; if (before !== undefined) cur().weight = before;
      } else {
        if (weightLast && cur().weight !== undefined && cur().sets !== undefined) open();
        if (isValidSetCount(n.v) && cur().sets === undefined) cur().sets = n.v; else unknown.push(n.text);
      }
    } else if (n.unit === 'at' && ex.type === 'bodyweight' && firstCount < 0) {
      addCounts([n.v], seconds, n.text); // "플랭크 60에 3세트"
    } else if (isWeightUnit(n)) {
      setWeight(n.v);
    } else if (n.unit === 'reps') {
      addCounts([n.v], false, n.text);
    } else {
      // 단위 없는 숫자 묶음
      let run = [n];
      while (nums[i + 1] && !nums[i + 1].unit) run.push(nums[++i]);
      const next = nums[i + 1];
      const counted = next?.unit === 'reps' || next?.unit === 'sec';
      const [first, ...rest] = run;
      const free = ex.type === 'weight' && !weightLast && (cur().weight === undefined || cur().counts.length > 0);
      const isWeight = free && (!Number.isInteger(first.v)
        || (rest.length === 0 && ((counted && first.v > next.v) || (!counted && cur().counts.length === 0 && (shared || (first.v > MAX_REPS_ALONE && splitReps(first.raw).length < 3)))))
        || (rest.length > 0 && first.v > MAX_REPS_ALONE && rest.every((r) => r.v <= MAX_REPS_ALONE || r.raw.length >= 3)));
      if (isWeight) { setWeight(first.v); run = rest; }
      for (const r of run) {
        const split = Number.isInteger(r.v) && run.length === 1 && (r.raw.length >= 3 || (r.v > MAX_REPS_ALONE && cur().weight !== undefined));
        addCounts(split ? splitReps(r.raw) : [r.v], seconds, r.text);
      }
    }
  }
  // 횟수와 시간을 함께 말하면 그 운동의 단위만 쓴다 ("버피 100개 10분"의 10분은 세트가 아니다)
  for (const b of bouts) {
    if (!b.counts.some((c) => c.sec) || !b.counts.some((c) => !c.sec)) continue;
    unknown.push(...b.counts.filter((c) => c.sec !== seconds).map((c) => c.text));
    b.counts = b.counts.filter((c) => c.sec === seconds);
  }
  return { bouts, legs: [] };
}

/** 말한 세트 수. 말하지 않았으면 0 */
function saidSets(ex: Exercise, { bouts, legs }: Spoken): number {
  const parts = ex.type === 'cardio' ? legs.map((l) => l.sets ?? 0) : bouts.map((b) => (b.counts.length > 1 ? b.counts.length : b.sets ?? 0));
  return parts.length > 1 ? parts.reduce((n, x) => n + Math.max(1, x), 0) : parts[0];
}

const weightField = (ex: Exercise) => (ex.type === 'weight' ? 'weightKg' : 'addedWeightKg');

/** 운동 하나와 그 운동에 말한 값. shared는 세션의 공통 횟수를 따르는지 */
export interface SpokenItem { said: string; exercise?: Exercise; read(shared: boolean, unknown: string[]): Spoken }

function buildItem(raw: SpokenItem, session: Session, ctx: SpeechContext, unknown: string[]): SpeechItem {
  const ex = raw.exercise;
  const item: SpeechItem = { said: raw.said, exercise: ex, sets: [], filled: [], notes: [] };
  if (!ex) return item;
  const rounds = session.mode === 'rounds' ? session.rounds ?? DEFAULT_ROUNDS : undefined;
  const cardio = ex.type === 'cardio';
  const spoken = raw.read(follows(ex, {}, session), unknown);
  const existing = ctx.blocks.find((b) => b.exerciseId === ex.id && b.sessionId === session.id);
  if (existing) item.existing = existing;

  // 말하지 않은 값은 오늘 일지에 적힌 값, 없으면 지난번 값으로 채운다
  const today = existing?.sets.filter((s) => !s.isWarmup) ?? [];
  const last = today.length ? undefined : lastWorking(ex, ctx.entries, ctx.date, { session })?.sets.map((s) => (cardio ? s : toMeasure(measureOf(ex), s)));
  const base = today.length ? today : (rounds || cardio ? last?.slice(0, 1) : last?.slice(0, MAX_SET_COUNT)) ?? [];
  const from: Source = today.length ? 'now' : 'last';
  const at = (i: number): WorkoutSet => base[Math.min(i, base.length - 1)] ?? { isWarmup: false };
  const fill = (what: SpeechItem['filled'][number]['what'], src: Source = from) => { if (!item.filled.some((f) => f.what === what)) item.filled.push({ what, from: src }); };

  if (cardio) {
    const { legs } = spoken;
    const silent = legs.every((l) => l.duration === undefined && l.distance === undefined);
    // 시간만 말했는데 지난번 거리를 채우면 하지 않은 기록이 된다. 오늘 적어 둔 값만 남긴다
    const keep = (today.length > 0 && legs.length === 1) || silent;
    // 라운드로 적으면 구간 하나만 남는다. 나머지는 버리지 않고 알린다
    if (rounds) unknown.push(...legs.slice(1).map((l) => l.text));
    const said = legs.reduce((n, l) => n + (l.sets ?? 1), 0);
    if (rounds && legs[0].sets !== undefined && legs[0].sets !== rounds) item.notes.push(`라운드 세션이라 ${rounds}라운드로 맞춰요`);
    const wide = legs.flatMap((l) => Array<Leg>(l.sets ?? 1).fill(l));
    const n = rounds ?? (legs.length === 1 && legs[0].sets === undefined ? Math.max(1, today.length) : said);
    item.sets = Array.from({ length: Math.min(n, rounds ?? MAX_SET_COUNT) }, (_, i) => {
      const l = rounds ? legs[0] : wide[Math.min(i, wide.length - 1)];
      const s: WorkoutSet = keep ? { ...at(i), isWarmup: false } : { isWarmup: false };
      if (l.duration !== undefined) s.durationSec = l.duration; else if (s.durationSec !== undefined) fill('시간');
      if (l.distance !== undefined) s.distanceKm = l.distance; else if (s.distanceKm !== undefined) fill('거리');
      return s;
    });
    return item;
  }

  const field = weightField(ex);
  const own = spoken.bouts.some((b) => b.counts.length > 0);
  for (const b of spoken.bouts) {
    let n: number;
    if (b.counts.length > 1) {
      n = b.counts.length;
      if (b.sets !== undefined && b.sets !== n) item.notes.push(`횟수를 ${n}개 말해서 ${n}세트로 적어요`);
    } else if (b.sets !== undefined) n = b.sets;
    else if (rounds) n = spoken.bouts.length > 1 ? 1 : rounds;
    else if (spoken.bouts.length > 1) n = 1;
    else if (base.length) { n = base.length; fill('세트 수'); } else { n = DEFAULT_SET_COUNT; fill('세트 수', 'basic'); }
    for (let i = 0; i < n; i++) {
      const old = at(item.sets.length);
      let s: WorkoutSet = { isWarmup: false };
      if (b.weight !== undefined) s[field] = b.weight;
      // 맨몸 운동의 추가 무게는 말했을 때만 넣고, 오늘 적어 둔 것은 남긴다
      else if (old[field] !== undefined && (ex.type === 'weight' || from === 'now')) { s[field] = old[field]; fill('무게'); }
      const c = b.counts.length ? b.counts[Math.min(i, b.counts.length - 1)] : undefined;
      if (c) s = withCount(c.sec ? 'seconds' : 'reps', s, c.v);
      else if (old.reps !== undefined || old.durationSec !== undefined) {
        if (old.reps !== undefined) s.reps = old.reps;
        if (old.durationSec !== undefined) s.durationSec = old.durationSec;
        fill('횟수');
      }
      for (const k of Object.keys(s) as (keyof WorkoutSet)[]) if (s[k] === undefined) delete s[k];
      item.sets.push(s);
    }
  }
  if (item.sets.length > MAX_SET_COUNT && !rounds) { item.sets = item.sets.slice(0, MAX_SET_COUNT); item.notes.push(`한 번에 ${MAX_SET_COUNT}세트까지만 넣어요`); }
  if (rounds) {
    const said = spoken.bouts.some((b) => b.sets !== undefined || b.counts.length > 1) || spoken.bouts.length > 1;
    if (new Set(item.sets.map((s) => s[field])).size > 1) item.notes.push('라운드 세션이라 첫 무게만 적어요');
    if (said && item.sets.length !== rounds) item.notes.push(`라운드 세션이라 ${rounds}라운드로 맞춰요`);
    item.sets = toRounds(item.sets, rounds);
    if (follows(ex, {}, session)) {
      if (own || existing?.ownReps) item.ownReps = true;
      else { item.sets = clean(applyReps(item.sets, session.reps!)); item.filled = item.filled.filter((f) => f.what !== '횟수'); }
    }
  }
  if (ex.type === 'weight' && item.sets.every((s) => s.weightKg === undefined)) item.notes.push('무게를 말하지 않았고 지난 기록도 없어요');
  const elsewhere = !existing && ctx.blocks.some((b) => b.exerciseId === ex.id);
  if (elsewhere) item.notes.push('오늘 다른 세션에도 있는 운동이에요');
  return item;
}

const clean = (sets: WorkoutSet[]) => sets.map((s) => Object.fromEntries(Object.entries(s).filter(([, v]) => v !== undefined)) as unknown as WorkoutSet);

/** 읽은 값을 기록할 내용으로. 말하지 않은 값을 채우고 라운드에 맞춘다 */
export function buildGroup(
  g: { session: Session; isNew: boolean; rounds?: number; reps?: number[]; items: SpokenItem[] }, ctx: SpeechContext, unknown: string[],
): SpeechGroup {
  const { items, reps } = g;
  let { session, rounds } = g;
  const others = ctx.blocks.filter((b) => b.sessionId === session.id);
  if (rounds === undefined && !reps && session.mode === 'rounds' && !session.reps && others.length === 0) {
    // 빈 세션에 "스쿼트 10 8 6 4"나 "4세트"라고 하면 4라운드
    const known = items.flatMap((i) => (i.exercise ? [{ ex: i.exercise, spoken: i.read(false, []) }] : []));
    const longest = Math.max(0, ...known.map((i) => saidSets(i.ex, i.spoken)));
    const legs = known.map((i) => (i.ex.type === 'cardio' ? i.spoken.legs.length : 0));
    // 구간마다 다르게 뛰었으면 세트별로 적어야 다 남는다
    if (legs.length > 0 && legs.every((n) => n > 0) && legs.some((n) => n > 1)) session = toSets(session);
    else if (longest > 0) rounds = Math.min(MAX_ROUNDS, longest);
  }
  if (rounds !== undefined || reps) {
    const n = rounds ?? reps!.length;
    const shared = reps ?? session.reps;
    session = { ...session, mode: 'rounds', rounds: n, ...(shared ? { reps: resizeReps(shared, n) } : {}) };
  }
  const built = merge(items.map((i) => buildItem(i, session, ctx, unknown)), session);
  const told = new Set(built.map((i) => i.exercise?.id));
  const cardio = (b: EntryExercise) => ctx.exercises.find((e) => e.id === b.exerciseId)?.type === 'cardio';
  const loses = g.session.mode === 'sets' && session.mode === 'rounds' && others.some((b) => (told.has(b.exerciseId)
    ? b.sets.some((s) => s.isWarmup) : b.sets.length !== session.rounds || losesInRounds(b.sets, session.rounds!, cardio(b))));
  return { session, isNew: g.isNew, changed: rounds !== undefined || !!reps, loses, items: built };
}

/** 말한 글을 기록할 내용으로. 저장하지 않고, 화면에서 확인을 받는다 */
export function interpret(text: string, ctx: SpeechContext): SpeechPlan {
  const unknown: string[] = [];
  const groups = group(parseTokens(text, ctx.exercises), ctx, unknown).map((g): SpeechGroup => {
    let rounds: number | undefined; let reps: number[] | undefined;
    const lead = g.lead.filter((n) => n.unit === 'rounds');
    // "21-15-9회 쓰러스터"처럼 끝에 단위나 조사가 붙어도 공통 횟수다
    const scheme = g.lead.filter((n) => (!n.unit || n.unit === 'reps' || n.unit === 'at') && Number.isInteger(n.v) && n.v > 0);
    if (scheme.length > 1 && scheme.slice(0, -1).every((n) => n.unit !== 'at')) reps = scheme.map((n) => n.v);
    else if (scheme.length === 1 && scheme[0].unit !== 'at') reps = splitScheme(scheme[0].raw);
    unknown.push(...g.lead.filter((n) => n.unit !== 'rounds' && !(reps && scheme.includes(n))).map((n) => n.text));
    // 라운드 수는 어디서 말하든 세션 것
    for (const n of [...lead, ...g.items.flatMap((i) => i.nums)]) {
      if (n.unit !== 'rounds') continue;
      if (Number.isInteger(n.v) && n.v >= 1 && n.v <= MAX_ROUNDS) rounds = n.v; else unknown.push(n.text);
    }
    const items = g.items.map((i): SpokenItem => {
      const nums = i.nums.filter((n) => n.unit !== 'rounds');
      return { said: i.said, exercise: i.exercise, read: (shared, un) => readNums(i.exercise!, nums, shared, un) };
    });
    return buildGroup({ session: g.session, isNew: g.isNew, rounds, reps, items }, ctx, unknown);
  });
  return { groups, unknown: [...new Set(unknown)] };
}

/** 한 문장에서 같은 운동을 두 번 말하면 세트를 잇는다. 라운드 세션은 마지막 값만 */
function merge(items: SpeechItem[], session: Session): SpeechItem[] {
  const out: SpeechItem[] = [];
  for (const i of items) {
    const k = i.exercise ? out.findIndex((o) => o.exercise?.id === i.exercise!.id) : -1;
    if (k < 0) out.push(i);
    else if (session.mode === 'rounds') out[k] = { ...i, notes: [...i.notes, '같은 운동을 두 번 말해서 마지막 값만 써요'] };
    else out[k] = { ...out[k], sets: [...out[k].sets, ...i.sets], filled: [...out[k].filled, ...i.filled.filter((f) => !out[k].filled.some((o) => o.what === f.what))], notes: [...out[k].notes, ...i.notes] };
  }
  return out;
}

export const canApply = (p: SpeechPlan) => p.groups.length > 0 && p.groups.every((g) => (g.items.length > 0 || g.changed) && g.items.every((i) => i.exercise && i.sets.length > 0));
/** 이어 붙일 운동을 가리키는 키 */
export const itemKey = (g: SpeechGroup, i: SpeechItem) => `${g.session.id}:${i.exercise?.id ?? i.said}`;

/** 확인한 내용을 일지에 넣는다. append에 든 운동은 기존 세트 뒤에 잇고, 나머지는 워밍업만 남기고 바꾼다 */
export function applySpeech(
  d: { sessions: Session[]; exercises: EntryExercise[] }, plan: SpeechPlan, append: ReadonlySet<string>, exOf: (id: string) => Exercise | undefined,
): { sessions: Session[]; exercises: EntryExercise[]; keys: string[] } {
  let { sessions, exercises } = d;
  const keys: string[] = [];
  for (const g of plan.groups) {
    const old = sessions.find((s) => s.id === g.session.id);
    const session: Session = g.isNew ? { ...g.session, id: newSession(g.session.kind).id } : g.session;
    sessions = g.isNew ? [...sessions, session] : sessions.map((s) => (s.id === session.id ? session : s));
    const told = new Set(g.items.map((i) => i.exercise!.id));
    // 말하지 않은 운동도 바뀐 라운드 수와 공통 횟수에 맞춘다
    const refit = session.mode === 'rounds' && (old?.mode !== 'rounds' || old.rounds !== session.rounds || old.reps?.join() !== session.reps?.join());
    if (refit) {
      exercises = exercises.map((b) => {
        if (b.sessionId !== session.id || told.has(b.exerciseId)) return b;
        const ex = exOf(b.exerciseId);
        const nb = { ...b, sets: toRounds(b.sets, session.rounds!, ex?.type === 'cardio') };
        if (!session.reps || !countsReps(ex) || b.ownReps) return nb;
        // 공통 횟수가 새로 생겼으면 이미 적은 횟수는 따로 적은 것으로 둔다
        if (!old?.reps && (hasSeconds(b.sets) || (repsOf(nb.sets).some((n) => n !== null) && repsOf(nb.sets).join() !== session.reps.join()))) return { ...nb, ownReps: true };
        return { ...nb, sets: clean(applyReps(nb.sets, session.reps)) };
      });
    }
    for (const i of g.items) {
      const nb: EntryExercise = { exerciseId: i.exercise!.id, sessionId: session.id, order: exercises.length, ...(i.ownReps ? { ownReps: true } : {}), sets: i.sets };
      const key = blockKey(nb);
      keys.push(key);
      const was = exercises.find((b) => blockKey(b) === key);
      if (!was) { exercises = [...exercises, nb]; continue; }
      const kept = session.mode === 'rounds' ? [] : append.has(itemKey(g, i)) ? was.sets : was.sets.filter((s) => s.isWarmup);
      exercises = exercises.map((b) => (b === was ? { ...nb, order: was.order, sets: [...kept, ...i.sets] } : b));
    }
  }
  return { sessions, exercises: arrange(sessions, exercises), keys };
}
