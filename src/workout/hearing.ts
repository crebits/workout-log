import type { Exercise } from '../types';
import { nameKey, PARTICLES } from './speech';
import { tokenize } from './speechTokens';

// 받아쓰기는 운동 이름을 몰라 "백스쿼트"를 "100스커트"로 적는다. 등록된 이름 중 소리가 비슷한 것을 찾아 폰 안에서 바로잡는다.

export interface NameFix { heard: string; name: string; /** 전에 확인받은 것인지 */ known: boolean }

/** 다른 정도가 이보다 크면 다른 말로 본다 (0이면 같은 소리) */
const NEAR = 0.2;
/** 두 번째로 비슷한 이름과 이만큼은 차이 나야 고른다 */
const CLEAR = 0.05;
const MAX_WORDS = 4;

const READ: Record<string, string[]> = { 1: ['원', '일'], 2: ['투', '이'], 3: ['삼'], 4: ['사'], 5: ['오'], 6: ['육'], 7: ['칠'], 8: ['팔'], 9: ['구'], 10: ['십'], 100: ['백'], 1000: ['천'] };
/** 자주 헷갈리는 소리. 바뀌어도 절반만 다른 것으로 센다 */
const ALIKE = ['ᄇᄑ', 'ᄃᄐ', 'ᄀᄏ', 'ᄌᄎ', 'ᄂᄅ', 'ᅥᅯᅩ', 'ᅥᅳ', 'ᅮᅳ', 'ᅡᅣ', 'ᅦᅨᅰ', 'ᅵᅱᅴ', 'ᆫᆷᆼ', 'ᆮᆺᇀ', 'ᆸᇁ', 'ᆨᆿ'];
const alike = (a: string, b: string) => ALIKE.some((g) => g.includes(a) && g.includes(b));

const sounds = (key: string) => [...key.normalize('NFD')];
/** 소리가 다른 정도. 0이면 같고 1이면 전혀 다르다 */
function distance(a: string[], b: string[]): number {
  let prev = b.map((_, j) => j + 1); prev.unshift(0);
  for (let i = 0; i < a.length; i++) {
    const row = [i + 1];
    for (let j = 0; j < b.length; j++) row.push(Math.min(prev[j + 1] + 1, row[j] + 1, prev[j] + (a[i] === b[j] ? 0 : alike(a[i], b[j]) ? 0.5 : 1)));
    prev = row;
  }
  return prev[b.length] / Math.max(a.length, b.length);
}

/** 이름과, 이름에서 이어진 낱말들("바벨 스쿼트"의 "스쿼트") */
function piecesOf(name: string): string[] {
  const w = name.trim().split(/\s+/);
  return w.flatMap((_, i) => w.slice(i).map((_x, n) => w.slice(i, i + n + 1).join(' ')));
}

interface Word { at: number; end: number; text: string; kind: 'known' | 'new' | 'number' | 'skip'; /** 줄이나 쉼표 바로 뒤인지 */ first: boolean }

function wordsOf(text: string, keys: string[], single: ReadonlySet<string>): Word[] {
  const bare = (t: string) => PARTICLES.filter((p) => t.endsWith(p) && t.length > p.length + 1).map((p) => t.slice(0, -p.length));
  const known = (t: string) => [t, ...bare(t)].some((x) => { const k = nameKey(x); return k.length >= 2 ? keys.some((n) => n.includes(k)) : single.has(k); });
  return [...text.matchAll(/[\d가-힣a-z.]*[가-힣a-z\d]/gi)].map((m): Word => {
    const w = m[0];
    const got = tokenize(w);
    const [a, b] = got;
    // "100스커트"는 숫자와 낱말로 나뉜다. 단위가 붙은 숫자("12회스쿼트")는 이름이 아니다
    const glued = got.length === 2 && a.t === 'num' && !a.unit && b.t === 'word' && a.text in READ;
    const kind = known(w) ? 'known' : (got.length === 1 && a.t === 'word') || glued ? 'new'
      : got.length === 1 && a.t === 'num' && !a.unit && (a.soft || w in READ) ? 'number' : 'skip';
    return { at: m.index, end: m.index + w.length, text: w, kind, first: /(?:^|[\n,;/·.])[ \t]*$/.test(text.slice(0, m.index)) };
  });
}

