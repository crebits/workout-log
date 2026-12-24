import type { Session } from '../../types';
import { DEFAULT_ROUNDS, MAX_ROUNDS, SESSION_KINDS, SESSION_LABEL } from '../../workout/sessions';
import type { SessionKind } from '../../types';
import { NumInput } from './SetRow';

/** 화면에 보이는 세션 이름: "2. 스트렝스" */
export const sessionTitle = (sessions: Session[], id: string): string => {
  const i = sessions.findIndex((s) => s.id === id);
  return i < 0 ? '세션 없음' : `${i + 1}. ${SESSION_LABEL[sessions[i].kind]}`;
};

/** 세션 제목 줄: 입력 방식, 순서, 빼기, 라운드 수, 메트콘 결과 */
export function SessionHead(p: {
  title: string; session: Session; first: boolean; last: boolean;
  /** 메트콘 결과 칸을 보일지 (루틴에서는 안 보인다) */
  withResult?: boolean;
  lastResult?: string;
  onMode(mode: Session['mode']): void;
  onRounds(n: number): void;
  onResult?(r: Session['result']): void;
  onMove(dir: -1 | 1): void;
  onRemove(): void;
}) {
  const { session: s, title } = p;
  const metcon = p.withResult && s.kind === 'metcon';
  const total = s.result?.durationSec;
  const setTime = (min: number | undefined, sec: number | undefined) =>
    p.onResult?.({ ...s.result, durationSec: min === undefined && sec === undefined ? undefined : (min ?? 0) * 60 + (sec ?? 0) });
  const min = total === undefined ? undefined : Math.floor(total / 60);
  const sec = total === undefined ? undefined : total % 60;
  return (
    <header className="session-head">
      <div className="session-title">
        <h3>{title}</h3>
        <span className="spacer" />
        <div className="seg" role="radiogroup" aria-label={`${title} 입력 방식`}>
          {(['sets', 'rounds'] as const).map((m) => (
            <button key={m} role="radio" aria-checked={s.mode === m} className={s.mode === m ? 'on' : ''}
              onClick={() => { if (s.mode !== m) p.onMode(m); }}>{m === 'sets' ? '세트별' : '라운드'}</button>
          ))}
        </div>
        <button className="icon" aria-label={`${title} 세션 위로`} disabled={p.first} onClick={() => p.onMove(-1)}>↑</button>
        <button className="icon" aria-label={`${title} 세션 아래로`} disabled={p.last} onClick={() => p.onMove(1)}>↓</button>
        <button className="icon" aria-label={`${title} 세션 빼기`} onClick={p.onRemove}>×</button>
      </div>
      {metcon && p.lastResult && <p className="hint">지난번: {p.lastResult}</p>}
      {(s.mode === 'rounds' || metcon) && (
        <div className="row">
          {s.mode === 'rounds' && (
            <label className="field"><span className="unit">라운드</span>
              <NumInput label={`${title} 라운드 수`} value={s.rounds ?? DEFAULT_ROUNDS} integer max={MAX_ROUNDS} width="3em"
                onChange={(v) => { if (v !== undefined && v >= 1) p.onRounds(v); }} />
            </label>
          )}
          {metcon && (<>
            <label className="field"><span className="unit">시간</span>
              <NumInput label={`${title} 결과 분`} value={min} integer max={999} width="3em" onChange={(v) => setTime(v, sec || undefined)} /><span className="unit">분</span></label>
            <label className="field">
              <NumInput label={`${title} 결과 초`} value={sec} integer max={59} width="3em" onChange={(v) => setTime(min || undefined, v)} /><span className="unit">초</span></label>
            <label className="field"><span className="unit">+</span>
              <NumInput label={`${title} 남은 횟수`} value={s.result?.extraReps} integer width="3em" onChange={(v) => p.onResult?.({ ...s.result, extraReps: v })} /><span className="unit">회</span></label>
          </>)}
        </div>
      )}
    </header>
  );
}

export function AddSession({ onAdd }: { onAdd(kind: SessionKind): void }) {
  return (
    <select className="add-session" aria-label="세션 추가" value="" onChange={(e) => { if (e.target.value) onAdd(e.target.value as SessionKind); }}>
      <option value="">+ 세션</option>
      {SESSION_KINDS.map((k) => <option key={k} value={k}>{SESSION_LABEL[k]}</option>)}
    </select>
  );
}

/** 운동을 다른 세션으로 옮기거나 추가할 세션을 고르는 칸 */
export function SessionSelect(p: { label: string; sessions: Session[]; value: string; disabled?(id: string): boolean; onChange(id: string): void }) {
  return (
    <select aria-label={p.label} value={p.value} onChange={(e) => p.onChange(e.target.value)}>
      {[{ id: '' }, ...p.sessions].map((s) => (
        <option key={s.id} value={s.id} disabled={s.id !== p.value && p.disabled?.(s.id)}>{sessionTitle(p.sessions, s.id)}</option>
      ))}
    </select>
  );
}
