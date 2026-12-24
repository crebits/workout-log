import { useState, type ReactNode } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { EntryExercise, Exercise, WorkoutSet } from '../../types';
import type { ExerciseHint } from '../../workout/prefill';
import { setMeasure } from '../../workout/measure';
import { toRounds } from '../../workout/sessions';
import { NumInput } from './SetRow';
import { hintText } from './format';

/** 라운드 세션의 운동 한 줄: 한 라운드에 할 값만 적는다 */
export function RoundRow(p: {
  exercise: Exercise | undefined; block: EntryExercise; rounds: number; hint?: ExerciseHint; trophy: boolean; sortId: string;
  /** 세션 옮기기 칸 */
  mover: ReactNode;
  onChange(b: EntryExercise): void; onRemove(): void; onEditExercise(): void;
}) {
  const [more, setMore] = useState(false);
  const ex = p.exercise;
  const name = ex?.name ?? '(알 수 없는 운동)';
  const type = ex?.type ?? 'weight';
  const set: WorkoutSet = p.block.sets[0] ?? { isWarmup: false };
  const change = (patch: Partial<WorkoutSet>) => p.onChange({ ...p.block, sets: toRounds([{ ...set, isWarmup: false, ...patch }], p.rounds) });
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id: p.sortId });
  const last = ex ? hintText(ex, p.hint) : '';
  const input = (label: string, value: number | undefined, unit: string, on: (v: number | undefined) => void, integer = false) => (
    <label className="field">
      <NumInput label={`${name} ${label}`} value={value} integer={integer} width="3.4em" onChange={on} />
      <span className="unit">{unit}</span>
    </label>
  );
  const timed = setMeasure(set, ex?.measure ?? 'reps') === 'seconds';

  return (
    <article ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className="ex-block round-row">
      <header>
        <button className="handle" aria-label={`${name} 끌어서 순서 바꾸기`} {...attributes} {...listeners}>≡</button>
        <button className="ex-name" aria-expanded={more} onClick={() => setMore((v) => !v)}>{name}</button>
        {p.trophy && <span aria-label="신기록" title="신기록">🏆</span>}
        <span className="spacer" />
        {type === 'cardio' ? (<>
          {input('시간(분)', set.durationSec === undefined ? undefined : set.durationSec / 60, '분', (v) => change({ durationSec: v === undefined ? undefined : Math.round(v * 60) }))}
          {input('거리(km)', set.distanceKm, 'km', (v) => change({ distanceKm: v }))}
        </>) : (<>
          {type === 'weight' ? input('무게', set.weightKg, 'kg', (v) => change({ weightKg: v })) : input('추가 무게', set.addedWeightKg, '+kg', (v) => change({ addedWeightKg: v }))}
          {timed ? input('시간(초)', set.durationSec, 's', (v) => change({ durationSec: v }), true) : input('횟수', set.reps, '회', (v) => change({ reps: v }), true)}
        </>)}
        <button className="icon" aria-label={`${name} 빼기`} onClick={p.onRemove}>×</button>
      </header>
      {(last || p.hint?.ready || p.hint?.bodyweightReady) && (
        <p className="hint">
          {last && <span>{last}</span>}
          {p.hint?.ready && <strong className="up">⬆ 무게 올릴 차례</strong>}
          {p.hint?.bodyweightReady && <strong className="up">추가 무게 고려</strong>}
        </p>
      )}
      {more && (<>
        {ex?.note && <p className="note">📌 {ex.note}</p>}
        <div className="row">{p.mover}<button className="chip" onClick={p.onEditExercise}>운동 정보</button></div>
      </>)}
    </article>
  );
}
