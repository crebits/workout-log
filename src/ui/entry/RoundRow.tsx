import { useState, type ReactNode } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { EntryExercise, Exercise, Session, WorkoutSet } from '../../types';
import type { ExerciseHint } from '../../workout/prefill';
import { setMeasure, withCount } from '../../workout/measure';
import { applyReps, countsReps, DEFAULT_ROUNDS, follows, toRounds } from '../../workout/sessions';
import { NumInput } from './SetRow';
import { RepBoxes } from './SessionHead';
import { hintText } from './format';

/**
 * 라운드 세션의 운동 한 줄. 무게는 한 번만 적고, 횟수는 셋 중 하나다:
 * 모든 라운드 같게(한 칸) / 이 운동만 라운드마다 다르게(여러 칸) / 세션의 공통 횟수를 따름(칸 없음)
 */
export function RoundRow(p: {
  exercise: Exercise | undefined; block: EntryExercise; session: Session; hint?: ExerciseHint; trophy: boolean; sortId: string;
  /** 세션 옮기기 칸 */
  mover: ReactNode;
  onChange(b: EntryExercise): void; onRemove(): void; onEditExercise(): void;
}) {
  const [more, setMore] = useState(false);
  const [split, setSplit] = useState(false);
  const { exercise: ex, session } = p;
  const name = ex?.name ?? '(알 수 없는 운동)';
  const type = ex?.type ?? 'weight';
  const cardio = type === 'cardio';
  const rounds = session.rounds ?? DEFAULT_ROUNDS;
  const sets = p.block.sets.length === rounds ? p.block.sets : toRounds(p.block.sets, rounds, cardio);
  const first = sets[0];
  const timed = !cardio && setMeasure(first, ex?.measure ?? 'reps') === 'seconds';
  const measure = timed ? 'seconds' : 'reps';
  const count = (s: WorkoutSet) => (timed ? s.durationSec : s.reps);
  const shared = follows(ex, p.block, session);
  const varied = !cardio && !shared && rounds > 1 && (split || sets.some((s) => count(s) !== count(first)));

  const save = (next: WorkoutSet[]) => p.onChange({ ...p.block, sets: next });
  const patch = (v: Partial<WorkoutSet>) => save(sets.map((s) => ({ ...s, ...v })));
  const setCount = (v: number | undefined, at?: number) => save(sets.map((s, i) => (at === undefined || i === at ? withCount(measure, s, v) : s)));
  const same = () => { setSplit(false); setCount(count(first)); };

  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id: p.sortId });
  const last = ex ? hintText(ex, p.hint) : '';
  const input = (label: string, value: number | undefined, unit: string, on: (v: number | undefined) => void, integer = false) => (
    <label className="field">
      <NumInput label={`${name} ${label}`} value={value} integer={integer} width="3.4em" onChange={on} />
      <span className="unit">{unit}</span>
    </label>
  );

  return (
    <article ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className="ex-block round-row">
      <header>
        <button className="handle" aria-label={`${name} 끌어서 순서 바꾸기`} {...attributes} {...listeners}>≡</button>
        <button className="ex-name" aria-expanded={more} onClick={() => setMore((v) => !v)}>{name}</button>
        {p.trophy && <span aria-label="신기록" title="신기록">🏆</span>}
        {cardio ? (<>
          {input('시간(분)', first.durationSec === undefined ? undefined : first.durationSec / 60, '분', (v) => patch({ durationSec: v === undefined ? undefined : Math.round(v * 60) }))}
          {input('거리(km)', first.distanceKm, 'km', (v) => patch({ distanceKm: v }))}
        </>) : (<>
          {type === 'weight' ? input('무게', first.weightKg, 'kg', (v) => patch({ weightKg: v })) : input('추가 무게', first.addedWeightKg, '+kg', (v) => patch({ addedWeightKg: v }))}
          {!shared && !varied && input(timed ? '시간(초)' : '횟수', count(first), timed ? 's' : '회', (v) => setCount(v), true)}
        </>)}
        <button className="icon" aria-label={`${name} 빼기`} onClick={p.onRemove}>×</button>
      </header>
      {varied && <RepBoxes label={name} values={sets.map(count)} unit={timed ? 's' : '회'} onChange={(i, v) => setCount(v, i)} />}
      {(last || p.hint?.ready || p.hint?.bodyweightReady) && (
        <p className="hint">
          {last && <span>{last}</span>}
          {p.hint?.ready && <strong className="up">⬆ 무게 올릴 차례</strong>}
          {p.hint?.bodyweightReady && <strong className="up">추가 무게 고려</strong>}
        </p>
      )}
      {more && (<>
        {ex?.note && <p className="note">📌 {ex.note}</p>}
        {cardio && (
          <div className="row">
            {input('평균 심박', first.avgHeartRate, '평균bpm', (v) => patch({ avgHeartRate: v }), true)}
            {input('최고 심박', first.maxHeartRate, '최고bpm', (v) => patch({ maxHeartRate: v }), true)}
            {input('케이던스', first.avgCadence, 'spm', (v) => patch({ avgCadence: v }), true)}
          </div>
        )}
        <div className="row">
          {session.reps && countsReps(ex) && (shared
            ? <button className="chip" onClick={() => p.onChange({ ...p.block, sets, ownReps: true })}>이 운동만 따로</button>
            : <button className="chip" onClick={() => { const { ownReps: _o, ...b } = p.block; setSplit(false); p.onChange({ ...b, sets: applyReps(sets, session.reps!) }); }}>공통 횟수 따르기</button>)}
          {!cardio && !shared && rounds > 1 && (varied
            ? <button className="chip" onClick={same}>모든 라운드 같게</button>
            : <button className="chip" onClick={() => setSplit(true)}>라운드마다 다르게</button>)}
          {p.mover}
          <button className="chip" onClick={p.onEditExercise}>운동 정보</button>
        </div>
      </>)}
    </article>
  );
}
