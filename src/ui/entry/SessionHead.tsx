import type { Session, SessionKind } from '../../types';
import { DEFAULT_ROUNDS, MAX_ROUNDS, SESSION_KINDS, SESSION_LABEL } from '../../workout/sessions';
import { NumInput } from './SetRow';

/** 화면에 보이는 세션 이름: "2. 스트렝스" */
export const sessionTitle = (sessions: Session[], id: string): string => {
  const i = sessions.findIndex((s) => s.id === id);
  return i < 0 ? '' : `${i + 1}. ${SESSION_LABEL[sessions[i].kind]}`;
};

/** 라운드마다 하나씩 적는 횟수 칸 */
export function RepBoxes(p: { label: string; values: (number | null | undefined)[]; unit: string; onChange(i: number, v: number | undefined): void }) {
  return (
    <div className="rep-boxes">
      {p.values.map((v, i) => (
        <NumInput key={i} label={`${p.label} ${i + 1}라운드`} value={v ?? undefined} integer width="3em" onChange={(n) => p.onChange(i, n)} />
      ))}
      <span className="unit">{p.unit}</span>
    </div>
  );
}

/** 세션 제목 줄: 종류, 입력 방식, 순서, 빼기, 라운드 수, 공통 횟수, 메트콘 결과 */
export function SessionHead(p: {
  title: string; session: Session; first: boolean; last: boolean;
  /** 메트콘 결과 칸을 보일지 (루틴에서는 안 보인다) */
  withResult?: boolean;
  lastResult?: string;
  onKind(kind: SessionKind): void;
  onMode(mode: Session['mode']): void;
  onRounds(n: number): void;
  /** 라운드 수를 적기 시작하고 끝낼 때. "15"를 적는 중 "1"에서 뒤 라운드 값이 사라지지 않게 처음 값을 기억하는 데 쓴다 */
  onRoundsFocus(on: boolean): void;
  onToggleReps(): void;
  onRep(i: number, v: number | undefined): void;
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
  const rounds = s.rounds ?? DEFAULT_ROUNDS;
  return (
    <header className="session-head">
      <div className="session-title">
        <span className="kind">
          <h3>{title}</h3><span className="caret" aria-hidden="true">▾</span>
          <select aria-label={`${title} 종류`} value={s.kind} onChange={(e) => p.onKind(e.target.value as SessionKind)}>
            {SESSION_KINDS.map((k) => <option key={k} value={k}>{SESSION_LABEL[k]}</option>)}
          </select>
        </span>
        <span className="spacer" />
        <div className="seg" role="radiogroup" aria-label={`${title} 입력 방식`}>
          {(['sets', 'rounds'] as const).map((m) => (
            <button key={m} role="radio" aria-checked={s.mode === m} className={s.mode === m ? 'on' : ''}
              onClick={() => { if (s.mode !== m) p.onMode(m); }}>{m === 'sets' ? '세트별' : '라운드'}</button>
          ))}
        </div>
        {!(p.first && p.last) && (<>
        <button className="icon" aria-label={`${title} 세션 위로`} disabled={p.first} onClick={() => p.onMove(-1)}>↑</button>
        <button className="icon" aria-label={`${title} 세션 아래로`} disabled={p.last} onClick={() => p.onMove(1)}>↓</button>
        </>)}
        <button className="icon" aria-label={`${title} 세션 빼기`} onClick={p.onRemove}>×</button>
      </div>
      {metcon && p.lastResult && <p className="hint">지난번: {p.lastResult}</p>}
      {(s.mode === 'rounds' || metcon) && (
        <div className="row">
          {s.mode === 'rounds' && (
            <label className="field" onFocus={() => p.onRoundsFocus(true)} onBlur={() => p.onRoundsFocus(false)}><span className="unit">라운드</span>
              <NumInput label={`${title} 라운드 수`} value={rounds} integer max={MAX_ROUNDS} width="3em"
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
          {s.mode === 'rounds' && (rounds > 1 || s.reps) && (<>
          <button className={`pill small ${s.reps ? 'on' : ''}`} aria-pressed={!!s.reps} aria-label={`${title} 라운드마다 다르게`} onClick={p.onToggleReps}>
            {s.reps ? '라운드마다 다르게' : '라운드마다 다르게 (21-15-9)'}
          </button>
          {s.reps && <RepBoxes label={`${title} 공통 횟수`} values={s.reps} unit="회" onChange={p.onRep} />}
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

/** 운동을 다른 세션으로 옮기는 칸 */
export function SessionSelect(p: { label: string; sessions: Session[]; value: string; disabled(id: string): boolean; onChange(id: string): void }) {
  return (
    <select aria-label={p.label} value={p.value} onChange={(e) => p.onChange(e.target.value)}>
      {p.sessions.map((s) => (
        <option key={s.id} value={s.id} disabled={s.id !== p.value && p.disabled(s.id)}>{sessionTitle(p.sessions, s.id)}</option>
      ))}
    </select>
  );
}
