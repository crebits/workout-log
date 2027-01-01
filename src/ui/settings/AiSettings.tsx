import { useState } from 'react';
import { AiFail, checkLink, cleanUrl } from '../../ai/client';
import { live, repo } from '../../data/repo';

/** 말한 문장을 해석할 내 서버를 연결한다 */
export function AiSettings() {
  const link = live.aiLink();
  const [url, setUrl] = useState('');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (link === undefined) return null;

  const connect = async () => {
    const clean = cleanUrl(url);
    if (!clean) { setError('https로 시작하는 주소를 적어 주세요. 예: https://이름.workers.dev'); return; }
    setBusy(true); setError('');
    const next = { url: clean, key: key.trim(), auto: true };
    try {
      await checkLink(next);
      await repo.saveAiLink(next);
      setKey('');
    } catch (e) {
      setError(e instanceof AiFail && e.kind === 'key' ? '접속 키가 맞지 않아요. 다시 붙여넣어 주세요.' : '서버에 연결하지 못했어요. 주소와 인터넷 연결을 확인해 주세요.');
    } finally { setBusy(false); }
  };

  return (<>
    <h3>AI 연결</h3>
    <div className="panel">
      {link ? (<>
        <div className="row"><strong role="status">연결됨</strong><span className="muted small">{link.url.replace('https://', '')}</span></div>
        <label className="setting">
          <span>확실하면 확인 없이 바로 기록</span>
          <input type="checkbox" aria-label="확실하면 확인 없이 바로 기록" checked={link.auto} onChange={(e) => void repo.saveAiLink({ ...link, auto: e.target.checked })} />
        </label>
        <div className="row"><button className="chip" onClick={() => void repo.clearAiLink()}>연결 끊기</button></div>
        <p className="small">Claude에서 기록 받기: Claude 설정의 커넥터에 아래 주소를 넣으면 말한 운동을 달력 화면으로 받아요.<br /><code className="mcp-url">{`${link.url}/mcp`}</code></p>
      </>) : (<>
        <label className="setting"><span>서버 주소</span>
          <input aria-label="서버 주소" type="url" inputMode="url" autoCapitalize="none" autoCorrect="off" placeholder="https://….workers.dev" value={url} onChange={(e) => setUrl(e.target.value)} /></label>
        <label className="setting"><span>접속 키</span>
          <input aria-label="접속 키" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} /></label>
        <div className="row"><button className="primary" disabled={busy || !url.trim() || !key.trim()} onClick={() => void connect()}>{busy ? '확인 중…' : '연결 확인'}</button></div>
        {error && <p className="error" role="alert">{error}</p>}
      </>)}
      <p className="muted small">연결하면 운동을 말로 적을 때 녹음한 말과 문장, 운동 이름, 오늘 세션 구성을 내 서버의 AI로 보내요. 녹음은 저장하지 않아요. 지난 기록과 메모는 보내지 않아요. Claude가 보낸 기록은 등록하거나 지울 때까지 최대 30일 동안 서버에 있어요.</p>
    </div>
  </>);
}
