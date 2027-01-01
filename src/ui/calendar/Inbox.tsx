import { useEffect, useMemo, useState } from 'react';
import { metconTitle, type InboxItem } from '../../ai/inbox';
import { live, repo } from '../../data/repo';
import { dayTitle } from '../../lib/date';
import type { Exercise, ISODate } from '../../types';
import { alreadyIn, guessRoutine, itemsOf, matchName, mergeLog, misfit, sameName, toSets } from '../../workout/receive';
import { routineTitle } from '../../workout/routineTitle';
import { clock, SESSION_LABEL } from '../../workout/sessions';
import { activeRoutines, computeStatus } from '../../workout/status';
import { describe } from '../entry/SpeechAdd';
import { ExercisePicker } from '../exercise/ExercisePicker';
import { useInbox } from './useInbox';

/** Claude가 보낸 기록을 확인하고 일지에 넣는다 */
export function Inbox({ today, onBusy }: { today: ISODate; /** 펼쳐서 고치는 중인지 */ onBusy?(busy: boolean): void }) {
  const { items, finish } = useInbox();
  const [open, setOpen] = useState(false);
  const busy = open && items.length > 0;
  useEffect(() => { onBusy?.(busy); return () => onBusy?.(false); }, [busy, onBusy]);
  if (!items.length) return null;
  return (
    <div className="inbox">
      <button className="banner" aria-expanded={open} onClick={() => setOpen(!open)}>받은 기록 {items.length}건 · {open ? '접기' : '확인하기'}</button>
      {open && items.map((i) => <Received key={i.id} item={i} today={today} onDone={() => finish(i.id)} />)}
    </div>
  );
}

