import type { Session } from '../../types';
import { SESSION_LABEL } from '../../workout/sessions';
import { itemKey, type SpeechPlan } from '../../workout/speech';
import type { NameFix } from '../../workout/hearing';
import { describe, filledText } from './SpeechAdd';

/** 말해서 기록한 내용. 잘못 알아들었으면 바로 되돌린다 */
export function SpeechResult({ plan, append, sessions, fixes, onUndo }: { fixes: NameFix[]; plan: SpeechPlan; append: ReadonlySet<string>; sessions: Session[]; onUndo(): void }) {
  const rounds = (s: Session | undefined) => (s?.mode === 'rounds' ? s.rounds : undefined);
  return (
    <fieldset className="panel speech-result" role="group" aria-label="기록했어요">
      <strong role="status">기록했어요</strong>
      {plan.groups.map((g) => (
        <div key={g.session.id}>
          {(plan.groups.length > 1 || g.isNew || g.items.length === 0) && <p className="hint">{SESSION_LABEL[g.session.kind]}{rounds(g.session) ? ` · ${rounds(g.session)}라운드` : ''}</p>}
          {g.items.map((i) => i.exercise && (
            <div key={itemKey(g, i)}>
              <p><strong>{i.exercise.name}</strong> {describe(i.exercise, i.sets, rounds(g.session))}{append.has(itemKey(g, i)) ? ' (이어 붙임)' : ''}</p>
              {i.existing && <p className="hint">전: {describe(i.exercise, i.existing.sets, rounds(sessions.find((s) => s.id === g.session.id)))}</p>}
              {filledText(i) && <p className="hint">{filledText(i)}</p>}
            </div>
          ))}
        </div>
      ))}
      {fixes.map((f) => <p key={f.heard} className="hint">바로잡음: {f.heard} → {f.name}</p>)}
      <div className="row"><button className="chip" onClick={onUndo}>되돌리기</button></div>
    </fieldset>
  );
}
