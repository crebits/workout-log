import { useEffect, useRef, useState } from 'react';
import { AiFail, askSuggest, type AiLink } from '../../ai/client';
import { suggest, type Wish } from '../../ai/suggest';
import { live, repo } from '../../data/repo';
import { buildSuggest, toPlan, toRoutines, type PlanDay } from '../../workout/plan';
import { useToday } from '../useToday';
import { SuggestForm } from './SuggestForm';
import { SuggestPlan } from './SuggestPlan';

const FAIL: Record<AiFail['kind'], string> = {
  key: '접속 키가 맞지 않아요. 설정에서 AI를 다시 연결해 주세요.',
  limit: '오늘 무료 사용량을 다 썼어요. 내일 오전 9시 이후 다시 해 주세요.',
  offline: '추천을 받지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요.',
  cancelled: '',
};

/** 조건을 고르고 추천받아 등록한다. 등록하기 전까지 추천안은 저장하지 않는다 */
export function Suggest(p: { link: AiLink; onClose(): void }) {
  const today = useToday();
  const entries = live.entries();
  const current = live.routines();
  const [wish, setWish] = useState<Wish | null>(null);
  const [got, setGot] = useState<{ plan: PlanDay[]; reason: string; wish: Wish } | null>(null);
  const [wait, setWait] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const stop = useRef<AbortController>(undefined);
  useEffect(() => { void repo.getWish().then(setWish); return () => stop.current?.abort(); }, []);
  if (!wish || !entries || !current) return null;

  const ask = async () => {
    const abort = new AbortController();
    stop.current = abort;
    setError(''); setWait('루틴을 짜고 있어요. 보통 10~20초 걸려요.');
    try {
      await repo.saveWish(wish);
      const { request, sent } = buildSuggest(wish, await repo.listExercises(), await repo.listEntries(), today);
      const { res } = await suggest(request, (r) => askSuggest(p.link, r, abort.signal), () => setWait('조건과 다른 점이 있어 한 번 더 다듬고 있어요.'));
      const plan = toPlan(res, wish, sent, await repo.listExercises());
      if (!abort.signal.aborted) setGot({ plan, reason: res.reason, wish });
    } catch (e) {
      if (!abort.signal.aborted) setError(FAIL[e instanceof AiFail ? e.kind : 'offline']);
    } finally { if (stop.current === abort) setWait(''); }
  };
  const cancel = () => { stop.current?.abort(); setWait(''); };
  const register = async (mode: 'replace' | 'append') => {
    const routines = toRoutines(got!.plan, got!.wish, entries, today);
    if (typeof routines === 'string') { setError(routines); return; }
    setBusy(true); setError('');
    try { await repo.registerPlan(routines, mode); p.onClose(); } catch { setError('등록하지 못했어요. 지운 운동이 있으면 바꾸고 다시 눌러 주세요. 루틴은 그대로예요.'); setBusy(false); }
  };

  if (wait) return <div className="panel" role="status"><p>{wait}</p><div className="row"><button className="chip" onClick={cancel}>취소</button></div></div>;
  if (got) {
    return <SuggestPlan plan={got.plan} wish={got.wish} reason={got.reason} entries={entries} today={today} current={current.length} error={error} busy={busy}
      onChange={(plan) => { setError(''); setGot({ ...got, plan }); }} onAgain={() => void ask()} onEdit={() => { setError(''); setGot(null); }} onRegister={(mode) => void register(mode)} />;
  }
  return <SuggestForm wish={wish} onChange={setWish} onAsk={() => void ask()} onClose={p.onClose} error={error} />;
}
