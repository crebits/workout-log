import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { live, repo, type EntryDraft, type Prefilled } from '../../data/repo';
import { computeStatus, type AppStatus } from '../../workout/status';
import { buildPrefill, type ExerciseHint } from '../../workout/prefill';
import { newPRs, type PRKey } from '../../workout/records';
import { blockKey, mergeSame, sessionOf, toSets, unwrap, wrap } from '../../workout/sessions';
import { lastResult } from '../../workout/lookup';
import { lastHint } from '../../workout/quickAdd';
import { onPageHide } from '../../platform/lifecycle';
import type { Entry, EntryExercise, Exercise, ISODate, Routine, Settings } from '../../types';

const SAVE_DELAY_MS = 300;

const setsKey = (b: EntryExercise) => JSON.stringify(b.sets);
const prefilledOf = (blocks: EntryExercise[]): Prefilled => Object.fromEntries(blocks.map((b) => [blockKey(b), setsKey(b)]));

/** 말로 기록하기 직전의 상태 */
interface Before { id: number; draft: EntryDraft; dirty: boolean; setsTouched: boolean; prefilled: Prefilled }

export interface EntryDraftState {
  ready: boolean;
  draft: EntryDraft;
  /** 루틴·운동이 확정됐는지. false면 미리 채운 상태라 메모 외에는 저장하지 않는다 */
  dirty: boolean;
  /** 마지막 저장이 실패했는지 */
  saveError: boolean;
  status: AppStatus | null;
  routines: Routine[];
  exercises: Map<string, Exercise>;
  entries: Entry[];
  settings: Settings | null;
  /** 운동 키(blockKey)별 */
  hints: Record<string, ExerciseHint>;
  trophies: Record<string, PRKey[]>;
  /** 메트콘 세션 id별 지난번 결과 */
  lastResults: Record<string, string>;
  update(fn: (d: EntryDraft) => EntryDraft, opts?: { touchesSets?: boolean }): void;
  selectRoutine(id: string | null): void;
  setDeload(on: boolean): void;
  confirmAsIs(): void;
  /** 직접 고치거나 말로 기록한 운동(blockKey). 루틴이 미리 채우기만 한 운동은 빠진다 */
  touched(): ReadonlySet<string>;
  /** 말한 내용을 기록하고, 되돌릴 때 쓸 번호를 돌려준다. keys는 말한 운동 */
  record(fn: (d: EntryDraft) => { draft: EntryDraft; keys: string[] }): number;
  /** 지금 되돌릴 수 있는 기록의 번호. 그 뒤에 일지를 고치면 null */
  undoId: number | null;
  /** 마지막으로 말한 기록을 없던 일로 한다. 메모는 그대로 둔다 */
  undo(): void;
  /** 대기 중인 저장을 실행한다. 실패하면 false */
  flush(): Promise<boolean>;
}

