import { GOAL_LABEL, GOALS, LIMITS, MAX_DAYS, MAX_NOTE, type Goal, type Wish } from '../../ai/suggest';

const MINUTES = [30, 45, 60, 75, 90, 120];
const upTo = ([from, to]: readonly [number, number]) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

/** 추천받을 조건 */
export function SuggestForm(p: { wish: Wish; onChange(w: Wish): void; onAsk(): void; onClose(): void; error: string }) {
  const w = p.wish;
  const patch = (x: Partial<Wish>) => p.onChange({ ...w, ...x });
  const setGoal = (goal: Goal) => patch({ goal, also: GOALS.filter((g) => g !== goal && (w.also.includes(g) || g === w.goal)) });
  const pick = (label: string, k: 'workDays' | 'restDays' | 'repeat' | 'minutes', values: number[]) => (
    <select aria-label={label} value={w[k]} onChange={(e) => {
      const next = { ...w, [k]: Number(e.target.value) };
      p.onChange({ ...next, repeat: Math.min(next.repeat, Math.max(1, Math.floor(MAX_DAYS / next.workDays))) });
    }}>{values.map((n) => <option key={n} value={n}>{n}</option>)}</select>
  );
  return (
    <fieldset className="panel suggest-form" role="group" aria-label="루틴 추천 조건">
      <legend>루틴 추천</legend>
      <div className="stack"><span className="muted small">주 목표</span>
        <div className="muscles" role="radiogroup" aria-label="주 목표">
          {GOALS.map((g) => <label key={g} className={`pill ${w.goal === g ? 'on' : ''}`}><input type="radio" name="goal" checked={w.goal === g} onChange={() => setGoal(g)} />{GOAL_LABEL[g]}</label>)}
        </div>
      </div>
      <div className="stack"><span className="muted small">함께 챙길 것</span>
        <div className="muscles" role="group" aria-label="함께 챙길 것">
          {GOALS.filter((g) => g !== w.goal).map((g) => (
            <label key={g} className={`pill ${w.also.includes(g) ? 'on' : ''}`}>
              <input type="checkbox" checked={w.also.includes(g)} onChange={() => patch({ also: w.also.includes(g) ? w.also.filter((x) => x !== g) : [...w.also, g] })} />{GOAL_LABEL[g]}
            </label>
          ))}
        </div>
      </div>
      <div className="row">운동 {pick('운동 일수', 'workDays', upTo(LIMITS.workDays))}일 + 휴식 {pick('휴식 일수', 'restDays', upTo(LIMITS.restDays))}일 ×
        {pick('되풀이', 'repeat', upTo(LIMITS.repeat).filter((n) => n * w.workDays <= MAX_DAYS))}번</div>
      <div className="row">한 번에 {pick('한 번에 운동하는 시간(분)', 'minutes', MINUTES)}분
        {w.repeat > 1 && <label className="field small"><input type="checkbox" checked={w.alternate} onChange={(e) => patch({ alternate: e.target.checked })} />고중량/저중량 번갈아</label>}
      </div>
      <label className="stack">피할 운동·불편한 부위<input value={w.avoid} maxLength={MAX_NOTE} placeholder="예: 허리가 불편해 데드리프트는 빼고" onChange={(e) => patch({ avoid: e.target.value })} /></label>
      <label className="stack">더 바라는 점<input value={w.more} maxLength={MAX_NOTE} placeholder="예: 어깨를 더 하고 싶어요" onChange={(e) => patch({ more: e.target.value })} /></label>
      {w.avoid.trim() && <p className="muted small">통증이 있으면 전문가와 상담하세요.</p>}
      {p.error && <p className="error" role="alert">{p.error}</p>}
      <div className="row"><button className="primary" onClick={p.onAsk}>추천받기</button><button className="chip" onClick={p.onClose}>닫기</button></div>
      <p className="muted small">고른 조건과 적은 글, 운동 이름과 부위, 최근 부위별 세트 수를 내 서버의 AI로 보내요. 무게와 메모는 보내지 않아요.</p>
    </fieldset>
  );
}
