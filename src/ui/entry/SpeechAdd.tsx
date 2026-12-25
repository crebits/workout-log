import { useMemo, useState } from 'react';
import type { Entry, EntryExercise, Exercise, ISODate, Session, WorkoutSet } from '../../types';
import { formatCount } from '../../workout/measure';
import { SESSION_LABEL } from '../../workout/sessions';
import { canApply, interpret, itemKey, type Source, type SpeechItem, type SpeechPlan } from '../../workout/speech';
import { ExerciseForm } from '../exercise/ExerciseForm';
import { sessionTitle } from './SessionHead';
import { summarizeBlock } from './format';

const FROM: Record<Source, string> = { now: '지금 값', last: '지난번 값', basic: '기본값' };
const NEW = '__new__';

const describe = (ex: Exercise, sets: WorkoutSet[], rounds?: number) => {
  if (ex.type === 'weight' && sets.every((s) => s.weightKg === undefined)) {
    const counts = new Set(sets.map((s) => formatCount(s))).size === 1 && rounds ? sets.slice(0, 1) : sets;
    return `${rounds && rounds > 1 ? `${rounds}라운드 · ` : ''}${counts.map((s) => formatCount(s, true)).join(', ')}`;
  }
  return summarizeBlock(ex, sets, rounds) || '값 없음';
};
const filledText = (i: SpeechItem) => (['now', 'last', 'basic'] as const)
  .map((src) => { const what = i.filled.filter((f) => f.from === src).map((f) => f.what); return what.length ? `${what.join('·')}: ${FROM[src]}` : ''; }).filter(Boolean).join(' / ');

/** 말하거나 붙여넣은 글을 알아들은 대로 보여주고, 확인을 받아 추가한다 */
export function SpeechAdd(p: {
  text: string; date: ISODate; entries: Entry[]; exercises: Map<string, Exercise>;
  sessions: Session[]; blocks: EntryExercise[]; session: Session;
  onApply(plan: SpeechPlan, append: ReadonlySet<string>): void;
  onCancel(): void;
}) {
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [append, setAppend] = useState<ReadonlySet<string>>(new Set());
  /** 새로 등록하는 이름. said가 없으면 적은 글 전체가 이름이다 */
  const [creating, setCreating] = useState<{ name: string; said?: string } | null>(null);
  const live = useMemo(() => [...p.exercises.values()].filter((e) => !e.deletedAt).sort((a, b) => a.name.localeCompare(b.name, 'ko')), [p.exercises]);
  const plan = useMemo(
    () => interpret(p.text, { exercises: live, entries: p.entries, date: p.date, sessions: p.sessions, blocks: p.blocks, sessionId: p.session.id, choices }),
    [p.text, live, p.entries, p.date, p.sessions, p.blocks, p.session.id, choices],
  );
  const unmatched = plan.groups.some((g) => g.items.some((i) => !i.exercise));

  if (creating) {
    return <ExerciseForm initialName={creating.name} onCancel={() => setCreating(null)}
      onSaved={(ex) => { if (creating.said) setChoices((c) => ({ ...c, [creating.said!]: ex.id })); setCreating(null); }} />;
  }
  let added = 0;
  return (
    <fieldset className="panel speech" role="group" aria-label="알아들은 내용">
      {plan.groups.length === 0 && <p className="hint">운동 이름과 숫자를 함께 말해 주세요.</p>}
      {plan.groups.map((g) => {
        const s = g.session;
        const title = g.isNew ? `${p.sessions.length + ++added}. ${SESSION_LABEL[s.kind]} (새 세션)` : sessionTitle(p.sessions, s.id);
        const rounds = s.mode === 'rounds' ? s.rounds : undefined;
        const was = p.sessions.find((x) => x.id === s.id);
        const now = was?.mode === 'rounds' ? was.rounds : undefined;
        return (
          <section key={s.id} aria-label={`${title} 알아들은 내용`}>
            <strong>{title}{rounds ? ` · ${rounds}라운드` : ''}{s.reps ? ` · ${s.reps.map((r) => r ?? '·').join('-')}회` : ''}</strong>
            {g.loses && <p className="hint warn">라운드로 바뀌어 이 세션에 적어 둔 운동은 무게가 첫 세트 값 하나로, 세트 수는 라운드 수로 맞춰지고 워밍업 세트는 사라집니다.</p>}
            {g.items.length === 0 && !g.changed && <p className="hint warn">이 세션에 넣을 운동 이름을 말해 주세요.</p>}
            <ul>
              {g.items.map((i, n) => {
                const key = itemKey(g, i);
                const joined = append.has(key);
                return (
                  <li key={`${n}:${key}`}>
                    <div className="row">
                      <select aria-label={`${i.said} 운동 고르기`} value={i.exercise?.id ?? ''} className={i.exercise ? '' : 'missing'}
                        onChange={(e) => { const v = e.target.value; if (v === NEW) setCreating({ name: i.said, said: i.said }); else if (v) setChoices((c) => ({ ...c, [i.said]: v })); }}>
                        {!i.exercise && <option value="">"{i.said}" 없음 · 고르기</option>}
                        <option value={NEW}>+ 새 운동으로 등록: {i.said}</option>
                        {live.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
                      </select>
                      {i.exercise && <span className="what">{describe(i.exercise, i.sets, rounds)}</span>}
                    </div>
                    {i.exercise && i.existing && (
                      <div className="row">
                        <span className="hint">지금: {describe(i.exercise, i.existing.sets, now)}</span>
                        {!rounds && (
                          <div className="seg" role="radiogroup" aria-label={`${i.exercise.name} 넣는 방법`}>
                            {[false, true].map((on) => (
                              <button key={String(on)} role="radio" aria-checked={joined === on} className={joined === on ? 'on' : ''}
                                onClick={() => setAppend((a) => { const next = new Set(a); if (on) next.add(key); else next.delete(key); return next; })}>{on ? '이어 붙이기' : '바꾸기'}</button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                    {filledText(i) && <p className="hint">{filledText(i)}</p>}
                    {i.notes.map((t) => <p key={t} className="hint warn">{t}</p>)}
                    {!i.exercise && <button className="chip" onClick={() => setCreating({ name: i.said, said: i.said })}>새 운동으로 등록</button>}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      {plan.unknown.length > 0 && <p className="hint warn" role="status">못 알아들은 말: {plan.unknown.join(', ')}</p>}
      <div className="row">
        <button className="primary small-btn" disabled={!canApply(plan)} onClick={() => p.onApply(plan, append)}>모두 추가</button>
        <button className="chip" onClick={p.onCancel}>취소</button>
        {/* "3단 로우"처럼 숫자가 든 새 이름도 등록할 수 있게 */}
        {unmatched && !p.text.trim().includes('\n') && <button className="chip" onClick={() => setCreating({ name: p.text.trim() })}>적은 글 전체를 운동 이름으로 등록</button>}
      </div>
    </fieldset>
  );
}
