import { useEffect, useMemo, useState } from 'react';
import { live } from '../../data/repo';
import { DEFAULT_RANGE, repo } from '../../data/repo';
import { parseNum } from '../../lib/number';
import type { Entry, EntryExercise, Exercise, ISODate, Session, WorkoutSet } from '../../types';
import { measureOf, unitLabel } from '../../workout/measure';
import { buildQuickSets, isValidSetCount, lastWorking, quickDefaults, type QuickValues } from '../../workout/quickAdd';
import { fixNames, type NameFix } from '../../workout/hearing';
import { MAX_NAMES } from '../../ai/listen';
import { canRecord } from '../../platform/recorder';
import { applyReps, follows, toRounds } from '../../workout/sessions';
import { boxOf, findExercises, isSpeech, nameKey, type SpeechPlan } from '../../workout/speech';
import { ExercisePicker } from '../exercise/ExercisePicker';
import { AiSpeech } from './AiSpeech';
import { SpeechAdd } from './SpeechAdd';
import { SpeechResult } from './SpeechResult';
import { VoiceButton } from './VoiceButton';
import { fmtNum, summarizeSets } from './format';

type Field = 'weightKg' | 'count' | 'setCount' | 'durationMin' | 'distanceKm';
const toText = (v: number | undefined) => (v === undefined ? '' : fmtNum(v));

