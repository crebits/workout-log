import { useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { live, repo } from '../../data/repo';
import type { Exercise } from '../../types';
import { ExerciseForm } from './ExerciseForm';

const MAX = 8;

export function ExercisePicker({ onPick, initial = '', text, onText, sentence }: {
  onPick(ex: Exercise): void;
  /** 처음에 적혀 있을 이름 */
  initial?: string;
  /** 적은 글을 밖에서 다룰 때 */
  text?: string; onText?(t: string): void;
  /** 글이 이름이 아니라 기록하는 말일 때 목록 대신 보여줄 것 */
  sentence?: ReactNode;
}) {
  const [own, setOwn] = useState(initial);
  const q = text ?? own;
  const setQ = onText ?? setOwn;
  const [creating, setCreating] = useState<string | null>(null);
  const exercises = live.exercises();
  const entries = live.entries();

  const lastUsed = useMemo(() => {
    const m = new Map<string, string>();
    for (const e of entries ?? []) for (const b of e.exercises) if ((m.get(b.exerciseId) ?? '') < e.date) m.set(b.exerciseId, e.date);
    return m;
  }, [entries]);

  const query = q.trim().toLowerCase();
  const matches = useMemo(() => {
    if (!query) return [];
    return (exercises ?? [])
      .filter((e) => e.name.toLowerCase().includes(query))
      .sort((a, b) => (lastUsed.get(b.id) ?? '').localeCompare(lastUsed.get(a.id) ?? '') || a.name.localeCompare(b.name, 'ko'))
      .slice(0, MAX);
  }, [exercises, query, lastUsed]);
  const exact = matches.some((e) => e.name.toLowerCase() === query);

  const pick = (ex: Exercise) => { setQ(''); setCreating(null); onPick(ex); };

  if (creating !== null) {
    return <ExerciseForm initialName={creating} onSaved={pick} onCancel={() => setCreating(null)} />;
  }
  const onKeyDown = async (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
    if (sentence) return; // 말한 글에서는 줄만 바꾼다. 추가는 버튼으로 확인한다
    e.preventDefault();
    if (!query) return;
    // Enter는 정확히 같은 이름만 고른다. 일부만 같으면 새 운동으로 (목록에서 눌러 고를 수 있음)
    const found = await repo.findExerciseByName(q);
    if (found) pick(found); else setCreating(q.trim());
  };
  return (
    <div className="picker">
      {onText
        ? <textarea aria-label="운동 추가" placeholder="+ 운동 추가 (예: 벤치 60에 8회 3세트)" value={q} onKeyDown={(e) => void onKeyDown(e)}
            rows={Math.min(6, q.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 22)), 0))} onChange={(e) => setQ(e.target.value)} />
        : <input aria-label="운동 추가" placeholder="+ 운동 추가 (이름 입력)" value={q} onKeyDown={(e) => void onKeyDown(e)} onChange={(e) => setQ(e.target.value)} />}
      {sentence}
      {query && !sentence && (
        <ul role="listbox" aria-label="운동 목록">
          {matches.map((e) => (
            <li key={e.id} role="option" aria-selected={false} onClick={() => pick(e)}>{e.name}</li>
          ))}
          {!exact && <li role="option" aria-selected={false} className="new" onClick={() => setCreating(q.trim())}>새 운동: {q.trim()}</li>}
        </ul>
      )}
    </div>
  );
}
