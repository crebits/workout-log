import { checkSuggest, SUGGEST_SCHEMA, type SuggestRequest, type SuggestResponse } from '../../src/ai/suggest';
import { AiError, complete, type AiErrorKind, type AiRunner, type Completion } from './model';
import { SUGGEST_MODEL, SUGGEST_TEMPERATURE } from './models';
import { suggestPrompt } from './suggestPrompt';

/** 앱은 58초를 기다린다. iOS는 60초가 지나면 연결을 끊는다 */
const TOTAL_MS = 55_000;
/** 대개 5~20초 걸린다. 남은 시간이 이보다 짧으면 다시 부르지 않는다 */
const MIN_LEFT_MS = 15_000;

/** 추천을 한 번 받는다. 쓸 수 없는 모양이거나 붐비면 시간이 남았을 때 한 번 더 부른다 */
export async function suggestOnce(req: SuggestRequest, ai: AiRunner, onCall: (c: Completion) => void = () => {}): Promise<SuggestResponse | AiErrorKind> {
  const end = Date.now() + TOTAL_MS;
  let kind: AiErrorKind = 'other';
  for (let tries = 0; tries < 2 && end - Date.now() >= MIN_LEFT_MS; tries++) {
    try {
      const c = await complete(ai, SUGGEST_MODEL, suggestPrompt(req), SUGGEST_SCHEMA, end - Date.now(), SUGGEST_TEMPERATURE);
      onCall(c);
      const res = checkSuggest(c.json, req);
      if (res) return res;
      kind = 'format';
    } catch (e) {
      kind = e instanceof AiError ? e.kind : 'other';
      if (kind === 'limit') return kind;
    }
  }
  return kind;
}
