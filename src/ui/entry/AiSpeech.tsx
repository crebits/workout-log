import { useEffect, useRef, useState } from 'react';
import { AiFail, askParse, type AiLink } from '../../ai/client';
import { confirmReasons } from '../../ai/confirm';
import { MAX_TEXT, type ParseResponse } from '../../ai/contract';
import { buildRequest, currentRefs, type Refs } from '../../ai/request';
import { toPlan, type AiContext } from '../../ai/toPlan';
import type { Entry, EntryExercise, Exercise, ISODate, Session } from '../../types';
import type { NameFix } from '../../workout/hearing';
import type { SpeechPlan } from '../../workout/speech';
import { SpeechAdd } from './SpeechAdd';

const WHY: Record<'key' | 'limit' | 'offline', string> = {
  key: '접속 키가 맞지 않아 기본 해석을 썼어요. 설정에서 접속 키를 확인해 주세요.',
  limit: '오늘 AI 사용량을 다 썼어요(오전 9시에 다시 가능). 기본 해석을 썼어요.',
  offline: 'AI에 연결하지 못해 기본 해석을 썼어요.',
};

interface Props {
  /** 이름을 바로잡은 글과 원래 글 */
  text: string; raw: string; fixes: NameFix[]; onRefuse(heard: string): void;
  /** AI가 받아 적은 숫자가 확실하지 않아 확인받아야 하는지 */
  unsure: boolean;
  /** AI가 받아 적었거나, 바로잡은 것이 아니라고 해서 다시 해석할 때. 버튼을 또 누르지 않게 한다 */
  start: boolean;
  link: AiLink; date: ISODate; entries: Entry[]; exercises: Map<string, Exercise>;
  sessions: Session[]; blocks: EntryExercise[]; session: Session;
  routineId?: string; touched(): ReadonlySet<string>; aliases: Record<string, string>;
  onApply(plan: SpeechPlan, append: ReadonlySet<string>): void;
  onCancel(): void;
}

/** 말한 글을 누를 때만 AI로 해석한다. 확실하면 바로 기록하고, 아니면 알아들은 내용을 확인받는다 */
export function AiSpeech(p: Props) {
  const [step, setStep] = useState<{ at: 'idle' | 'busy' } | { at: 'confirm'; ai?: { res: ParseResponse; refs: Refs }; notice?: string }>({ at: 'idle' });
  // 답이 온 때의 일지에 적용한다
  const now = useRef(p);
  now.current = p;
  const stop = useRef<AbortController | null>(null);

  const context = (): AiContext => {
    const c = now.current;
    return { exercises: [...c.exercises.values()].filter((e) => !e.deletedAt), entries: c.entries, date: c.date, sessions: c.sessions, blocks: c.blocks, sessionId: c.session.id, choices: c.aliases, routineId: c.routineId, touched: c.touched() };
  };
  const run = async () => {
    if (p.text.length > MAX_TEXT) { setStep({ at: 'confirm', notice: `글이 ${MAX_TEXT}자를 넘어 기본 해석을 썼어요.` }); return; }
    const mine = new AbortController();
    stop.current = mine;
    setStep({ at: 'busy' });
    const { request, refs } = buildRequest(p.text, context());
    let res: ParseResponse;
    try { res = await askParse(p.link, request, mine.signal); } catch (e) {
      const kind = e instanceof AiFail ? e.kind : 'offline';
      if (kind !== 'cancelled' && !mine.signal.aborted) setStep({ at: 'confirm', notice: WHY[kind] });
      return;
    }
    if (mine.signal.aborted) return;
    const ctx = context();
    const fresh = currentRefs(refs, ctx);
    if (!fresh) { setStep({ at: 'confirm', notice: '해석하는 동안 일지가 바뀌어 기본 해석을 썼어요.' }); return; }
    const ai = toPlan(res, fresh, ctx);
    const sure = !p.unsure && p.fixes.every((f) => f.known);
    if (sure && p.link.auto && confirmReasons(p.text, res, ai, ctx).length === 0) now.current.onApply(ai.plan, new Set());
    else setStep({ at: 'confirm', ai: { res, refs: fresh } });
  };

  useEffect(() => {
    if (p.start) void run();
    return () => stop.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (step.at === 'confirm') return <SpeechAdd {...p} touched={p.touched()} ai={step.ai} notice={step.notice} />;
  const busy = step.at === 'busy';
  return (
    <div className="row speech">
      <button className="primary small-btn" disabled={busy} onClick={() => void run()}>기록</button>
      {busy && <span role="status" className="hint">해석 중…</span>}
      <button className="chip" onClick={() => { if (busy) { stop.current?.abort(); setStep({ at: 'idle' }); } else p.onCancel(); }}>취소</button>
    </div>
  );
}