export function useEntryDraft(date: ISODate): EntryDraftState {
  const routinesQ = live.routines({ includeDeleted: true });
  const exercisesQ = live.exercises({ includeDeleted: true });
  const entriesQ = live.entries();
  const settingsQ = live.settings();
  const prefilledQ = live.prefilled(date);
  const loaded = prefilledQ !== undefined && routinesQ !== undefined && exercisesQ !== undefined && entriesQ !== undefined && settingsQ !== undefined;

  const routinesRef = useRef<Routine[]>([]);
  routinesRef.current = routinesQ ?? [];
  const exercises = useMemo(() => new Map((exercisesQ ?? []).map((e) => [e.id, e])), [exercisesQ]);
  const [draft, setDraft] = useState<EntryDraft>({ date, routineId: null, isDeload: false, memo: '', exercises: [] });
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;
  const [saveError, setSaveError] = useState(false);
  const [initialized, setInitialized] = useState(false);
  const setsTouched = useRef(false);
  const prefilled = useRef<Prefilled>({});
  const [before, setBefore] = useState<Before | null>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef(false);

  const status = useMemo(
    () => (loaded ? computeStatus(routinesQ!, entriesQ!, date, settingsQ!, exercises) : null),
    [loaded, routinesQ, entriesQ, date, settingsQ, exercises],
  );

  const prefillFor = useCallback(
    (routineId: string | null, deload: boolean) => {
      const routine = routinesQ?.find((r) => r.id === routineId);
      if (!routine || routine.kind === 'rest' || !settingsQ || !entriesQ) return { sessions: wrap(undefined, []).sessions, exercises: [], hints: {} };
      const filled = buildPrefill({ routine, exercises, entries: entriesQ, date, deload, settings: settingsQ });
      const { sessions, items } = wrap(filled.sessions, filled.exercises);
      // 기본 세션에 넣으면서 바뀐 키에 맞춘다 (운동 순서는 그대로)
      const hints = Object.fromEntries(items.map((b) => [blockKey(b), filled.hints[blockKey(b)] ?? filled.hints[b.exerciseId]]));
      return { sessions, exercises: items, hints };
    },
    [routinesQ, settingsQ, entriesQ, exercises, date],
  );

  // 처음 한 번: 저장된 일지가 있으면 그것, 없으면 다음 차례 루틴으로 미리 채움
  useEffect(() => {
    if (!loaded || initialized) return;
    const existing = entriesQ!.find((e) => e.date === date);
    if (existing && (existing.routineId !== null || existing.exercises.length > 0 || existing.sessions?.length)) {
      const { sessions, items } = wrap(existing.sessions, existing.exercises);
      const merged = mergeSame(items);
      // 합쳐서 라운드 수보다 세트가 많아진 세션은 세트별로 보여준다 (라운드로 두면 고칠 때 넘친 세트가 사라진다)
      const fitted = sessions.map((x) => (x.mode === 'rounds' && merged.some((b) => b.sessionId === x.id && b.sets.length > (x.rounds ?? 0)) ? toSets(x) : x));
      setDraft({ date, routineId: existing.routineId, isDeload: existing.isDeload, memo: existing.memo, sessions: fitted, exercises: merged });
      setDirty(true);
      setsTouched.current = true;
      prefilled.current = prefilledQ!;
    } else {
      const routineId = status!.nextRoutineId;
      const deload = status!.deload.active;
      const { sessions, exercises: filled } = prefillFor(routineId, deload);
      setDraft({ date, routineId, isDeload: deload, memo: existing?.memo ?? '', sessions, exercises: filled });
      prefilled.current = prefilledOf(filled);
    }
    setInitialized(true);
  }, [loaded, initialized, entriesQ, prefilledQ, date, status, prefillFor]);

  const flush = useCallback(async (): Promise<boolean> => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    if (!pending.current) return true;
    pending.current = false;
    const d = draftRef.current;
    const isRest = routinesRef.current.find((r) => r.id === d.routineId)?.kind === 'rest';
    const slim = unwrap(d.sessions, d.exercises);
    // 확정 전에는 미리 채운 루틴·운동을 저장하지 않는다 (메모만). 휴식 날은 디로드 표시를 남기지 않는다
    const toSave = dirtyRef.current ? (isRest ? { ...d, isDeload: false, exercises: [], sessions: undefined } : { ...d, sessions: slim.sessions, exercises: slim.items }) : { ...d, routineId: null, isDeload: false, exercises: [], sessions: undefined };
    try {
      await repo.saveEntry(toSave, prefilled.current);
      setSaveError(false);
      return true;
    } catch {
      pending.current = true; // 다음 변경이나 닫기 때 다시 시도
      setSaveError(true);
      return false;
    }
  }, []);

  const scheduleSave = useCallback(() => {
    pending.current = true;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { void flush(); }, SAVE_DELAY_MS);
  }, [flush]);

  useEffect(() => {
    const off = onPageHide(() => void flush());
    return () => { off(); void flush(); };
  }, [flush]);

  const update: EntryDraftState['update'] = useCallback((fn, opts) => {
    setDraft((d) => {
      const next = fn(d);
      // 고친 운동은 미리 채운 값이 아니게 된다
      const was = new Map(d.exercises.map((b) => [blockKey(b), b]));
      for (const b of next.exercises) { const old = was.get(blockKey(b)); if (!old || (old.sets !== b.sets && setsKey(old) !== setsKey(b))) delete prefilled.current[blockKey(b)]; }
      draftRef.current = next;
      return next;
    });
    if (opts?.touchesSets !== false) {
      setBefore(null);
      setsTouched.current = true;
      dirtyRef.current = true;
      setDirty(true);
    }
    scheduleSave();
  }, [scheduleSave]);

  const selectRoutine = useCallback((id: string | null) => {
    if (setsTouched.current && (draftRef.current.exercises.length > 0 || unwrap(draftRef.current.sessions, []).sessions) &&
      !window.confirm('루틴을 바꾸면 지금 적은 운동이 지난 기록으로 바뀝니다. 바꿀까요?')) return;
    const { sessions, exercises: filled } = prefillFor(id, draftRef.current.isDeload);
    const next = { ...draftRef.current, routineId: id, sessions, exercises: filled };
    setsTouched.current = false;
    prefilled.current = prefilledOf(filled);
    setBefore(null);
    setDraft(next);
    draftRef.current = next;
    if (routinesQ?.find((r) => r.id === id)?.kind === 'rest') { dirtyRef.current = true; setDirty(true); }
    if (dirtyRef.current) scheduleSave();
  }, [prefillFor, routinesQ, scheduleSave]);

  const setDeload = useCallback((on: boolean) => {
    const d = draftRef.current;
    const p = setsTouched.current ? d : prefillFor(d.routineId, on);
    const next = { ...d, isDeload: on, sessions: p.sessions, exercises: p.exercises };
    if (!setsTouched.current) prefilled.current = prefilledOf(p.exercises);
    setBefore(null);
    setDraft(next);
    draftRef.current = next;
    if (dirtyRef.current) scheduleSave();
  }, [prefillFor, scheduleSave]);

  const confirmAsIs = useCallback(() => {
    prefilled.current = {};
    setBefore(null);
    dirtyRef.current = true;
    setsTouched.current = true;
    setDirty(true);
    pending.current = true;
    void flush();
  }, [flush]);

  const touched = useCallback(() => new Set(draftRef.current.exercises.filter((b) => prefilled.current[blockKey(b)] !== setsKey(b)).map(blockKey)), []);
  const lastId = useRef(0);
  const record: EntryDraftState['record'] = useCallback((fn) => {
    const id = ++lastId.current;
    const old = draftRef.current;
    setBefore({ id, draft: old, dirty: dirtyRef.current, setsTouched: setsTouched.current, prefilled: prefilled.current });
    const { draft: next, keys } = fn(old);
    prefilled.current = Object.fromEntries(Object.entries(prefilled.current).filter(([k]) => !keys.includes(k)));
    draftRef.current = next;
    setDraft(next);
    setsTouched.current = true;
    dirtyRef.current = true;
    setDirty(true);
    scheduleSave();
    return id;
  }, [scheduleSave]);
  // 기록한 뒤 루틴이 정해지면(루틴 등록) 되돌릴 때 루틴까지 풀리므로 되돌리기를 없앤다
  useEffect(() => { setBefore((b) => (b && b.draft.routineId !== draft.routineId ? null : b)); }, [draft.routineId]);
  const undo = useCallback(() => {
    if (!before) return;
    const next = { ...before.draft, memo: draftRef.current.memo };
    draftRef.current = next;
    setDraft(next);
    prefilled.current = before.prefilled;
    setsTouched.current = before.setsTouched;
    dirtyRef.current = before.dirty;
    setDirty(before.dirty);
    setBefore(null);
    scheduleSave();
  }, [before, scheduleSave]);

  const hints = useMemo(() => {
    const h: Record<string, ExerciseHint> = { ...prefillFor(draft.routineId, false).hints };
    // 루틴에 없는 운동(직접 추가)도 지난번 기록을 보여준다
    for (const b of draft.exercises) {
      const ex = exercises.get(b.exerciseId);
      const k = blockKey(b);
      if (!h[k] && ex && entriesQ) { const lh = lastHint(ex, entriesQ, date, { session: sessionOf(draft.sessions, b) }); if (lh) h[k] = lh; }
    }
    // 디로드 중에는 올릴 차례를 보여주지 않는다
    if (draft.isDeload) for (const k of Object.keys(h)) h[k] = { ...h[k], ready: false, bodyweightReady: false };
    return h;
  }, [prefillFor, draft.routineId, draft.exercises, draft.sessions, draft.isDeload, exercises, entriesQ, date]);

  const trophies = useMemo(() => {
    const out: Record<string, PRKey[]> = {};
    if (!dirty || !entriesQ) return out;
    const asEntry: Entry = { ...draft, id: '__draft__', createdAt: 0, updatedAt: 0 };
    for (const b of draft.exercises) {
      const ex = exercises.get(b.exerciseId);
      if (!ex) continue;
      // 세션마다 따로 본다: 기록을 넘은 세션의 운동에만 붙인다
      const keys = newPRs(ex, { ...asEntry, exercises: [b] }, entriesQ);
      if (keys.length) out[blockKey(b)] = keys;
    }
    return out;
  }, [dirty, draft, exercises, entriesQ]);

  const lastResults = useMemo(() => {
    const out: Record<string, string> = {};
    const routine = routinesQ?.find((r) => r.id === draft.routineId);
    for (const s of draft.sessions ?? []) {
      if (s.kind === 'metcon' && entriesQ) out[s.id] = lastResult(s, draft.exercises, routine, entriesQ, date);
    }
    return out;
  }, [draft.sessions, draft.exercises, draft.routineId, routinesQ, entriesQ, date]);

  return {
    ready: loaded && initialized, draft, dirty, saveError, status, routines: routinesQ ?? [], exercises, entries: entriesQ ?? [],
    settings: settingsQ ?? null, hints, trophies, lastResults, update, selectRoutine, setDeload, confirmAsIs, flush,
    touched, record, undoId: before?.id ?? null, undo,
  };
}
