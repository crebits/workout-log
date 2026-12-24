import { useEffect, useState } from 'react';
import { DndContext, closestCenter, PointerSensor, TouchSensor, KeyboardSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, verticalListSortingStrategy, sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { repo, type EntryDraft } from '../../data/repo';
import { dayTitle } from '../../lib/date';
import { bestE1rmBefore } from '../../workout/records';
import { defaultRangeFromSets } from '../../workout/prefill';
import { measureOf } from '../../workout/measure';
import type { EntryExercise, Exercise, ISODate, Routine, Session } from '../../types';
import { arrange, blockKey, DEFAULT_ROUNDS, losesInRounds, newSession, progresses, roundsPlan, sessionOf, toRounds } from '../../workout/sessions';
import { useEntryDraft } from './useEntryDraft';
import { ExerciseBlock } from './ExerciseBlock';
import { RoundRow } from './RoundRow';
import { AddSession, SessionHead, SessionSelect, sessionTitle } from './SessionHead';
import { QuickAdd } from './QuickAdd';
import { ExerciseForm } from '../exercise/ExerciseForm';
import { routineTitle } from '../../workout/routineTitle';

const MERGE_NOTICE = '세트마다 다르게 적은 값과 워밍업 세트가 첫 본 세트 값 하나로 합쳐집니다.';

export function EntryModal({ date, onClose }: { date: ISODate; onClose(): void }) {
  const s = useEntryDraft(date);
  const [registering, setRegistering] = useState(false);
  const [editing, setEditing] = useState<Exercise | null>(null);
  // 한 번에 한 운동만 펼친다. undefined면 아직 고르지 않은 처음 상태라 첫 운동, null이면 모두 접힘
  const [openKey, setOpenKey] = useState<string | null | undefined>(undefined);
  // 새 운동을 넣을 세션 id. ''는 세션 없음, undefined면 펼친 운동의 세션
  const [addTo, setAddTo] = useState<string | undefined>(undefined);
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

  const [quickPending, setQuickPending] = useState(false);
  const close = async () => {
    if (quickPending && !window.confirm('추가하지 않은 운동이 있어요. 닫을까요?')) return;
    if (await s.flush()) onClose();
  };
  const routine = s.routines.find((r) => r.id === s.draft.routineId);
  const isRest = routine?.kind === 'rest';
  const deloadSuggested = !!s.status && !s.status.deload.active && (s.status.deload.due || s.status.stallSignal);

  const sessions = s.draft.sessions ?? [];
  const groups = [undefined, ...sessions]
    .map((session) => ({ session, blocks: s.draft.exercises.filter((b) => sessionOf(sessions, b)?.id === session?.id) }))
    .filter((g) => g.session || g.blocks.length > 0);
  const foldable = s.draft.exercises.filter((b) => sessionOf(sessions, b)?.mode !== 'rounds');
  const opened = openKey === undefined ? (foldable[0] ? blockKey(foldable[0]) : null) : openKey;
  const openedBlock = s.draft.exercises.find((b) => blockKey(b) === opened);
  const target = sessions.find((x) => x.id === addTo)
    ?? (addTo === '' ? undefined : openedBlock ? sessionOf(sessions, openedBlock) : sessions[sessions.length - 1]);
  // 추가할 운동을 적는 중에는 다른 운동을 펼쳐도 추가할 곳을 바꾸지 않는다
  const openBlock = (key: string, sessionId: string) => { setOpenKey(key); if (!quickPending) setAddTo(sessionId); };

  const change = (fn: (d: EntryDraft) => EntryDraft) => s.update((d) => {
    const next = fn(d);
    const list = next.sessions?.length ? next.sessions : undefined;
    return { ...next, sessions: list, exercises: arrange(list, next.exercises) };
  });
  const setBlock = (key: string, nb: EntryExercise) => change((d) => ({ ...d, exercises: d.exercises.map((b) => (blockKey(b) === key ? nb : b)) }));
  const patchSession = (id: string, patch: Partial<Session>) =>
    change((d) => ({ ...d, sessions: d.sessions?.map((x) => (x.id === id ? { ...x, ...patch } : x)) }));

  const setRounds = (id: string, rounds: number) => change((d) => ({
    ...d, sessions: d.sessions?.map((x) => (x.id === id ? { ...x, mode: 'rounds' as const, rounds } : x)),
    exercises: d.exercises.map((b) => (b.sessionId === id ? { ...b, sets: toRounds(b.sets, rounds) } : b)),
  }));
  const setMode = (session: Session, mode: Session['mode']) => {
    if (mode === 'sets') return patchSession(session.id, { mode, rounds: undefined });
    const plan = roundsPlan(s.draft.exercises.filter((b) => b.sessionId === session.id));
    if (plan.loses && !window.confirm(`${MERGE_NOTICE} 라운드로 바꿀까요?`)) return;
    setRounds(session.id, plan.rounds);
  };
  const removeSession = (session: Session) => {
    const count = s.draft.exercises.filter((b) => b.sessionId === session.id).length;
    if (count && !window.confirm(`${sessionTitle(sessions, session.id)} 세션과 안에 있는 운동 ${count}개를 함께 뺄까요?`)) return;
    change((d) => ({ ...d, sessions: d.sessions?.filter((x) => x.id !== session.id), exercises: d.exercises.filter((b) => b.sessionId !== session.id) }));
  };
  const moveSession = (id: string, dir: -1 | 1) => {
    setOpenKey(opened);
    change((d) => { const i = d.sessions!.findIndex((x) => x.id === id); return { ...d, sessions: arrayMove(d.sessions!, i, i + dir) }; });
  };
  const moveBlock = (b: EntryExercise, sessionId: string) => {
    const to = sessions.find((x) => x.id === sessionId);
    const rounds = to?.mode === 'rounds' ? to.rounds ?? DEFAULT_ROUNDS : undefined;
    if (rounds && losesInRounds(b.sets, rounds) && !window.confirm(`${MERGE_NOTICE} 옮길까요?`)) return;
    const { sessionId: _s, ...rest } = b;
    const nb: EntryExercise = { ...rest, ...(to ? { sessionId: to.id } : {}), sets: rounds ? toRounds(b.sets, rounds) : b.sets };
    setBlock(blockKey(b), nb);
    openBlock(blockKey(nb), to?.id ?? '');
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
        withResult lastResult={s.lastResults[session.id]}
        onMode={(m) => setMode(session, m)} onRounds={(n) => setRounds(session.id, n)} onResult={(result) => patchSession(session.id, { result })}
        onMove={(dir) => moveSession(session.id, dir)} onRemove={() => removeSession(session)} />
    );
  };
  const row = (b: EntryExercise, session: Session | undefined) => {
    const key = blockKey(b);
    const ex = s.exercises.get(b.exerciseId);
    const common = {
      sortId: key, exercise: ex, block: b, hint: s.hints[key], trophy: !!s.trophies[key],
      mover: sessions.length > 0 && (
        <SessionSelect label={`${ex?.name ?? '운동'} 세션`} sessions={sessions} value={session?.id ?? ''} onChange={(id) => moveBlock(b, id)}
          disabled={(id) => s.draft.exercises.some((x) => x.exerciseId === b.exerciseId && (sessionOf(sessions, x)?.id ?? '') === id)} />
      ),
      onChange: (nb: EntryExercise) => setBlock(key, nb),
      onRemove: () => { setOpenKey(opened === key ? null : opened); change((d) => ({ ...d, exercises: d.exercises.filter((x) => blockKey(x) !== key) })); },
      onEditExercise: () => setEditing(ex ?? null),
    };
    return session?.mode === 'rounds'
      ? <RoundRow key={key} {...common} rounds={session.rounds ?? DEFAULT_ROUNDS} />
      : <ExerciseBlock key={key} {...common} lightRatio={lightRatio(b)} open={opened === key}
          onToggle={() => { if (opened === key) setOpenKey(null); else openBlock(key, session?.id ?? ''); }} />;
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
            <select aria-label="루틴" value={s.draft.routineId ?? ''} onChange={(e) => { s.selectRoutine(e.target.value || null); setOpenKey(undefined); setAddTo(undefined); }}>
              <option value="">루틴 없음</option>
              {s.routines.filter((r) => !r.deletedAt || r.id === s.draft.routineId).map((r) => (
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
            {groups.map((g) => (
              <section key={g.session?.id ?? 'none'} className={sessions.length ? 'session' : undefined}
                aria-label={sessions.length ? sessionTitle(sessions, g.session?.id ?? '') : undefined}>
                {g.session ? head(g.session) : sessions.length > 0 && <h3 className="muted">세션 없음</h3>}
                <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={(e) => reorder(g.blocks, e)}>
                  <SortableContext items={g.blocks.map(blockKey)} strategy={verticalListSortingStrategy}>
                    {g.blocks.map((b) => row(b, g.session))}
                  </SortableContext>
                </DndContext>
              </section>
            ))}
            {editing && <ExerciseForm key={editing.id} initial={editing} onSaved={() => setEditing(null)} onCancel={() => setEditing(null)} />}
            <div className="row">
              <AddSession onAdd={(kind) => {
                const n = newSession(kind);
                change((d) => ({ ...d, sessions: [...(d.sessions ?? []), n] }));
                setAddTo(n.id);
              }} />
              {sessions.length > 0 && <span className="muted small">추가할 곳</span>}
              {sessions.length > 0 && <SessionSelect label="추가할 곳" sessions={sessions} value={target?.id ?? ''} onChange={setAddTo} />}
            </div>
            <QuickAdd date={date} entries={s.entries} exercises={s.exercises} session={target} onPendingChange={(on) => { setQuickPending(on); if (on) setAddTo(target?.id ?? ''); }} onAdd={(ex, sets) => {
              // 같은 세션에 같은 운동이 이미 있으면 세트를 이어 붙이고(라운드면 새 값으로 바꾸고), 그 운동을 펼친다
              const nb: EntryExercise = { exerciseId: ex.id, ...(target ? { sessionId: target.id } : {}), order: s.draft.exercises.length, sets };
              const key = blockKey(nb);
              openBlock(key, target?.id ?? '');
              change((d) => ({ ...d, exercises: d.exercises.some((b) => blockKey(b) === key)
                ? d.exercises.map((b) => (blockKey(b) === key ? { ...b, sets: target?.mode === 'rounds' ? sets : [...b.sets, ...sets] } : b))
                : [...d.exercises, nb] }));
            }} />
          </>)}

          <textarea aria-label="메모" placeholder="메모 (컨디션, 식단, 통증…)" rows={3} value={s.draft.memo}
            onChange={(e) => s.update((d) => ({ ...d, memo: e.target.value }), { touchesSets: false })} />
          {!s.dirty && (s.draft.exercises.length > 0 || sessions.length > 0 || isRest) && (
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
  const items = () => s.draft.exercises.map((b, order) => {
    const same = routine?.items.filter((i) => i.exerciseId === b.exerciseId) ?? [];
    const prev = same.find((i) => i.sessionId === b.sessionId) ?? same.find((i) => !i.sessionId)
      ?? same.find((i) => progresses(sessionOf(routine?.sessions, i)?.kind)) ?? same[0];
    const range = prev ? { min: prev.targetRepsMin, max: prev.targetRepsMax } : defaultRangeFromSets(b.sets, s.settings!, measureOf(s.exercises.get(b.exerciseId)));
    return { exerciseId: b.exerciseId, ...(b.sessionId ? { sessionId: b.sessionId } : {}), order, targetRepsMin: range.min, targetRepsMax: range.max };
  });

  // 결과는 그날 것이라 빼고, 디로드로 줄인 라운드 수는 루틴에 남기지 않는다
  const sessions = () => s.draft.sessions?.map(({ result: _r, ...x }) => {
    const before = s.draft.isDeload ? routine?.sessions?.find((y) => y.id === x.id) : undefined;
    return before && before.mode === 'rounds' && x.mode === 'rounds' ? { ...x, rounds: before.rounds } : x;
  });

  const saveNew = async () => {
    if (!name.trim()) return;
    const order = Math.max(-1, ...s.routines.filter((r) => !r.deletedAt).map((r) => r.order)) + 1;
    const r = await repo.saveRoutine({ name: name.trim(), kind: 'workout', intensity: intensity || null, order, items: items(), sessions: sessions() });
    s.update((d) => ({ ...d, routineId: r.id }), { touchesSets: false });
    onDone();
  };
  const overwrite = async () => {
    if (!routine || !window.confirm(`"${routineTitle(routine)}" 루틴을 지금 구성으로 바꿀까요?`)) return;
    await repo.saveRoutine({ ...routine, intensity: intensity || null, items: items(), sessions: sessions() });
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
