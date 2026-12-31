import { useEffect, useRef, useState } from 'react';
import { AiFail, askListen, type AiLink } from '../../ai/client';
import { MAX_SECONDS, type ListenResponse } from '../../ai/listen';
import { record, toBase64, type Recording } from '../../platform/recorder';

const WHY: Record<'key' | 'limit' | 'offline', string> = {
  key: '접속 키가 맞지 않아요. 설정에서 접속 키를 확인해 주세요.',
  limit: '오늘 AI 사용량을 다 썼어요(오전 9시에 다시 가능). 키보드의 마이크로 말해 주세요.',
  offline: 'AI에 연결하지 못했어요. 다시 누르거나 키보드의 마이크로 말해 주세요.',
};

/** 말을 녹음해 AI가 받아 적게 한다 */
export function VoiceButton({ link, names, onHeard }: { link: AiLink; /** 자주 쓰는 순서 */ names: string[]; onHeard(r: ListenResponse): void }) {
  const [step, setStep] = useState<'idle' | 'opening' | 'recording' | 'busy'>('idle');
  const [problem, setProblem] = useState('');
  const mic = useRef<Recording | null>(null);
  const stop = useRef<AbortController | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** 취소하거나 화면을 떠나면 바뀐다. 늦게 온 것을 버린다 */
  const turn = useRef(0);

  const reset = () => {
    turn.current++;
    clearTimeout(timer.current);
    mic.current?.cancel(); mic.current = null;
    stop.current?.abort();
  };
  useEffect(() => {
    // 화면을 벗어나면 iOS가 마이크를 끊는다
    const hide = () => { if (document.hidden && mic.current) { reset(); setStep('idle'); } };
    document.addEventListener('visibilitychange', hide);
    return () => { document.removeEventListener('visibilitychange', hide); reset(); };
  }, []);

  const finish = async () => {
    const rec = mic.current;
    if (!rec) return;
    const mine = turn.current;
    clearTimeout(timer.current);
    mic.current = null;
    setStep('busy');
    const cancel = new AbortController(); stop.current = cancel;
    let why = '';
    try {
      const heard = await askListen(link, { v: 1, audio: await toBase64(await rec.stop()), names }, cancel.signal);
      if (mine !== turn.current) return;
      if (heard.text.trim()) onHeard(heard); else why = '말소리를 듣지 못했어요. 다시 말해 주세요.';
    } catch (e) {
      why = WHY[e instanceof AiFail && e.kind !== 'cancelled' ? e.kind : 'offline'];
    }
    if (mine !== turn.current) return;
    setProblem(why); setStep('idle');
  };
  const start = async () => {
    const mine = ++turn.current;
    setProblem(''); setStep('opening');
    try {
      const rec = await record();
      if (mine !== turn.current) { rec.cancel(); return; }
      mic.current = rec;
      timer.current = setTimeout(() => void finish(), MAX_SECONDS * 1000);
      setStep('recording');
    } catch {
      if (mine !== turn.current) return;
      setProblem('마이크를 쓸 수 없어요. 마이크를 허용하거나 키보드의 마이크로 말해 주세요.'); setStep('idle');
    }
  };

  return (
    <div className="voice">
      <div className="row">
        {step === 'recording'
          ? <button className="primary small-btn" onClick={() => void finish()}>다 말했어요</button>
          : <button className="chip" disabled={step !== 'idle'} onClick={() => void start()}>🎤 말하기</button>}
        {step === 'recording' && <span role="status" className="hint">듣고 있어요…</span>}
        {step === 'busy' && <span role="status" className="hint">받아 적는 중…</span>}
        {step !== 'idle' && <button className="chip" onClick={() => { reset(); setStep('idle'); }}>취소</button>}
      </div>
      {problem && <p className="hint warn" role="alert">{problem}</p>}
    </div>
  );
}
