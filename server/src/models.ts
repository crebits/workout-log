import type { ModelSpec } from './model';

/** 시험해 본 모델과 부르는 방법. json은 `npm run eval -- --model <이름> --probe`로 정한다 */
export const MODELS: Record<string, ModelSpec> = {
  glm: { id: '@cf/zai-org/glm-4.7-flash', json: 'schema', maxTokens: 4000, thinking: false },
  gemma: { id: '@cf/google/gemma-4-26b-a4b-it', json: 'schema', maxTokens: 4000, thinking: false },
  llama: { id: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', json: 'schema', maxTokens: 2000 },
};

/** 루틴 추천. 하루 여섯 개 안팎의 운동을 여덟 날까지 적어 답이 길다 */
export const SUGGEST_MODEL: ModelSpec = { ...MODELS.gemma, maxTokens: 6000 };
/** 다시 추천받으면 다른 안이 나오게 0보다 크게 둔다 */
export const SUGGEST_TEMPERATURE = 0.3;

/** "workers-ai:<모델 id>, …"을 부르는 순서대로. 모르는 모델이 있으면 배포 뒤 바로 드러나게 오류를 낸다 */
export function modelsFrom(list: string): ModelSpec[] {
  return list.split(',').map((x) => {
    const id = x.trim().match(/^workers-ai:(.+)$/)?.[1];
    const spec = Object.values(MODELS).find((m) => m.id === id);
    if (!spec) throw new Error(`모르는 모델: ${x}`);
    return spec;
  });
}
