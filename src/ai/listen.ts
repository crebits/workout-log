// 녹음한 말을 글로 바꿀 때 앱과 서버가 주고받는 것

export interface ListenRequest { v: 1; /** 녹음 파일(base64) */ audio: string; /** 자주 쓰는 순서대로 운동 이름 */ names: string[] }
/** sure: 두 번 받아 적은 숫자가 같은지. 아니면 확인받고 기록한다 */
export interface ListenResponse { text: string; sure: boolean }

export const MAX_SECONDS = 30;
export const MAX_AUDIO = 2_000_000;
export const MAX_NAMES = 25;

export function checkListen(x: unknown): ListenRequest | null {
  const o = x as Partial<ListenRequest> | null;
  if (typeof o !== 'object' || o === null || o.v !== 1) return null;
  if (typeof o.audio !== 'string' || !o.audio || o.audio.length > MAX_AUDIO || !/^[A-Za-z0-9+/]+={0,2}$/.test(o.audio)) return null;
  if (!Array.isArray(o.names) || !o.names.every((n) => typeof n === 'string')) return null;
  return { v: 1, audio: o.audio, names: o.names.slice(0, MAX_NAMES).map((n) => n.slice(0, 40)) };
}

export function checkHeard(x: unknown): ListenResponse | null {
  const o = x as Partial<ListenResponse> | null;
  return typeof o === 'object' && o !== null && typeof o.text === 'string' && typeof o.sure === 'boolean' ? { text: o.text, sure: o.sure } : null;
}