function Received({ item, today, onDone }: { item: InboxItem; today: ISODate; onDone(): void }) {
  const exercises = live.exercises(); const routines = live.routines({ includeDeleted: true }); const entries = live.entries(); const settings = live.settings(); const aliases = live.aliases();
  const [date, setDate] = useState(item.log.date);
  const [chosen, setChosen] = useState<Record<number, Exercise>>({});
  const [routine, setRoutine] = useState<string | null | undefined>(undefined);
  const [swap, setSwap] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const log = useMemo(() => ({ ...item.log, date }), [item.log, date]);
  const rows = useMemo(() => itemsOf(log), [log]);

  const found = useMemo(
    () => (exercises && entries && aliases ? rows.map((x) => matchName(x.name, exercises, entries, aliases, date)) : null),
    [exercises, entries, aliases, rows, date],
  );
  const status = useMemo(
    () => (routines && entries && settings && exercises && date ? computeStatus(routines, entries, date, settings, new Map(exercises.map((e) => [e.id, e]))) : null),
    [routines, entries, settings, exercises, date],
  );
  if (!found || !routines || !entries || (date && !status)) return null;

  const picks = found.map((f, i) => chosen[i] ?? f.exercise);
  const ready = picks.every((e) => e !== undefined) && date !== '' && date <= today;
  const entry = entries.find((e) => e.date === date);
  const workouts = activeRoutines(routines).filter((r) => r.kind === 'workout');
  // 이미 운동을 적은 날은 그날 루틴을 그대로 둔다. 보관했거나 지운 루틴이어도 마찬가지다
  const logged = entry && (entry.exercises.length > 0 || !!entry.sessions?.length) && routines.find((r) => r.id === entry.routineId)?.kind !== 'rest' ? entry : undefined;
  const past = logged && routines.find((r) => r.id === logged.routineId && !workouts.includes(r));
  const routineId = routine !== undefined ? routine : logged ? logged.routineId : guessRoutine(routines, picks.filter((e) => e !== undefined), status?.nextRoutineId ?? null);
  const twice = alreadyIn(entry, log, picks);

  const pick = (i: number, ex: Exercise) => { setChosen({ ...chosen, [i]: ex }); setSwap(null); };
  const register = async () => {
    setBusy(true); setError('');
    try {
      const names = Object.fromEntries(Object.entries(chosen).map(([i, ex]) => [rows[Number(i)].name, ex.id] as const)
        .filter(([name]) => !sameName(name, exercises ?? [])));
      await repo.receive(item.id, date, (base, prefilled) => mergeLog(base, log, picks as Exercise[], {
        routineId, isDeload: base?.exercises.length ? base.isDeload : status!.deload.active, prefilled,
      }), names);
      onDone();
    } catch { setError('저장하지 못했어요. 다시 눌러 주세요.'); setBusy(false); }
  };
  const remove = async () => {
    if (!confirm('이 기록을 등록하지 않고 지울까요?')) return;
    try { await repo.receive(item.id); onDone(); } catch { setError('지우지 못했어요. 다시 눌러 주세요.'); }
  };

  return (
    <div className="panel" role="group" aria-label={`받은 기록 ${item.log.date}`}>
      <strong>{date ? dayTitle(date) : '날짜를 골라 주세요'}</strong>
      <label className="setting"><span>날짜</span><input type="date" aria-label="날짜" value={date} max={today} onChange={(e) => { setDate(e.target.value); setRoutine(undefined); }} /></label>
      <label className="setting"><span>루틴</span>
        <select aria-label="루틴" value={routineId ?? ''} onChange={(e) => setRoutine(e.target.value || null)}>
          <option value="">루틴 없음</option>
          {(past ? [...workouts, past] : workouts).map((r) => <option key={r.id} value={r.id}>{routineTitle(r)}</option>)}
        </select></label>
      <ul className="item-list">
        {rows.map((x, i) => {
          const ex = picks[i]; const sets = ex && toSets(ex, x);
          const m = x.metcon === undefined ? undefined : log.metcons![x.metcon];
          const bare = x.sets.every((s) => !s.reps && !s.weight_kg && !s.duration_sec && !s.distance_km);
          return (
            <li key={i} className="row">
              {m && rows[i - 1]?.metcon !== x.metcon && <div className="item-fields small"><strong>{['메트콘', [metconTitle(m), m.rounds ? `${m.rounds}라운드${m.extra_reps ? ` +${m.extra_reps}회` : ''}` : '라운드 수 모름', m.time_sec && (!m.type || m.type === 'for_time') ? clock(m.time_sec) : ''].filter(Boolean).join(' · ')].join(' ')}</strong></div>}
              <span className="item-name">{ex?.name ?? x.name}{x.section !== 'general' && !m && <span className="muted small"> {SESSION_LABEL[x.section]}</span>}</span>
              {ex && <button className="chip" aria-label={`${ex.name} 바꾸기`} aria-expanded={swap === i} onClick={() => setSwap(swap === i ? null : i)}>바꾸기</button>}
              <div className="item-fields small">
                {x.text && <div>{x.text}</div>}
                {ex && !(x.text && bare) && <div>{describe(ex, sets!, m?.rounds)}{ex.type === 'cardio' && sets!.length > 1 ? ` 외 ${sets!.length - 1}세트` : ''}</div>}
                {ex && !chosen[i] && !found[i].sure && <div className="warn-text">“{x.name}”(으)로 왔어요. 맞는 운동인지 확인해 주세요</div>}
                {ex && misfit(ex, x) && <div className="warn-text">이 운동에 적을 칸이 없는 값이 있어 메모에 적어 둘게요: {misfit(ex, x)}</div>}
                {!ex && <div className="warn-text">일지에 없는 이름이에요. 운동을 고르거나 새로 만들어 주세요</div>}
                {(!ex || swap === i) && <ExercisePicker initial={ex ? '' : x.name} onPick={(e) => pick(i, e)} />}
              </div>
            </li>
          );
        })}
      </ul>
      {log.memo && <p className="small">메모: {log.memo}</p>}
      {twice.length > 0 ? <p className="small warn-text">그날 일지에 이미 같은 세트가 있어요: {twice.join(', ')}</p>
        : entry && entry.exercises.length > 0 && <p className="muted small">그날 일지가 있어 뒤에 더해요.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row">
        <button className="primary" disabled={busy || !ready} onClick={() => void register()}>등록</button>
        <button className="chip" disabled={busy} onClick={() => void remove()}>지우기</button>
      </div>
    </div>
  );
}