const readings = (s: string): string[] => {
  const m = s.match(/^(\d+)(?!\d)(.*)$/s);
  return m && m[1] in READ ? [s, ...READ[m[1]].map((r) => r + m[2])] : [s];
};

/**
 * 등록된 운동 이름과 소리가 비슷한 말을 그 이름으로 바꾼다.
 * saved는 전에 확인받은 것(들린 말 → 이름), rejected는 이번에 아니라고 한 말
 */
export function fixNames(text: string, exercises: Exercise[], saved: Record<string, string> = {}, rejected: readonly string[] = []): { text: string; fixes: NameFix[] } {
  const src = text.normalize('NFC');
  const names = exercises.filter((e) => !e.deletedAt).map((e) => e.name);
  const keys = names.map(nameKey);
  const pieces = new Map<string, { name: string; sounds: string[] }>();
  for (const n of names) for (const piece of piecesOf(n)) { const k = nameKey(piece); if (k.length >= 2 && !pieces.has(k)) pieces.set(k, { name: piece, sounds: sounds(k) }); }
  const words = wordsOf(src, keys, new Set(names.flatMap((n) => n.split(/\s+/)).map(nameKey)));

  const best = (heard: string): { name: string; score: number } | undefined => {
    const forms = readings(heard).map((r) => sounds(nameKey(r)));
    const ranked = [...pieces.values()].map((x) => ({ name: x.name, score: Math.min(...forms.map((f) => distance(f, x.sounds))) })).sort((a, b) => a.score - b.score);
    return ranked[0] && ranked[0].score <= NEAR && !(ranked[1] && ranked[1].score - ranked[0].score < CLEAR) ? ranked[0] : undefined;
  };

  const found: { at: number; end: number; heard: string; name: string; score: number }[] = [];
  words.forEach((w, i) => {
    for (let n = 1; n <= MAX_WORDS && i + n <= words.length; n++) {
      const part = words.slice(i, i + n);
      const last = part[n - 1];
      if (n > 1 && !/^[ \t]+$/.test(src.slice(part[n - 2].end, last.at))) break;
      // 숫자는 이름의 첫 낱말일 때만("백 스커트"). "벤치 100 스커트"의 100은 무게다
      if (last.kind === 'skip' || (last.kind === 'number' && n > 1)) break;
      if (w.kind === 'number' && /^\d/.test(w.text) && !w.first) break;
      if (!part.some((x) => x.kind === 'new')) continue;
      const whole = src.slice(w.at, last.end);
      const tails = PARTICLES.filter((p) => last.text.endsWith(p) && last.text.length > p.length + 1).map((p) => p.length);
      for (const cut of [0, ...tails]) {
        const heard = whole.slice(0, whole.length - cut);
        const hit = rejected.includes(heard) ? undefined : best(heard);
        if (hit) found.push({ at: w.at, end: last.end - cut, heard, ...hit });
      }
    }
  });
  const taken: typeof found = [];
  for (const f of found.sort((a, b) => a.score - b.score || (b.end - b.at) - (a.end - a.at))) if (!taken.some((t) => f.at < t.end && t.at < f.end)) taken.push(f);
  taken.sort((a, b) => a.at - b.at);
  if (!taken.length) return { text, fixes: [] };
  let out = ''; let from = 0;
  for (const t of taken) { out += src.slice(from, t.at) + t.name; from = t.end; }
  return { text: out + src.slice(from), fixes: taken.map(({ heard, name }) => ({ heard, name, known: Object.hasOwn(saved, heard) && saved[heard] === name })) };
}
