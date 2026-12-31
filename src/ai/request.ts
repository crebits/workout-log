import type { Exercise, Session } from '../types';
import { measureOf } from '../workout/measure';
import { boxOf, type SpeechContext } from '../workout/speech';
import type { ParseRequest } from './contract';

/** 보낸 번호를 되찾는 표. 번호 n은 배열 위치 + 1 */
export interface Refs { exercises: Exercise[]; sessions: Session[] }

/** 문장과 고를 수 있는 운동·세션만 담는다. 지난 기록은 앱이 채우므로 보내지 않는다 */
export function buildRequest(text: string, ctx: SpeechContext): { request: ParseRequest; refs: Refs } {
  const exercises = ctx.exercises.filter((e) => !e.deletedAt);
  const { sessions } = ctx;
  const numberOf = (id: string) => exercises.findIndex((e) => e.id === id) + 1;
  return {
    refs: { exercises, sessions },
    request: {
      v: 1, text,
      exercises: exercises.map((e, i) => ({ n: i + 1, name: e.name, type: e.type, unit: measureOf(e) })),
      sessions: sessions.map((s, i) => ({
        n: i + 1, kind: s.kind, rounds: s.mode === 'rounds' ? s.rounds ?? null : null,
        exercises: ctx.blocks.filter((b) => b.sessionId === s.id).map((b) => numberOf(b.exerciseId)).filter((n) => n > 0),
      })),
      here: sessions.indexOf(boxOf(ctx)) + 1,
    },
  };
}
