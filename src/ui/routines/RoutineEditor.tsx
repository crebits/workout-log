import { useState } from 'react';
import { DEFAULT_RANGE, repo } from '../../data/repo';
import { parseNum } from '../../lib/number';
import type { Exercise, Routine, RoutineItem, Session } from '../../types';
import { arrange, blockKey, DEFAULT_ROUNDS, newSession, progresses, sessionOf } from '../../workout/sessions';
import { AddSession, SessionHead, SessionSelect, sessionTitle } from '../entry/SessionHead';
import { ExercisePicker } from '../exercise/ExercisePicker';
import { routineTitle } from '../../workout/routineTitle';

type Draft = { exerciseId: string; sessionId?: string; order: number; min: string; max: string };

export function RoutineEditor(p: { routine?: Routine; nextOrder: number; exercises: Map<string, Exercise>; onDone(): void }) {
  const r = p.routine;
  const [name, setName] = useState(r?.name ?? '');
  const [intensity, setIntensity] = useState<'heavy' | 'light' | ''>(r?.intensity ?? '');
  const [items, setItems] = useState<Draft[]>(
    arrange(r?.sessions, [...(r?.items ?? [])].sort((a, b) => a.order - b.order)).map((i) => ({ exerciseId: i.exerciseId, sessionId: i.sessionId, order: i.order, min: String(i.targetRepsMin), max: String(i.targetRepsMax) })),
  );
  const [sessions, setSessions] = useState<Session[]>(r?.sessions ?? []);
  const [addTo, setAddTo] = useState('');
  const [error, setError] = useState('');
  const label = r ? `${routineTitle(r)} 편집` : '새 루틴';

  const move = (i: number, dir: -1 | 1) => setItems((xs) => { const c = [...xs]; [c[i], c[i + dir]] = [c[i + dir], c[i]]; return c; });
  // 세션이 바뀌면 운동 순서도 세션 순서에 맞춘다
  const changeSessions = (next: Session[], keep: (d: Draft) => boolean = () => true) => { setSessions(next); setItems((xs) => arrange(next, xs.filter(keep))); };
  const patchSession = (id: string, patch: Partial<Session>) => setSessions((xs) => xs.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  const has = (exerciseId: string, sessionId: string) => items.some((x) => x.exerciseId === exerciseId && (x.sessionId ?? '') === sessionId);
  const moveSession = (i: number, dir: -1 | 1) => { const c = [...sessions]; [c[i], c[i + dir]] = [c[i + dir], c[i]]; changeSessions(c); };
  const removeSession = (s: Session) => {
    const count = items.filter((i) => i.sessionId === s.id).length;
    if (count && !window.confirm(`${sessionTitle(sessions, s.id)} 세션과 안에 있는 운동 ${count}개를 함께 뺄까요?`)) return;
    if (addTo === s.id) setAddTo('');
    changeSessions(sessions.filter((x) => x.id !== s.id), (d) => d.sessionId !== s.id);
  };
  const setField = (i: number, f: 'min' | 'max', v: string) => setItems((xs) => xs.map((x, j) => (j === i ? { ...x, [f]: v } : x)));

  const save = async () => {
    if (!name.trim()) return setError('루틴 이름을 입력해 주세요');
    const parsed: RoutineItem[] = [];
    for (const [order, it] of items.entries()) {
      let min = parseNum(it.min); let max = parseNum(it.max);
      const at = it.sessionId ? { sessionId: it.sessionId } : {};
      // 목표 범위를 쓰지 않는 세션은 칸이 안 보이므로, 잘못된 값이면 기본값으로 둔다
      if (!progresses(sessionOf(sessions, it)?.kind) && !(min && max && Number.isInteger(min) && Number.isInteger(max) && min <= max)) {
        ({ min, max } = DEFAULT_RANGE[p.exercises.get(it.exerciseId)?.measure ?? 'reps']);
      }
      if (min === undefined || max === undefined || !Number.isInteger(min) || !Number.isInteger(max) || min < 1 || min > max) {
        return setError(`${p.exercises.get(it.exerciseId)?.name ?? '운동'}: 목표 횟수 범위를 확인해 주세요 (최소 ≤ 최대)`);
      }
      parsed.push({ exerciseId: it.exerciseId, ...at, order, targetRepsMin: min, targetRepsMax: max });
    }
    await repo.saveRoutine({ ...(r ?? { kind: 'workout' as const, order: p.nextOrder }), name: name.trim(), intensity: intensity || null, items: parsed, sessions: sessions.length ? sessions : undefined });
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
      {[undefined, ...sessions].map((g, gi) => {
        const rows = items.map((it, i) => ({ it, i })).filter(({ it }) => sessionOf(sessions, it)?.id === g?.id);
        if (!g && rows.length === 0) return null;
        return (
          <section key={g?.id ?? 'none'} className={sessions.length ? 'session' : undefined} aria-label={sessions.length ? sessionTitle(sessions, g?.id ?? '') : undefined}>
            {g ? (
              <SessionHead title={sessionTitle(sessions, g.id)} session={g} first={gi === 1} last={gi === sessions.length}
                onMode={(mode) => patchSession(g.id, { mode, rounds: mode === 'rounds' ? DEFAULT_ROUNDS : undefined })}
                onRounds={(rounds) => patchSession(g.id, { rounds })} onMove={(dir) => moveSession(gi - 1, dir)} onRemove={() => removeSession(g)} />
            ) : sessions.length > 0 && <h3 className="muted">세션 없음</h3>}
            <ul className="item-list">
              {rows.map(({ it, i }, n0) => {
                const n = p.exercises.get(it.exerciseId)?.name ?? '(알 수 없는 운동)';
                return (
                  <li key={blockKey(it)} className="row">
                    <span className="item-name">{n}</span>
                    <button className="icon" aria-label={`${n} 위로`} disabled={n0 === 0} onClick={() => move(i, -1)}>↑</button>
                    <button className="icon" aria-label={`${n} 아래로`} disabled={n0 === rows.length - 1} onClick={() => move(i, 1)}>↓</button>
                    <button className="icon" aria-label={`${n} 빼기`} onClick={() => setItems((xs) => xs.filter((_, j) => j !== i))}>×</button>
                    {(progresses(g?.kind) || sessions.length > 0) && <div className={sessions.length ? 'row item-fields' : 'row'}>
                    {progresses(g?.kind) && (<>
                      <span className="muted">목표</span>
                      <input aria-label={`${n} 목표 최소`} inputMode="numeric" value={it.min} style={{ width: '3em' }} onChange={(e) => setField(i, 'min', e.target.value)} />
                      ~
                      <input aria-label={`${n} 목표 최대`} inputMode="numeric" value={it.max} style={{ width: '3em' }} onChange={(e) => setField(i, 'max', e.target.value)} />
                      <span className="muted">{p.exercises.get(it.exerciseId)?.measure === 'seconds' ? 's' : '회'}</span>
                    </>)}
                    {sessions.length > 0 && (
                      <SessionSelect label={`${n} 세션`} sessions={sessions} value={g?.id ?? ''} disabled={(id) => has(it.exerciseId, id)}
                        onChange={(id) => setItems((xs) => arrange(sessions, xs.map((x, j) => (j === i ? { ...x, sessionId: id || undefined } : x))))} />
                    )}
                    </div>}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      <div className="row">
        <AddSession onAdd={(kind) => { const s = newSession(kind); changeSessions([...sessions, s]); setAddTo(s.id); }} />
        {sessions.length > 0 && <span className="muted small">추가할 곳</span>}
        {sessions.length > 0 && <SessionSelect label="추가할 곳" sessions={sessions} value={addTo} onChange={setAddTo} />}
      </div>
      <ExercisePicker onPick={(ex) => { if (!has(ex.id, addTo)) setItems((xs) => arrange(sessions, [...xs, { exerciseId: ex.id, sessionId: addTo || undefined, order: xs.length, min: '8', max: '10' }])); }} />
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row">
        <button className="primary" onClick={() => void save()}>루틴 저장</button>
        <button className="chip" onClick={p.onDone}>취소</button>
      </div>
    </fieldset>
  );
}
