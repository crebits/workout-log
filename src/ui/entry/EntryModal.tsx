import { useEffect, useRef, useState } from 'react';
import { DndContext, closestCenter, PointerSensor, TouchSensor, KeyboardSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, verticalListSortingStrategy, sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { repo, type EntryDraft } from '../../data/repo';
import { dayTitle } from '../../lib/date';
import { bestE1rmBefore } from '../../workout/records';
import { defaultRangeFromSets } from '../../workout/prefill';
import { measureOf } from '../../workout/measure';
import type { EntryExercise, Exercise, ISODate, Routine, Session, SessionKind } from '../../types';
import {
  applyReps, blockKey, countsReps, DEFAULT_ROUNDS, defaultMode, follows, hasSeconds, losesInRounds, newSession, progresses, repsOf, resizeReps, roundsPlan, sessionOf, toRounds, toSets, unwrap, wrap,
} from '../../workout/sessions';
import { applySpeech } from '../../workout/speech';
import { useEntryDraft } from './useEntryDraft';
import { ExerciseBlock } from './ExerciseBlock';
import { RoundRow } from './RoundRow';
import { AddSession, SessionHead, SessionSelect, sessionTitle } from './SessionHead';
import { QuickAdd } from './QuickAdd';
import { ExerciseForm } from '../exercise/ExerciseForm';
import { routineTitle } from '../../workout/routineTitle';

const MERGE_NOTICE = '라운드로 적으면 무게는 첫 세트 값 하나로, 세트 수는 라운드 수로 맞춰지고 워밍업 세트는 사라집니다.';

export function EntryModal({ date, onClose }: { date: ISODate; onClose(): void }) {
  const s = useEntryDraft(date);
  const [registering, setRegistering] = useState(false);
  const [editing, setEditing] = useState<Exercise | null>(null);
  // 한 번에 한 운동만 펼친다. undefined면 아직 고르지 않은 처음 상태라 첫 운동, null이면 모두 접힘
  const [openKey, setOpenKey] = useState<string | null | undefined>(undefined);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const title = dayTitle(date);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // 운동을 골라 놓거나 말해 놓고 아직 추가하지 않은 세션 수
  const quickPending = useRef(0);
  const close = async () => {
    if (quickPending.current > 0 && !window.confirm('추가하지 않은 운동이 있어요. 닫을까요?')) return;
    if (await s.flush()) onClose();
  };
  const routine = s.routines.find((r) => r.id === s.draft.routineId);
  const isRest = routine?.kind === 'rest';
  const deloadSuggested = !!s.status && !s.status.deload.active && (s.status.deload.due || s.status.stallSignal);

  const sessions = s.draft.sessions ?? [];
  const inSession = (d: EntryDraft, id: string) => d.exercises.filter((b) => b.sessionId === id);
  const foldable = s.draft.exercises.filter((b) => sessionOf(sessions, b)?.mode !== 'rounds');
  const opened = openKey === undefined ? (foldable[0] ? blockKey(foldable[0]) : null) : openKey;
  const exOf = (b: EntryExercise) => s.exercises.get(b.exerciseId);
  const isCardio = (b: EntryExercise) => exOf(b)?.type === 'cardio';

  // 세션은 늘 하나 이상 있고 모든 운동은 세션 안에 든다
  const change = (fn: (d: EntryDraft) => EntryDraft) => s.update((d) => {
    const next = fn(d);
    const { sessions: list, items } = wrap(next.sessions, next.exercises);
    return { ...next, sessions: list, exercises: items };
  });
  const setBlock = (key: string, nb: EntryExercise) => change((d) => ({ ...d, exercises: d.exercises.map((b) => (blockKey(b) === key ? nb : b)) }));
  /** 한 세션과 그 안의 운동을 함께 바꾼다 */
  const changeSession = (id: string, fs: (x: Session) => Session, fb: (b: EntryExercise) => EntryExercise = (b) => b) => change((d) => ({
    ...d, sessions: d.sessions?.map((x) => (x.id === id ? fs(x) : x)), exercises: d.exercises.map((b) => (b.sessionId === id ? fb(b) : b)),
  }));

  // 라운드 수를 적기 시작할 때의 값. "15"를 적는 중 "1"이 되어도 뒤 라운드 횟수를 잃지 않게 여기서 다시 맞춘다
  const roundsFrom = useRef<{ id: string; reps: Session['reps']; blocks: EntryExercise[] } | null>(null);
  const setRounds = (id: string, rounds: number) => {
    const from = roundsFrom.current?.id === id ? roundsFrom.current : null;
    changeSession(id,
      (x) => ({ ...x, mode: 'rounds', rounds, ...(x.reps ? { reps: resizeReps(from?.reps ?? x.reps, rounds) } : {}) }),
      (b) => ({ ...b, sets: toRounds((from?.blocks.find((y) => blockKey(y) === blockKey(b)) ?? b).sets, rounds, isCardio(b)) }));
  };
  const shareReps = ({ ownReps: _o, ...b }: EntryExercise): EntryExercise => b;
  const setMode = (session: Session, mode: Session['mode']) => {
    if (mode === 'sets') return changeSession(session.id, toSets, shareReps);
    const blocks = inSession(s.draft, session.id);
    const plan = roundsPlan(blocks, isCardio);
    if (plan.loses && !window.confirm(`${MERGE_NOTICE} 라운드로 바꿀까요?`)) return;
    setRounds(session.id, blocks.length ? plan.rounds : defaultMode(session.kind).rounds ?? DEFAULT_ROUNDS);
  };
  const setKind = (session: Session, kind: SessionKind) => {
    const blocks = inSession(s.draft, session.id);
    const want = defaultMode(kind);
    if (blocks.length === 0) return changeSession(session.id, (x) => ({ ...toSets(x), kind, ...want }));
    if (want.mode === 'sets') return changeSession(session.id, (x) => ({ ...toSets(x), kind }), shareReps);
    changeSession(session.id, (x) => ({ ...x, kind }));
    // 적어 둔 값을 잃지 않을 때만 입력 방식도 그 종류에 맞춘다
    const plan = roundsPlan(blocks, isCardio);
    if (session.mode === 'sets' && !plan.loses) setRounds(session.id, plan.rounds);
  };
  /** 공통 횟수(21-15-9) 켜고 끄기. 끄면 지금 횟수가 운동마다 남는다 */
  const toggleReps = (session: Session) => {
    if (session.reps) return changeSession(session.id, ({ reps: _p, ...x }) => x, shareReps);
    const counted = inSession(s.draft, session.id).filter((b) => countsReps(exOf(b)));
    const written = counted.map((b) => repsOf(b.sets)).filter((x) => x.some((n) => n !== null));
    const reps = resizeReps(written[0] ?? [], session.rounds ?? DEFAULT_ROUNDS);
    const differ = written.some((x) => x.join() !== reps.join());
    const all = !differ || window.confirm('운동마다 적은 횟수가 달라요. 모두 공통 횟수로 맞출까요? 취소하면 지금 횟수는 운동마다 그대로 둡니다.');
    changeSession(session.id, (x) => ({ ...x, reps }), (b) => {
      if (!countsReps(exOf(b))) return b;
      if (hasSeconds(b.sets)) return { ...b, ownReps: true };
      const mine = repsOf(b.sets);
      return all || mine.every((n) => n === null) || mine.join() === reps.join() ? { ...shareReps(b), sets: applyReps(b.sets, reps) } : { ...b, ownReps: true };
    });
  };
  const setRep = (session: Session, i: number, v: number | undefined) => {
    const reps = session.reps!.map((n, j) => (j === i ? v ?? null : n));
    changeSession(session.id, (x) => ({ ...x, reps }), (b) => (follows(exOf(b), b, session) ? { ...b, sets: applyReps(b.sets, reps) } : b));
  };

  const removeSession = (session: Session) => {
    const count = inSession(s.draft, session.id).length;
    const what = count ? `세션과 안에 있는 운동 ${count}개를` : session.result?.durationSec || session.result?.extraReps ? '세션과 적은 결과를' : '';
    if (what && !window.confirm(`${sessionTitle(sessions, session.id)} ${what} 함께 뺄까요?`)) return;
    change((d) => ({ ...d, sessions: d.sessions?.filter((x) => x.id !== session.id), exercises: d.exercises.filter((b) => b.sessionId !== session.id) }));
  };
  const moveSession = (id: string, dir: -1 | 1) => {
    setOpenKey(opened);
    change((d) => { const i = d.sessions!.findIndex((x) => x.id === id); return { ...d, sessions: arrayMove(d.sessions!, i, i + dir) }; });
  };
  const moveBlock = (b: EntryExercise, to: Session) => {
    const rounds = to.mode === 'rounds' ? to.rounds ?? DEFAULT_ROUNDS : undefined;
    if (rounds && losesInRounds(b.sets, rounds, isCardio(b)) && !window.confirm(`${MERGE_NOTICE} 옮길까요?`)) return;
    const nb: EntryExercise = { ...shareReps(b), sessionId: to.id, sets: rounds ? toRounds(b.sets, rounds, isCardio(b)) : b.sets };
    if (follows(exOf(b), nb, to)) {
      // 이미 적은 횟수가 공통 횟수와 다르면 따로 적은 것으로 둔다
      const mine = repsOf(nb.sets);
      if (hasSeconds(nb.sets) || mine.some((n) => n !== null) && mine.join() !== to.reps!.join()) nb.ownReps = true;
      else nb.sets = applyReps(nb.sets, to.reps!);
    }
    setBlock(blockKey(b), nb);
    setOpenKey(blockKey(nb));
  };
  const reorder = (group: EntryExercise[], e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const keys = group.map(blockKey);
    const moved = arrayMove(group, keys.indexOf(String(e.active.id)), keys.indexOf(String(e.over.id)));
    setOpenKey(opened);
    // 다른 세션과의 순서는 arrange가 맞춘다
    change((d) => ({ ...d, exercises: [...d.exercises.filter((b) => !keys.includes(blockKey(b))), ...moved] }));
  };

  const lightRatio = (b: EntryExercise): number | null => {
    const ex = s.exercises.get(b.exerciseId);
    if (routine?.intensity !== 'light' || !s.settings?.showLightRatio || ex?.type !== 'weight') return null;
    const best = bestE1rmBefore(ex, s.entries, date);
    const top = Math.max(0, ...b.sets.filter((x) => !x.isWarmup).map((x) => x.weightKg ?? 0));
    return best && top ? top / best : null;
  };

  const head = (session: Session) => {
    const i = sessions.indexOf(session);
    return (
      <SessionHead title={sessionTitle(sessions, session.id)} session={session} first={i === 0} last={i === sessions.length - 1}
        onKind={(k) => setKind(session, k)} onToggleReps={() => toggleReps(session)} onRep={(n, v) => setRep(session, n, v)}
        onRoundsFocus={(on) => { roundsFrom.current = on ? { id: session.id, reps: session.reps, blocks: inSession(s.draft, session.id) } : null; }}
        withResult lastResult={s.lastResults[session.id]}
        onMode={(m) => setMode(session, m)} onRounds={(n) => setRounds(session.id, n)} onResult={(result) => changeSession(session.id, (x) => ({ ...x, result }))}
        onMove={(dir) => moveSession(session.id, dir)} onRemove={() => removeSession(session)} />
    );
  };
  const row = (b: EntryExercise, session: Session) => {
    const key = blockKey(b);
    const ex = s.exercises.get(b.exerciseId);
    const common = {
      sortId: key, exercise: ex, block: b, hint: s.hints[key], trophy: !!s.trophies[key],
      mover: sessions.length > 1 && (
        <SessionSelect label={`${ex?.name ?? '운동'} 세션`} sessions={sessions} value={session.id} onChange={(id) => moveBlock(b, sessions.find((x) => x.id === id)!)}
          disabled={(id) => inSession(s.draft, id).some((x) => x.exerciseId === b.exerciseId)} />
      ),
      onChange: (nb: EntryExercise) => setBlock(key, nb),
      onRemove: () => { setOpenKey(opened === key ? null : opened); change((d) => ({ ...d, exercises: d.exercises.filter((x) => blockKey(x) !== key) })); },
      onEditExercise: () => setEditing(ex ?? null),
    };
    return session.mode === 'rounds'
      ? <RoundRow key={key} {...common} session={session} />
      : <ExerciseBlock key={key} {...common} lightRatio={lightRatio(b)} open={opened === key}
          onToggle={() => setOpenKey(opened === key ? null : key)} />;
  };

  return (
    <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) void close(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <header className="modal-head">
          <h2>{title}</h2>
          <button className="icon" aria-label="닫기" onClick={() => void close()}>✕</button>
        </header>
        {s.saveError && <p className="error" role="alert">저장에 실패했어요. 내용을 고치거나 닫으면 다시 시도해요.</p>}
        {!s.ready ? <p className="muted">불러오는 중…</p> : (<>
          <div className="row">
            <select aria-label="루틴" value={s.draft.routineId ?? ''} onChange={(e) => { s.selectRoutine(e.target.value || null); setOpenKey(undefined); }}>
              <option value="">루틴 없음</option>
              {s.routines.filter((r) => (!r.deletedAt && !r.archivedAt) || r.id === s.draft.routineId).map((r) => (
                <option key={r.id} value={r.id} disabled={!!r.deletedAt}>{r.deletedAt ? `${routineTitle(r)} (삭제된 루틴)` : routineTitle(r)}</option>
              ))}
            </select>
            {!isRest && <button className="chip" onClick={() => setRegistering((v) => !v)}>⭐ 루틴 등록</button>}
          </div>
          {!isRest && (
            <label className="row deload">
              <input type="checkbox" checked={s.draft.isDeload} onChange={(e) => s.setDeload(e.target.checked)} />
              디로드
              {deloadSuggested && <span className="tag warn">디로드 차례</span>}
            </label>
          )}
          {registering && <RegisterPanel s={s} routine={routine} onDone={() => setRegistering(false)} />}

          {isRest ? <p className="muted">휴식한 날로 기록합니다.</p> : (<>
            {sessions.map((session) => {
              const blocks = inSession(s.draft, session.id);
              return (
                <section key={session.id} className="session" aria-label={sessionTitle(sessions, session.id)}>
                  {head(session)}
                  <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={(e) => reorder(blocks, e)}>
                    <SortableContext items={blocks.map(blockKey)} strategy={verticalListSortingStrategy}>
                      {blocks.map((b) => row(b, session))}
                    </SortableContext>
                  </DndContext>
                  <QuickAdd date={date} entries={s.entries} exercises={s.exercises} session={session} sessions={sessions} blocks={s.draft.exercises}
                    routineId={s.draft.routineId} touched={s.touched} undoId={s.undoId} onUndo={s.undo}
                    onSpeech={(plan, append) => s.record((d) => {
                      const next = applySpeech({ sessions: d.sessions ?? [], exercises: d.exercises }, plan, append, (id) => s.exercises.get(id));
                      // 답을 기다리며 다른 칸을 고치고 있으면 그 칸을 닫지 않는다
                      const typing = document.activeElement?.matches('input, select');
                      if (next.keys.length) setOpenKey(typing ? opened : next.keys[0]);
                      roundsFrom.current = null; // 기록하기 전 값으로 되돌아가지 않게
                      const { sessions: list, items } = wrap(next.sessions, next.exercises);
                      return { draft: { ...d, sessions: list, exercises: items }, keys: next.keys };
                    })}
                    onPendingChange={(on) => { quickPending.current += on ? 1 : -1; }} onAdd={(ex, sets) => {
                      // 이 세션에 같은 운동이 이미 있으면 세트를 이어 붙이고(라운드면 새 값으로 바꾸고), 그 운동을 펼친다
                      const nb: EntryExercise = { exerciseId: ex.id, sessionId: session.id, order: s.draft.exercises.length, sets };
                      const key = blockKey(nb);
                      setOpenKey(key);
                      change((d) => ({ ...d, exercises: d.exercises.some((b) => blockKey(b) === key)
                        ? d.exercises.map((b) => (blockKey(b) !== key ? b : session.mode === 'rounds' ? { ...nb, order: b.order } : { ...b, sets: [...b.sets, ...sets] }))
                        : [...d.exercises, nb] }));
                    }} />
                </section>
              );
            })}
            {editing && <ExerciseForm key={editing.id} initial={editing} onSaved={() => setEditing(null)} onCancel={() => setEditing(null)} />}
            <div className="row"><AddSession onAdd={(kind) => { const n = newSession(kind); change((d) => ({ ...d, sessions: [...(d.sessions ?? []), n] })); }} /></div>
          </>)}

          <textarea aria-label="메모" placeholder="메모 (컨디션, 식단, 통증…)" rows={3} value={s.draft.memo}
            onChange={(e) => s.update((d) => ({ ...d, memo: e.target.value }), { touchesSets: false })} />
          {!s.dirty && (s.draft.exercises.length > 0 || unwrap(sessions, []).sessions || isRest) && (
            <button className="primary" onClick={s.confirmAsIs}>그대로 완료</button>
          )}
        </>)}
      </div>
    </div>
  );
}

function RegisterPanel({ s, routine, onDone }: { s: ReturnType<typeof useEntryDraft>; routine: Routine | undefined; onDone(): void }) {
  const [name, setName] = useState('');
  const [intensity, setIntensity] = useState<'heavy' | 'light' | ''>(routine?.intensity ?? '');
  const plan = () => {
    const items = s.draft.exercises.map((b, order) => {
      const same = routine?.items.filter((i) => i.exerciseId === b.exerciseId) ?? [];
      const prev = same.find((i) => i.sessionId === b.sessionId) ?? same.find((i) => !i.sessionId)
        ?? same.find((i) => progresses(sessionOf(routine?.sessions, i)?.kind)) ?? same[0];
      const range = prev ? { min: prev.targetRepsMin, max: prev.targetRepsMax } : defaultRangeFromSets(b.sets, s.settings!, measureOf(s.exercises.get(b.exerciseId)));
      return { exerciseId: b.exerciseId, sessionId: b.sessionId, ...(b.ownReps ? { ownReps: true } : {}), order, targetRepsMin: range.min, targetRepsMax: range.max };
    });
    // 결과는 그날 것이라 빼고, 디로드로 줄인 라운드 수는 루틴에 남기지 않는다
    const sessions = s.draft.sessions?.map(({ result: _r, ...x }) => {
      const before = s.draft.isDeload ? routine?.sessions?.find((y) => y.id === x.id) : undefined;
      return before?.mode === 'rounds' && x.mode === 'rounds' ? { ...x, rounds: before.rounds, reps: x.reps && (before.reps ?? resizeReps(x.reps, before.rounds ?? DEFAULT_ROUNDS)) } : x;
    });
    return unwrap(sessions, items);
  };

  const saveNew = async () => {
    if (!name.trim()) return;
    const order = Math.max(-1, ...s.routines.filter((r) => !r.deletedAt && !r.archivedAt).map((r) => r.order)) + 1;
    const r = await repo.saveRoutine({ name: name.trim(), kind: 'workout', intensity: intensity || null, order, ...plan() });
    s.update((d) => ({ ...d, routineId: r.id }), { touchesSets: false });
    onDone();
  };
  const overwrite = async () => {
    if (!routine || !window.confirm(`"${routineTitle(routine)}" 루틴을 지금 구성으로 바꿀까요?`)) return;
    await repo.saveRoutine({ ...routine, intensity: intensity || null, ...plan() });
    onDone();
  };

  return (
    <fieldset className="panel" role="group" aria-label="루틴 등록">
      <legend>루틴 등록</legend>
      <div className="row">
        <input aria-label="새 루틴 이름" placeholder="예: 가슴·삼두 (강도는 옆에서)" value={name} onChange={(e) => setName(e.target.value)} />
        <select aria-label="강도" value={intensity} onChange={(e) => setIntensity(e.target.value as 'heavy' | 'light' | '')}>
          <option value="">강도 없음</option><option value="heavy">고중량</option><option value="light">저중량</option>
        </select>
      </div>
      <div className="row">
        <button className="primary" onClick={() => void saveNew()} disabled={!name.trim() || s.draft.exercises.length === 0}>새 루틴으로 저장</button>
        {routine?.kind === 'workout' && <button className="chip" onClick={() => void overwrite()}>"{routineTitle(routine)}" 덮어쓰기</button>}
      </div>
    </fieldset>
  );
}
