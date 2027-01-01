import { useLiveQuery } from 'dexie-react-hooks';
import { db } from './db';
import type { BaseRecord, Entry, Exercise, ISODate, Routine, RoutineItem, Settings } from '../types';
import { DEFAULT_INCREMENT_KG, DEFAULT_SETTINGS } from '../types';
import type { AiLink } from '../ai/client';
import { checkWish, DEFAULT_WISH, type Wish } from '../ai/suggest';

export type EntryDraft = Pick<Entry, 'date' | 'routineId' | 'isDeload' | 'memo' | 'exercises' | 'sessions'>;
type Input<T extends BaseRecord> = Omit<T, keyof BaseRecord> & Partial<BaseRecord>;

export type NewExerciseInput = Pick<Exercise, 'name' | 'type' | 'measure' | 'primaryMuscles'>;
/** 등록할 루틴. 운동은 id 또는 새로 만들 운동 */
export type PlannedRoutine = Pick<Routine, 'name' | 'kind' | 'intensity' | 'sessions'> & { items: (Omit<RoutineItem, 'exerciseId'> & { exercise: string | NewExerciseInput })[] };

const notDeleted = <T extends BaseRecord>(r: T) => !r.deletedAt;
const normName = (s: string) => s.trim().toLowerCase();

/** 단조 증가 시각: 같은 ms에 두 번 저장해도 updatedAt이 커진다 */
let lastNow = 0;
function now(): number {
  lastNow = Math.max(Date.now(), lastNow + 1);
  return lastNow;
}

function stamp<T extends BaseRecord>(input: Input<T>, existing?: T): T {
  const t = now();
  const { deletedAt: _drop, ...rest } = input as Input<T> & { deletedAt?: number };
  return {
    ...(rest as object),
    id: existing?.id ?? input.id ?? crypto.randomUUID(),
    createdAt: existing?.createdAt ?? input.createdAt ?? t,
    updatedAt: t,
  } as T;
}

async function archive(routines: Routine[]): Promise<void> {
  const at = now();
  for (const r of routines) await db.routines.update(r.id, { archivedAt: at, updatedAt: at });
}

/** 단위를 바꿀 때 루틴 목표 범위 기본값 */
export const DEFAULT_RANGE = { reps: { min: 8, max: 10 }, seconds: { min: 30, max: 60 } } as const;

export const isEmptyDraft = (d: EntryDraft) => d.routineId === null && d.memo.trim() === '' && d.exercises.length === 0 && !d.sessions?.length;

/** meta에는 이 기기에서만 쓰는 값을 둔다. 백업에 들어가지 않는다 */
const readMeta = async <T>(key: string, empty: T): Promise<T> => ((await db.meta.get(key))?.value as T | undefined) ?? empty;
/** 미리 채운 세트(운동 키 → 세트 JSON). 그대로면 직접 적은 값이 아니다 */
export type Prefilled = Record<string, string>;