/** 운동 이름(자동완성) + 무게 + 횟수(또는 초) + 세트 수를 한 줄로 추가. 이름과 숫자를 함께 적으면(말하면) 알아들은 내용을 확인받아 추가 */
export function QuickAdd(p: {
  date: ISODate; entries: Entry[]; exercises: Map<string, Exercise>;
  /** 이 칸이 있는 세션. 라운드 세션이면 세트 수 대신 라운드 수를 쓴다 */
  session: Session;
  onAdd(ex: Exercise, sets: WorkoutSet[]): void;
  /** 오늘 일지. 말한 운동이 이미 있는지 본다 */
  sessions: Session[]; blocks: EntryExercise[];
  /** 기록하고 되돌릴 때 쓸 번호를 돌려준다 */
  onSpeech(plan: SpeechPlan, append: ReadonlySet<string>): number;
  routineId: string | null;
  /** 직접 고치거나 말로 기록한 운동 */
  touched(): ReadonlySet<string>;
  undoId: number | null;
  onUndo(): void;
  /** 운동을 골라 놓거나 말해 놓고 아직 추가하지 않은 상태인지 */
  onPendingChange?(pending: boolean): void;
}) {
  const [picked, setPicked] = useState<Exercise | null>(null);
  // 단위를 바꾸면 live 목록이 갱신되므로 최신 운동 정보를 쓴다
  const ex = picked ? (p.exercises.get(picked.id) ?? picked) : null;
  const measure = measureOf(ex ?? undefined);
  const target = useMemo(() => ({ session: p.session }), [p.session]);
  const rounds = p.session.mode === 'rounds' ? p.session.rounds : undefined;
  // 공통 횟수(21-15-9)를 따르면 횟수를 묻지 않는다
  const reps = ex && follows(ex, {}, p.session) ? p.session.reps : undefined;
  const defaults = useMemo(() => (ex ? quickDefaults(ex, p.entries, p.date, target) : null), [ex, p.entries, p.date, target]);
  const [text, setText] = useState<Record<Field, string>>({ weightKg: '', count: '', setCount: '', durationMin: '', distanceKm: '' });
  const [notice, setNotice] = useState<{ tone: 'error' | 'info'; text: string } | null>(null);

  const [said, setSaid] = useState('');
  const speech = useMemo(() => isSpeech(said, [...p.exercises.values()]), [said, p.exercises]);

  const heard = live.heard();
  /** 바로잡은 것 중 아니라고 한 말. 글을 고치면 새로 본다 */
  const [refused, setRefused] = useState<{ text: string; words: string[] }>({ text: '', words: [] });
  const no = refused.text === said ? refused.words : [];
  const fixed = useMemo(
    () => (speech ? fixNames(said, [...p.exercises.values()], heard ?? {}, refused.text === said ? refused.words : []) : { text: said, fixes: [] }),
    [speech, said, p.exercises, heard, refused],
  );

  /** AI가 받아 적은 글. 고치지 않았으면 이어서 해석한다 */
  const [heardText, setHeardText] = useState<{ text: string; sure: boolean } | null>(null);
  const voice = heardText && heardText.text === said ? heardText : null;
  /** 받아 적을 때 알려 줄 이름: 오늘 하는 운동, 최근에 한 운동 순 */
  const names = useMemo(() => {
    const recent = [...p.entries].filter((e) => !e.deletedAt).sort((a, b) => b.date.localeCompare(a.date)).flatMap((e) => e.exercises.map((x) => x.exerciseId));
    const ids = new Set([...p.blocks.map((b) => b.exerciseId), ...recent, ...p.exercises.keys()]);
    return [...ids].flatMap((id) => { const e = p.exercises.get(id); return e && !e.deletedAt ? [e.name] : []; }).slice(0, MAX_NAMES);
  }, [p.entries, p.blocks, p.exercises]);

  const link = live.aiLink();
  const saved = live.aliases();
  /** 전에 고른 이름. 등록된 이름과 똑같은 말은 늘 그 운동이고, 지운 운동은 다시 고르게 한다 */
  const aliases = useMemo(() => {
    const alive = [...p.exercises.values()].filter((e) => !e.deletedAt);
    return Object.fromEntries(Object.entries(saved ?? {}).filter(([name, id]) => alive.some((e) => e.id === id) && !alive.some((e) => nameKey(e.name) === nameKey(name))));
  }, [saved, p.exercises]);
  /** 마지막으로 말해서 기록한 것. 그 뒤에 일지를 고치면 되돌릴 수 없어 숨긴다 */
  const [spoken, setSpoken] = useState<{ id: number; text: string; plan: SpeechPlan; append: ReadonlySet<string>; sessions: Session[]; names: string[]; fixes: NameFix[] } | null>(null);
  const apply = (plan: SpeechPlan, append: ReadonlySet<string>) => {
    const id = p.onSpeech(plan, append);
    // 바로잡은 이름 그대로 기록한 것만 기억한다
    const right = fixed.fixes.filter((f) => plan.groups.some((g) => g.items.some((i) => i.exercise && nameKey(i.exercise.name).includes(nameKey(f.name)))));
    if (right.length) void repo.saveHeard(Object.fromEntries(right.map((f) => [f.heard, f.name])));
    if (link) {
      // 등록된 이름과 다르게 부르는 말은 기억해 두고 다시 묻지 않는다
      const ctx = { exercises: [...p.exercises.values()], entries: p.entries, date: p.date, sessions: p.sessions, blocks: p.blocks, sessionId: p.session.id };
      const items = plan.groups.flatMap((g) => g.items);
      const exact = (name: string) => ctx.exercises.some((e) => !e.deletedAt && nameKey(e.name) === nameKey(name));
      const more = Object.fromEntries(items.filter((i) => i.exercise && !exact(i.said) && !findExercises(i.said, ctx, boxOf(ctx)).some((e) => e.id === i.exercise!.id)).map((i) => [i.said, i.exercise!.id]));
      // 전에 기억한 것과 다르게 골랐으면 옛것은 버린다
      const stale = items.filter((i) => saved?.[i.said] && saved[i.said] !== i.exercise?.id && !more[i.said]).map((i) => i.said);
      if (stale.length) void repo.forgetAliases(stale);
      if (Object.keys(more).length) void repo.saveAliases(more);
      setSpoken({ id, text: said, plan, append, sessions: p.sessions, names: items.map((i) => i.said), fixes: fixed.fixes });
    }
    setSaid('');
  };
  const undo = () => {
    if (!spoken) return;
    p.onUndo();
    // 이름을 잘못 기억해서 되돌렸을 수 있으니 이번에 쓴 이름은 다음에 다시 확인한다
    void repo.forgetAliases(spoken.names);
    if (spoken.fixes.length) void repo.forgetHeard(spoken.fixes.map((f) => f.heard));
    // 고쳐서 다시 말할 수 있게 글을 돌려준다. 그 사이 새로 적은 글은 지우지 않는다
    setSaid((t) => t || spoken.text);
    setSpoken(null);
  };

  const { onPendingChange } = p;
  const pending = picked !== null || speech;
  useEffect(() => {
    if (!pending) return;
    onPendingChange?.(true);
    return () => onPendingChange?.(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending]);

  // 운동을 고르면 기본값으로 채운다
  useEffect(() => {
    if (!defaults) return;
    setNotice(null);
    setText({
      weightKg: toText(defaults.weightKg), count: toText(defaults.count), setCount: String(defaults.setCount),
      durationMin: toText(defaults.durationMin), distanceKm: toText(defaults.distanceKm),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ex?.id]);

  const last = useMemo(() => {
    if (!ex) return null;
    const found = lastWorking(ex, p.entries, p.date, target);
    return found ? { date: found.date, after: found.after, text: summarizeSets(ex, found.sets) } : null;
  }, [ex, p.entries, p.date, target]);

  if (!ex) {
    const common = {
      text: fixed.text, raw: said, fixes: fixed.fixes, onRefuse: (word: string) => setRefused({ text: said, words: [...no, word] }),
      date: p.date, entries: p.entries, exercises: p.exercises, sessions: p.sessions, blocks: p.blocks, session: p.session, onApply: apply, onCancel: () => setSaid('') };
    return (<>
      <ExercisePicker onPick={setPicked} text={said} onText={setSaid} sentence={speech && link !== undefined && heard !== undefined && (link
        // 글을 고치면 새로 시작한다. 해석 중이던 답은 버린다
        ? <AiSpeech key={[said, ...no].join('\n')} {...common} start={no.length > 0 || !!voice} unsure={voice?.sure === false} link={link} aliases={aliases} routineId={p.routineId ?? undefined} touched={p.touched} />
        : <SpeechAdd {...common} />
      )} />
      {link && !said && canRecord() && <VoiceButton link={link} names={names} onHeard={(r) => { setHeardText(r); setSaid(r.text); }} />}
      {spoken && spoken.id === p.undoId && <SpeechResult plan={spoken.plan} append={spoken.append} sessions={spoken.sessions} fixes={spoken.fixes} onUndo={undo} />}
    </>);
  }

  const values: QuickValues = {
    weightKg: parseNum(text.weightKg), count: parseNum(text.count), setCount: ex.type === 'cardio' || rounds ? 1 : (parseNum(text.setCount) ?? 0),
    durationMin: parseNum(text.durationMin), distanceKm: parseNum(text.distanceKm),
  };
  // 비어 있지 않은 칸이 숫자가 아니거나, 횟수·초가 정수가 아니면 추가할 수 없다
  const fields: Field[] = ex.type === 'cardio' ? ['durationMin', 'distanceKm'] : ['weightKg', 'count'];
  const parsable = fields.every((f) => text[f].trim() === '' || parseNum(text[f]) !== undefined);
  const wholeCount = !!reps || values.count === undefined || Number.isInteger(values.count);
  const valid = parsable && wholeCount && (ex.type === 'cardio' || !!rounds || isValidSetCount(parseNum(text.setCount)));
  const input = (f: Field, label: string, unit: string, width = '3.6em') => (
    <label className="field">
      <input aria-label={label} placeholder={label.replace(/\(.*\)/, '')} inputMode="decimal" value={text[f]} style={{ width }}
        onChange={(e) => setText((t) => ({ ...t, [f]: e.target.value }))} />
      <span className="unit">{unit}</span>
    </label>
  );
  const toggleMeasure = async () => {
    const next = measure === 'seconds' ? 'reps' : 'seconds';
    try {
      const changed = await repo.changeMeasure(ex.id, next);
      // 횟수/시간 칸만 새 단위의 지난 값으로 다시 채운다 (입력한 무게·세트 수는 유지)
      const count = quickDefaults({ ...ex, measure: next }, p.entries, p.date, target).count;
      setText((t) => ({ ...t, count: toText(count) }));
      const r = DEFAULT_RANGE[next];
      setNotice(changed > 0
        ? { tone: 'info', text: `루틴 ${changed}개의 목표 범위를 ${r.min}~${r.max}${unitLabel(next)}로 바꿨어요. 루틴 화면에서 고칠 수 있어요.` }
        : null);
    } catch {
      setNotice({ tone: 'error', text: '단위를 바꾸지 못했어요. 다시 눌러 주세요.' });
    }
  };

  return (
    <fieldset className="panel quick-add" role="group" aria-label={`${ex.name} 추가`}>
      <div className="row">
        <strong>{ex.name}</strong>
        <button className="icon" aria-label="다른 운동 고르기" onClick={() => setPicked(null)}>✕</button>
      </div>
      <div className="row">
        {ex.type === 'cardio' ? (<>
          {input('durationMin', '시간(분)', '분')}
          {input('distanceKm', '거리(km)', 'km')}
        </>) : (<>
          {input('weightKg', ex.type === 'weight' ? '무게' : '추가 무게', ex.type === 'weight' ? 'kg' : '+kg')}
          {reps ? <span className="unit">{reps.map((r) => r ?? '·').join('-')}회</span> : (<>
          {input('count', measure === 'seconds' ? '시간(초)' : '횟수', '', '3.2em')}
          <button className="chip unit-toggle" aria-label="단위 바꾸기" title="횟수 ↔ 시간(초)" onClick={() => void toggleMeasure()}>{unitLabel(measure)}</button>
          </>)}
          {rounds ? <span className="unit">× {rounds}라운드</span> : input('setCount', '세트 수', '세트', '2.6em')}
        </>)}
        <button className="primary small-btn" disabled={!valid} onClick={() => { const sets = buildQuickSets(ex, values); const fit = rounds ? toRounds(sets, rounds, ex.type === 'cardio') : sets; p.onAdd(ex, reps ? applyReps(fit, reps) : fit); setPicked(null); }}>추가</button>
      </div>
      {notice && <p className={notice.tone === 'error' ? 'error' : 'hint'} role={notice.tone === 'error' ? 'alert' : 'status'}>{notice.text}</p>}
      {last && <p className="hint">{last.after ? '이후 기록' : '지난번'}: {last.text} ({last.date.slice(5).replace('-', '/')})</p>}
    </fieldset>
  );
}
