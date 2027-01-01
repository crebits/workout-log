import { useMemo, useState } from 'react';
import { cycleLength, isRounds, type Wish } from '../../ai/suggest';
import type { Entry, Exercise, ISODate } from '../../types';
import { measureOf } from '../../workout/measure';
import { musclesOf } from '../../workout/muscles';
import { measurePlan, rangeFor, weightOf, type PlanDay, type PlanItem, type PlanSession } from '../../workout/plan';
import { routineTitle } from '../../workout/routineTitle';
import { SESSION_LABEL } from '../../workout/sessions';
import { ExercisePicker } from '../exercise/ExercisePicker';

const TYPE = { weight: '무게', bodyweight: '맨몸', cardio: '유산소' } as const;

/** 추천안을 보고 고쳐서 등록한다 */
export function SuggestPlan(p: {
  plan: PlanDay[]; wish: Wish; reason: string; entries: Entry[]; today: ISODate; current: number; error: string; busy: boolean;
  onChange(plan: PlanDay[]): void; onAgain(): void; onEdit(): void; onRegister(mode: 'replace' | 'append'): void;
}) {
  const [swap, setSwap] = useState('');
  const [asking, setAsking] = useState(false);
  const m = useMemo(() => measurePlan(p.plan, p.wish), [p.plan, p.wish]);
  const fresh = [...new Map(p.plan.flatMap((d) => d.sessions.flatMap((s) => s.items)).filter((i) => i.isNew).map((i) => [i.ex.id, i.ex])).values()];
  const length = cycleLength(p.wish);
  const wants = [p.wish.goal, ...p.wish.also];

  const session = (k: number, j: number, f: (s: PlanSession) => PlanSession) =>
    p.onChange(p.plan.map((d, a) => (a !== k ? d : { ...d, sessions: d.sessions.map((s, b) => (b === j ? f(s) : s)).filter((s) => s.items.length > 0) })));
  const item = (k: number, j: number, n: number, patch: Partial<PlanItem>) => session(k, j, (s) => ({ ...s, items: s.items.map((i, c) => (c === n ? { ...i, ...patch } : i)) }));
  const replace = (k: number, j: number, n: number, old: PlanItem, ex: Exercise) => {
    setSwap('');
    if (p.plan[k].sessions[j].items.some((i, c) => c !== n && i.ex.id === ex.id)) return;
    const same = (old.ex.type === 'cardio') === (ex.type === 'cardio') && measureOf(old.ex) === measureOf(ex);
    item(k, j, n, { ex, isNew: false, kg: undefined, ...(same ? {} : rangeFor(ex)) });
  };
  const num = (label: string, value: string, set: (v: string) => void, width = '3em', mode: 'numeric' | 'decimal' = 'numeric') =>
    <input aria-label={label} inputMode={mode} value={value} style={{ width }} onChange={(e) => set(e.target.value)} />;

  return (
    <div className="suggest-plan" role="group" aria-label="추천안">
      <h3>추천안</h3>
      {p.reason && <p className="small">{p.reason}</p>}
      <p className="small"><strong>부위별 주간 세트</strong> {m.sets.map(([k, n]) => `${k} ${n}`).join(' · ') || '없음'} <span className="muted">(서킷·메트콘 제외)</span></p>
      {m.problems.length > 0 && <div className="panel" role="note" aria-label="조건과 다른 점"><strong className="small">조건과 다른 점이 있어요. 고치거나 다시 추천받으세요.</strong>
        <ul className="small">{m.problems.map((x) => <li key={x}>{x}</li>)}</ul></div>}
      {p.plan.map((d, k) => (
        <section key={k} className="panel" aria-label={`${k + 1}. ${routineTitle(d)}`}>
          <div className="row"><strong>{k + 1}. {routineTitle(d)}</strong><span className="spacer" /><span className="muted small">약 {m.minutes[k]}분</span></div>
          {d.sessions.map((s, j) => (
            <div key={j} className="plan-session">
              <div className="row small"><span className="muted">{SESSION_LABEL[s.kind]}</span>
                {isRounds(s.kind) && s.kind !== 'cardio' && <>{num(`${k + 1}일째 ${SESSION_LABEL[s.kind]} 라운드`, s.rounds, (v) => session(k, j, (x) => ({ ...x, rounds: v })))}<span className="muted">라운드</span></>}
              </div>
              <ul className="item-list">
                {s.items.map((i, n) => {
                  const at = `${k}/${j}/${n}`; const name = `${k + 1}일째 ${i.ex.name}`; const auto = i.kg === undefined;
                  const kg = weightOf(i, p.entries, p.today);
                  return (
                    <li key={i.ex.id} className="row">
                      <span className="item-name">{i.ex.name}{i.isNew && <span className="muted small"> 새 운동</span>}</span>
                      <button className="chip" aria-label={`${name} 바꾸기`} aria-expanded={swap === at} onClick={() => setSwap(swap === at ? '' : at)}>바꾸기</button>
                      <button className="icon" aria-label={`${name} 빼기`} onClick={() => { setSwap(''); session(k, j, (x) => ({ ...x, items: x.items.filter((_, c) => c !== n) })); }}>×</button>
                      <div className="row item-fields">
                        {i.ex.type === 'cardio' ? <>{num(`${name} 시간(분)`, i.min, (v) => item(k, j, n, { min: v, max: v }))}<span className="muted">분</span></> : <>
                          {!isRounds(s.kind) && <>{num(`${name} 세트 수`, i.sets, (v) => item(k, j, n, { sets: v }))}<span className="muted">세트</span></>}
                          {num(`${name} 목표 최소`, i.min, (v) => item(k, j, n, { min: v }))}~{num(`${name} 목표 최대`, i.max, (v) => item(k, j, n, { max: v }))}
                          <span className="muted">{measureOf(i.ex) === 'seconds' ? 's' : '회'}</span>
                          {i.ex.type === 'weight' && <>{num(`${name} 시작 무게`, kg, (v) => item(k, j, n, { kg: v }), '4em', 'decimal')}<span className="muted">kg{auto && kg ? '(어림)' : ''}</span></>}
                        </>}
                      </div>
                      {swap === at && <div className="item-fields"><ExercisePicker onPick={(ex) => replace(k, j, n, i, ex)} /></div>}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
          {(k + 1) % p.wish.workDays === 0 && p.wish.restDays > 0 && <p className="muted small">다음은 휴식 {p.wish.restDays}일</p>}
        </section>
      ))}
      <ul className="muted small">
        {p.wish.avoid.trim() && <li>피할 운동이 빠졌는지 확인해 주세요. 통증이 있으면 전문가와 상담하세요.</li>}
        {wants.includes('athletic') && <li>폭발적인 운동과 한 다리 운동이 들었는지는 앱이 알지 못해요. 직접 확인해 주세요.</li>}
        {wants.includes('fat') && <li>몸무게는 식사의 영향이 커요. 식사도 함께 챙겨 주세요.</li>}
        <li>일반적인 훈련 원칙으로 만든 안이에요. 시작 무게는 첫날 몸 상태에 맞춰 고치세요.</li>
      </ul>
      {fresh.length > 0 && <p className="small"><strong>새로 만들 운동</strong> {fresh.map((e) => `${e.name}(${[TYPE[e.type], ...musclesOf(e)].join(' · ')})`).join(', ')}</p>}
      {p.error && <p className="error" role="alert">{p.error}</p>}
      {asking ? (
        <div className="panel" role="group" aria-label="등록 방법">
          {p.current > 0 && <button className="primary" disabled={p.busy} onClick={() => p.onRegister('replace')}>지금 루틴 대신 쓰기</button>}
          {p.current > 0 && <p className="muted small">지금 루틴 {p.current}칸은 보관해요. 나중에 한 번에 되돌릴 수 있어요.</p>}
          <button className={p.current > 0 ? 'chip' : 'primary'} disabled={p.busy} onClick={() => p.onRegister('append')}>{p.current > 0 ? '뒤에 덧붙이기' : `루틴 ${length}칸 등록`}</button>
          {p.current > 0 && <p className="muted small">순환이 {p.current}칸에서 {p.current + length}칸으로 길어져요.</p>}
          <button className="chip" onClick={() => setAsking(false)}>취소</button>
        </div>
      ) : (
        <div className="row">
          <button className="primary" onClick={() => setAsking(true)}>등록하기</button>
          <button className="chip" onClick={p.onAgain}>다시 추천</button>
          <button className="chip" onClick={p.onEdit}>조건 바꾸기</button>
        </div>
      )}
    </div>
  );
}