export const repo = {
  async listExercises(opts?: { includeDeleted?: boolean }): Promise<Exercise[]> {
    const all = await db.exercises.toArray();
    return opts?.includeDeleted ? all : all.filter(notDeleted);
  },
  getExercise: (id: string) => db.exercises.get(id),
  async findExerciseByName(name: string): Promise<Exercise | undefined> {
    const n = normName(name);
    return (await db.exercises.toArray()).find((e) => notDeleted(e) && normName(e.name) === n);
  },
  async saveExercise(input: Input<Exercise>): Promise<Exercise> {
    const existing = input.id ? await db.exercises.get(input.id) : undefined;
    const rec = stamp<Exercise>({ ...input, name: input.name.trim() }, existing);
    await db.exercises.put(rec);
    return rec;
  },
  /**
   * 운동의 세는 방식(횟수/시간)을 바꾼다. 그 운동이 든 루틴의 목표 범위는 새 단위의 기본값으로 바꾼다
   * (8~10회가 8~10초로 읽히지 않게). 바뀐 루틴 수를 돌려준다.
   */
  async changeMeasure(id: string, measure: 'reps' | 'seconds'): Promise<number> {
    return db.transaction('rw', db.exercises, db.routines, async () => {
      const ex = await db.exercises.get(id);
      if (!ex || (ex.measure ?? 'reps') === measure) return 0;
      await db.exercises.put({ ...ex, measure, updatedAt: now() });
      const range = DEFAULT_RANGE[measure];
      let changed = 0;
      for (const r of await db.routines.toArray()) {
        if (r.deletedAt || !r.items.some((i) => i.exerciseId === id)) continue;
        const items = r.items.map((i) => (i.exerciseId === id ? { ...i, targetRepsMin: range.min, targetRepsMax: range.max, startWeightKg: undefined, startReps: i.startReps && range.min } : i));
        await db.routines.put({ ...r, items, updatedAt: now() });
        changed++;
      }
      return changed;
    });
  },
  async deleteExercise(id: string): Promise<void> {
    await db.exercises.update(id, { deletedAt: now(), updatedAt: now() });
  },

  async listRoutines(opts?: { includeDeleted?: boolean }): Promise<Routine[]> {
    const all = await db.routines.toArray();
    return (opts?.includeDeleted ? all : all.filter((r) => notDeleted(r) && !r.archivedAt)).sort((a, b) => a.order - b.order);
  },
  async saveRoutine(input: Input<Routine>): Promise<Routine> {
    const existing = input.id ? await db.routines.get(input.id) : undefined;
    const rec = stamp<Routine>(input, existing);
    await db.routines.put(rec);
    return rec;
  },
  async deleteRoutine(id: string): Promise<void> {
    await db.routines.update(id, { deletedAt: now(), updatedAt: now() });
  },
  /**
   * 추천 루틴을 한 번에 등록한다. replace면 지금 순환을 모두 보관하고, append면 뒤에 붙인다.
   * 새 운동은 같은 이름이 있으면 그것을 쓴다. 중간에 실패하면 아무것도 바뀌지 않는다.
   */
  async registerPlan(plan: PlannedRoutine[], mode: 'replace' | 'append'): Promise<void> {
    await db.transaction('rw', db.exercises, db.routines, async () => {
      const idOf = async (e: string | NewExerciseInput): Promise<string> => {
        if (typeof e !== 'string') return ((await repo.findExerciseByName(e.name)) ?? (await repo.saveExercise({ ...e, incrementKg: DEFAULT_INCREMENT_KG, secondaryMuscles: [], note: '' }))).id;
        const ex = await db.exercises.get(e);
        if (!ex || ex.deletedAt) throw new Error('지워진 운동이 있음');
        return e;
      };
      const current = await repo.listRoutines();
      if (mode === 'replace') await archive(current);
      let order = mode === 'replace' ? 0 : Math.max(-1, ...current.map((r) => r.order)) + 1;
      for (const r of plan) {
        const items: RoutineItem[] = [];
        for (const { exercise, ...i } of r.items) items.push({ ...i, exerciseId: await idOf(exercise) });
        await repo.saveRoutine({ ...r, items, order: order++ });
      }
    });
  },
  /** 지금 순환을 보관하고, 그때 함께 보관했던 루틴을 원래 순서로 되살린다 */
  async restoreCycle(archivedAt: number): Promise<void> {
    await db.transaction('rw', db.routines, async () => {
      const back = (await db.routines.toArray()).filter((r) => notDeleted(r) && r.archivedAt === archivedAt);
      if (!back.length) return;
      await archive(await repo.listRoutines());
      for (const r of back) await db.routines.update(r.id, { archivedAt: undefined, updatedAt: now() });
    });
  },
  /** 보관한 루틴 하나를 지금 순환 맨 뒤에 붙인다 */
  async restoreRoutine(id: string): Promise<void> {
    await db.transaction('rw', db.routines, async () => {
      const order = Math.max(-1, ...(await repo.listRoutines()).map((r) => r.order)) + 1;
      await db.routines.update(id, { archivedAt: undefined, order, updatedAt: now() });
    });
  },
  async reorderRoutines(ids: string[]): Promise<void> {
    await db.transaction('rw', db.routines, async () => {
      for (const [order, id] of ids.entries()) await db.routines.update(id, { order, updatedAt: now() });
    });
  },

  async getEntry(date: ISODate): Promise<Entry | undefined> {
    const e = await db.entries.where('date').equals(date).first();
    return e && notDeleted(e) ? e : undefined;
  },
  async listEntries(): Promise<Entry[]> {
    return (await db.entries.toArray()).filter(notDeleted);
  },
  /** 비어 있으면 soft delete. 같은 날짜 레코드(삭제된 것 포함)가 있으면 그 레코드를 갱신·복구한다. */
  async saveEntry(d: EntryDraft, prefilled?: Prefilled): Promise<Entry> {
    return db.transaction('rw', db.entries, db.meta, async () => {
      if (prefilled) await db.meta.put({ key: 'prefilled', value: { date: d.date, sets: prefilled } });
      const existing = await db.entries.where('date').equals(d.date).first();
      if (isEmptyDraft(d)) {
        if (existing && !existing.deletedAt) {
          const t = now();
          await db.entries.update(existing.id, { ...d, deletedAt: t, updatedAt: t });
          return { ...existing, ...d, deletedAt: t, updatedAt: t };
        }
        return existing ?? { ...stamp<Entry>(d), deletedAt: now() };
      }
      const rec = stamp<Entry>(d, existing);
      await db.entries.put(rec);
      return rec;
    });
  },

  /** 가장 최근에 저장한 날짜만 남아 있다. 없으면 모두 직접 적은 값으로 본다 */
  async getPrefilled(date: ISODate): Promise<Prefilled> {
    const p = await readMeta<{ date: ISODate; sets: Prefilled } | null>('prefilled', null);
    return p?.date === date ? p.sets : {};
  },

  /** 등록했거나 지운 받은 기록의 번호. 서버에서 지우지 못했어도 다시 보여주지 않는다 */
  getReceived: () => readMeta<string[]>('received', []),
  /** 받은 기록을 일지에 넣고 처리했다고 적는다. make가 없으면 넣지 않고 적기만 한다. 이미 처리한 기록이면 아무것도 하지 않는다 */
  async receive(id: string, date?: ISODate, make?: (base: Entry | undefined, prefilled: Prefilled) => EntryDraft, aliases: Record<string, string> = {}): Promise<void> {
    await db.transaction('rw', db.entries, db.meta, async () => {
      const done = await repo.getReceived();
      if (done.includes(id)) return;
      if (date && make) await repo.saveEntry(make(await repo.getEntry(date), await repo.getPrefilled(date)));
      if (Object.keys(aliases).length) await repo.saveAliases(aliases);
      await db.meta.put({ key: 'received', value: [...done, id].slice(-200) });
    });
  },

  /** 마지막으로 고른 루틴 추천 조건 */
  getWish: async (): Promise<Wish> => checkWish(await readMeta<unknown>('wish', null)) ?? DEFAULT_WISH,
  async saveWish(wish: Wish): Promise<void> { await db.meta.put({ key: 'wish', value: wish }); },

  getAiLink: () => readMeta<AiLink | null>('aiLink', null),
  async saveAiLink(link: AiLink): Promise<void> { await db.meta.put({ key: 'aiLink', value: link }); },
  async clearAiLink(): Promise<void> { await db.meta.delete('aiLink'); },

  /** 말한 이름 → 고른 운동 id. "사레레"처럼 등록된 이름과 다르게 부르는 말 */
  getAliases: () => readMeta<Record<string, string>>('aliases', {}),
  async saveAliases(more: Record<string, string>): Promise<void> {
    await db.transaction('rw', db.meta, async () => { await db.meta.put({ key: 'aliases', value: { ...(await repo.getAliases()), ...more } }); });
  },
  async forgetAliases(names: string[]): Promise<void> {
    await db.transaction('rw', db.meta, async () => {
      await db.meta.put({ key: 'aliases', value: Object.fromEntries(Object.entries(await repo.getAliases()).filter(([k]) => !names.includes(k))) });
    });
  },

  /** 잘못 받아 적힌 말 → 바로잡은 이름("100스커트" → "백스쿼트"). 확인받은 것만 */
  getHeard: () => readMeta<Record<string, string>>('heard', {}),
  async saveHeard(more: Record<string, string>): Promise<void> {
    await db.transaction('rw', db.meta, async () => { await db.meta.put({ key: 'heard', value: { ...(await repo.getHeard()), ...more } }); });
  },
  async forgetHeard(words: string[]): Promise<void> {
    await db.transaction('rw', db.meta, async () => {
      await db.meta.put({ key: 'heard', value: Object.fromEntries(Object.entries(await repo.getHeard()).filter(([k]) => !words.includes(k))) });
    });
  },

  async getSettings(): Promise<Settings> {
    return (await db.settings.get('settings')) ?? { ...DEFAULT_SETTINGS, updatedAt: 0 };
  },
  async saveSettings(patch: Partial<Omit<Settings, 'id'>>): Promise<Settings> {
    const rec: Settings = { ...(await repo.getSettings()), ...patch, id: 'settings', updatedAt: now() };
    await db.settings.put(rec);
    return rec;
  },
};

/** 화면용 실시간 조회 훅 */
export const live = {
  exercises: (opts?: { includeDeleted?: boolean }) => useLiveQuery(() => repo.listExercises(opts), [opts?.includeDeleted]),
  routines: (opts?: { includeDeleted?: boolean }) => useLiveQuery(() => repo.listRoutines(opts), [opts?.includeDeleted]),
  entries: () => useLiveQuery(() => repo.listEntries(), []),
  settings: () => useLiveQuery(() => repo.getSettings(), []),
  aiLink: () => useLiveQuery(() => repo.getAiLink(), []),
  prefilled: (date: ISODate) => useLiveQuery(() => repo.getPrefilled(date), [date]),
  heard: () => useLiveQuery(() => repo.getHeard(), []),
  aliases: () => useLiveQuery(() => repo.getAliases(), []),
};
