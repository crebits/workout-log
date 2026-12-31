export interface Recording { /** 녹음을 끝내고 받는다 */ stop(): Promise<Blob>; cancel(): void }

export const canRecord = () => typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

/** 마이크를 켠다. 허락하지 않으면 오류. 끝나면 마이크를 꺼서 주황색 표시가 남지 않게 한다 */
export async function record(): Promise<Recording> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  const off = () => stream.getTracks().forEach((t) => t.stop());
  try {
    const type = ['audio/mp4', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported(t));
    const rec = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 64_000 });
    const parts: Blob[] = [];
    rec.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
    const ended = new Promise<Blob>((resolve, reject) => {
      rec.onstop = () => { off(); resolve(new Blob(parts, { type: rec.mimeType })); };
      rec.onerror = () => { off(); reject(new Error('녹음 실패')); };
    });
    ended.catch(() => {});
    rec.start();
    const end = () => { if (rec.state !== 'inactive') rec.stop(); };
    return { stop: () => { end(); return ended; }, cancel: () => { end(); off(); } };
  } catch (e) { off(); throw e; }
}

export const toBase64 = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve((r.result as string).split(',')[1] ?? '');
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});
