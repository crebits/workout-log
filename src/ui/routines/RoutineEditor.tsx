import { useRef, useState } from 'react';
import { DEFAULT_RANGE, repo } from '../../data/repo';
import { parseNum } from '../../lib/number';
import type { Exercise, Routine, RoutineItem, Session } from '../../types';
import { arrange, blockKey, countsReps, DEFAULT_ROUNDS, defaultMode, newSession, progresses, resizeReps, sessionOf, unwrap, wrap } from '../../workout/sessions';
import { AddSession, SessionHead, SessionSelect, sessionTitle } from '../entry/SessionHead';
import { ExercisePicker } from '../exercise/ExercisePicker';
import { routineTitle } from '../../workout/routineTitle';

type Draft = { exerciseId: string; sessionId?: string; ownReps?: boolean; order: number; min: string; max: string; sets: string; /** 저장된 값. 화면에 없는 항목을 잃지 않게 둔다 */ from?: RoutineItem };

export function RoutineEditor(p: { routine?: Routine; nextOrder: number; exercises: Map<string, Exercise>; onDone(): void }) {
  const r = p.routine;
  const [name, setName] = useState(r?.name ?? '');
  const [intensity, setIntensity] = useState<'heavy' | 'light' | ''>(r?.intensity ?? '');
  const [start] = useState(() => wrap(r?.sessions, [...(r?.items ?? [])].sort((a, b) => a.order - b.order)));
  const [items, setItems] = useState<Draft[]>(
    start.items.map((i) => ({ exerciseId: i.exerciseId, sessionId: i.sessionId, ownReps: i.ownReps, order: i.order, min: String(i.targetRepsMin), max: String(i.targetRepsMax), sets: i.targetSets ? String(i.targetSets) : '', from: i })),
  );
  const [sessions, setSessions] = useState<Session[]>(start.sessions);
  const roundsFrom = useRef<Session['reps']>(undefined);
  const [error, setError] = useState('');
  const label = r ? `${routineTitle(r)} 편집` : '새 루틴';

  const move = (i: number, dir: -1 | 1) => setItems((xs) => { const c = [...xs]; [c[i], c[i + dir]] = [c[i + dir], c[i]]; return c; });
  // 세션이 바뀌면 운동 순서도 세션 순서에 맞춘다
  const changeSessions = (next: Session[], keep: (d: Draft) => boolean = () => true) => {
    const { sessions: list } = wrap(next, []);
    setSessions(list);
    setItems((xs) => arrange(list, xs.filter(keep)));
  };
  const patchSession = (id: string, patch: Partial<Session>) => setSessions((xs) => xs.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  const has = (exerciseId: string, sessionId: string) => items.some((x) => x.exerciseId === exerciseId && (x.sessionId ?? '') === sessionId);
  const moveSession = (i: number, dir: -1 | 1) => { const c = [...sessions]; [c[i], c[i + dir]] = [c[i + dir], c[i]]; changeSessions(c); };
  const removeSession = (s: Session) => {
    const count = items.filter((i) => i.sessionId === s.id).length;
    if (count && !window.confirm(`${sessionTitle(sessions, s.id)} 세션과 안에 있는 운동 ${count}개를 함께 뺄까요?`)) return;
    changeSessions(sessions.filter((x) => x.id !== s.id), (d) => d.sessionId !== s.id);
  };
  const setField = (i: number, f: 'min' | 'max' | 'sets', v: string) => setItems((xs) => xs.map((x, j) => (j === i ? { ...x, [f]: v } : x)));

  const save = async () => {
    if (!name.trim()) return setError('루틴 이름을 입력해 주세요');
    const parsed: RoutineItem[] = [];
    for (const [order, it] of items.entries()) {
      let min = parseNum(it.min); let max = parseNum(it.max);
      const at = { sessionId: it.sessionId, ...(it.ownReps ? { ownReps: true } : {}) };
      // 목표 범위를 쓰지 않는 세션은 칸이 안 보이므로, 잘못된 값이면 기본값으로 둔다
      if (!progresses(sessionOf(sessions, it)?.kind) && !(min && max && Number.isInteger(min) && Number.isInteger(max) && min <= max)) {
        ({ min, max } = DEFAULT_RANGE[p.exercises.get(it.exerciseId)?.measure ?? 'reps']);
      }
      if (min === undefined || max === undefined || !Number.isInteger(min) || !Number.isInteger(max) || min < 1 || min > max) {
        return setError(`${p.exercises.get(it.exerciseId)?.name ?? '운동'}: 목표 횟수 범위를 확인해 주세요 (최소 ≤ 최대)`);
      }
      const sets = parseNum(it.sets);
      if (it.sets.trim() && !(sets && Number.isInteger(sets) && sets <= 20)) return setError(`${p.exercises.get(it.exerciseId)?.name ?? '운동'}: 세트 수를 확인해 주세요 (1~20, 비워도 돼요)`);
      // 목표 횟수를 바꾸면 그 횟수에 맞춰 어림한 시작 무게는 맞지 않는다
      const { startReps, startWeightKg, targetDurationMin } = it.from ?? {};
      const same = it.from?.targetRepsMin === min;
      const start = { ...(targetDurationMin ? { targetDurationMin } : {}), ...(startReps ? { startReps: same ? startReps : min } : {}), ...(startWeightKg && same ? { startWeightKg } : {}) };
      parsed.push({ exerciseId: it.exerciseId, ...at, order, targetRepsMin: min, targetRepsMax: max, ...(sets ? { targetSets: sets } : {}), ...start });
    }
    await repo.saveRoutine({ ...(r ?? { kind: 'workout' as const, order: p.nextOrder }), name: name.trim(), intensity: intensity || null, ...unwrap(sessions, parsed) });
    p.onDone();
  };

  return (
    <fieldset className="panel" role="group" aria-label={label}>
      <legend>{label}</legend>
      <div className="row">
        <input aria-label="루틴 이름" placeholder="예: 가슴·삼두 (강도는 옆에서)" value={name} onChange={(e) => setName(e.target.value)} />
        <select aria-label="강도" value={intensity} onChange={(e) => setIntensity(e.target.value as 'heavy' | 'light' | '')}>
          <option value="">강도 없음</option><option value="heavy">고중량</option><option value="light">저중량</option>
        </select>
      </div>
      {sessions.map((g, gi) => {
        const rows = items.map((it, i) => ({ it, i })).filter(({ it }) => it.sessionId === g.id);
        return (
          <section key={g.id} className="session" aria-label={sessionTitle(sessions, g.id)}>
            <SessionHead title={sessionTitle(sessions, g.id)} session={g} first={gi === 0} last={gi === sessions.length - 1}
              onKind={(kind) => patchSession(g.id, rows.length === 0 || defaultMode(kind).mode !== g.mode ? { rounds: undefined, reps: undefined, ...defaultMode(kind), kind } : { kind })}
              onMode={(mode) => patchSession(g.id, { mode, rounds: mode === 'rounds' ? defaultMode(g.kind).rounds ?? DEFAULT_ROUNDS : undefined, reps: undefined })}
              onRoundsFocus={(on) => { roundsFrom.current = on ? g.reps : undefined; }}
              onRounds={(rounds) => patchSession(g.id, { rounds, reps: g.reps && resizeReps(roundsFrom.current ?? g.reps, rounds) })}
              onToggleReps={() => patchSession(g.id, { reps: g.reps ? undefined : resizeReps([], g.rounds ?? DEFAULT_ROUNDS) })}
              onRep={(n, v) => patchSession(g.id, { reps: g.reps?.map((x, k) => (k === n ? v ?? null : x)) })}
              onMove={(dir) => moveSession(gi, dir)} onRemove={() => removeSession(g)} />
            <ul className="item-list">
              {rows.map(({ it, i }, n0) => {
                const n = p.exercises.get(it.exerciseId)?.name ?? '(알 수 없는 운동)';
                return (
                  <li key={blockKey(it)} className="row">
                    <span className="item-name">{n}</span>
                    <button className="icon" aria-label={`${n} 위로`} disabled={n0 === 0} onClick={() => move(i, -1)}>↑</button>
                    <button className="icon" aria-label={`${n} 아래로`} disabled={n0 === rows.length - 1} onClick={() => move(i, 1)}>↓</button>
                    <button className="icon" aria-label={`${n} 빼기`} onClick={() => setItems((xs) => xs.filter((_, j) => j !== i))}>×</button>
                    {(progresses(g.kind) || sessions.length > 1 || g.reps) && <div className="row item-fields">
                    {progresses(g.kind) && (<>
                      <span className="muted">목표</span>
                      <input aria-label={`${n} 목표 최소`} inputMode="numeric" value={it.min} style={{ width: '3em' }} onChange={(e) => setField(i, 'min', e.target.value)} />
                      ~
                      <input aria-label={`${n} 목표 최대`} inputMode="numeric" value={it.max} style={{ width: '3em' }} onChange={(e) => setField(i, 'max', e.target.value)} />
                      <span className="muted">{p.exercises.get(it.exerciseId)?.measure === 'seconds' ? 's' : '회'}</span>
                      {g.mode === 'sets' && p.exercises.get(it.exerciseId)?.type !== 'cardio' && (<>
                        <input aria-label={`${n} 세트 수`} inputMode="numeric" placeholder="지난번" value={it.sets} style={{ width: '4em' }} onChange={(e) => setField(i, 'sets', e.target.value)} />
                        <span className="muted">세트</span>
                      </>)}
                    </>)}
                    {g.reps && countsReps(p.exercises.get(it.exerciseId)) && (
                      <label className="field small"><input type="checkbox" aria-label={`${n} 횟수 따로`} checked={!!it.ownReps}
                        onChange={(e) => setItems((xs) => xs.map((x, j) => (j === i ? { ...x, ownReps: e.target.checked || undefined } : x)))} />횟수 따로</label>
                    )}
                    {sessions.length > 1 && (
                      <SessionSelect label={`${n} 세션`} sessions={sessions} value={g.id} disabled={(id) => has(it.exerciseId, id)}
                        onChange={(id) => setItems((xs) => arrange(sessions, xs.map((x, j) => (j === i ? { ...x, sessionId: id, ownReps: undefined } : x))))} />
                    )}
                    </div>}
                  </li>
                );
              })}
            </ul>
            <ExercisePicker onPick={(ex) => { if (!has(ex.id, g.id)) setItems((xs) => arrange(sessions, [...xs, { exerciseId: ex.id, sessionId: g.id, order: xs.length, min: '8', max: '10', sets: '' }])); }} />
          </section>
        );
      })}
      <div className="row">
        <AddSession onAdd={(kind) => changeSessions([...sessions, newSession(kind)])} />
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row">
        <button className="primary" onClick={() => void save()}>루틴 저장</button>
        <button className="chip" onClick={p.onDone}>취소</button>
      </div>
    </fieldset>
  );
}
