import { cleanLog, LOG_SCHEMA, metconTitle, type WorkoutLog } from '../../src/ai/inbox';
import type { Added } from './inbox';

/** 연결 절차 없이 요청마다 버전을 적는 규격 */
const MODERN = '2026-07-28';
/** initialize로 시작하는 규격. 앞의 것이 기본 */
const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26'];
const SUPPORTED = [MODERN, ...LEGACY];
const VERSION = 'io.modelcontextprotocol/protocolVersion';
const INFO = { name: 'workout-log', title: '운동일지', version: '1.0.0' };
const ABOUT = '사용자가 한 운동을 운동일지 앱으로 보냅니다. 보낸 기록은 사용자가 앱에서 확인하고 등록해야 일지에 들어갑니다. 일지를 읽거나 고치거나 지울 수는 없습니다.';
const TOOL = {
  name: 'log_workout', title: '운동일지에 기록 보내기',
  description: `${ABOUT} 사용자가 한 운동을 기록·등록해 달라고 할 때 씁니다. 사용자가 말한 값만 적고 무게나 횟수를 짐작하지 마세요. 빠진 값이 있으면 먼저 물어보세요. 하루치를 한 번에 보내고, 날짜가 다르면 나눠 보냅니다.`,
  inputSchema: LOG_SCHEMA,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
};

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
const day = (d: string) => `${d} (${WEEK[new Date(d).getUTCDay()]})`;

async function logWorkout(args: unknown, today: string, add: (log: WorkoutLog) => Promise<Added>) {
  const say = (text: string, isError = false) => ({ content: [{ type: 'text', text }], isError });
  const log = cleanLog(args, today);
  if (typeof log === 'string') return say(`보내지 않았습니다. 고쳐서 다시 보내세요. ${log}`, true);
  const lump = log.exercises.find((e) => e.section === 'metcon' || /메트콘|와드|\b(amrap|emom|wod|metcon|for time)\b/i.test(e.name));
  if (lump) return say(`보내지 않았습니다. "${lump.name}"은(는) exercises가 아니라 metcons에 적어야 합니다. metcons: [{ name, type: amrap|emom|for_time, time_sec, rounds(모르면 생략), extra_reps, exercises: [{ name, reps 또는 amount_text("3~5회") 또는 reps_by_round, weight_kg }] }]. 안에 든 운동을 하나씩 나눠 적고, 메모에 되풀이하지 마세요.`, true);
  let added: Added;
  try { added = await add(log); } catch { return say('서버가 기록을 맡지 못했습니다. 잠시 뒤 다시 보내세요.', true); }
  if (added === 'full') return say('보내지 못했습니다. 아직 등록하지 않은 기록이 너무 많습니다. 사용자에게 운동일지 앱에서 먼저 등록하라고 알려 주세요.', true);
  const what = `${day(log.date)} ${[...log.exercises.map((e) => `${e.name} ${e.sets.length}세트`), ...(log.metcons ?? []).map((m) => `메트콘 [${[metconTitle(m), m.rounds ? `${m.rounds}라운드` : '라운드 수 모름'].filter(Boolean).join(' · ')}: ${m.exercises.map((e) => e.name).join(', ')}]`)].join(', ')}`;
  return say(`${added === 'same' ? '이미 보낸 기록이라 하나만 두었습니다' : '운동일지로 보냈습니다'}: ${what}. 아직 일지에 들어가지 않았습니다. 운동일지 앱의 달력 화면에서 "받은 기록"을 확인하고 등록해야 한다고 사용자에게 알려 주세요.`);
}

/** MCP 요청 하나에 답한다. 상태가 없어 GET(알림 받기)과 DELETE(연결 끊기)는 없다 */
export async function mcp(req: Request, raw: string, today: string, add: (log: WorkoutLog) => Promise<Added>): Promise<Response> {
  if (req.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  let id: unknown = null;
  const fail = (status: number, code: number, message: string, data?: object) => Response.json({ jsonrpc: '2.0', id, error: { code, message, ...(data ? { data } : {}) } }, { status });
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return fail(400, -32700, 'Parse error'); }
  if (!isObj(body) || body.jsonrpc !== '2.0' || typeof body.method !== 'string') return fail(400, -32600, 'Invalid Request');
  if (body.id === undefined) return new Response(null, { status: 202 });
  id = body.id;

  const { method } = body;
  const params = isObj(body.params) ? body.params : {};
  const version = isObj(params._meta) ? params._meta[VERSION] : undefined;
  const modern = version !== undefined;
  if (modern) {
    const wants: [string, unknown][] = [['MCP-Protocol-Version', version], ['Mcp-Method', method], ...(method === 'tools/call' ? [['Mcp-Name', params.name] as [string, unknown]] : [])];
    const off = wants.find(([h, v]) => req.headers.get(h) !== v);
    if (off) return fail(400, -32020, `Header mismatch: ${off[0]}`);
    if (version !== MODERN) return fail(400, -32022, 'Unsupported protocol version', { supported: SUPPORTED, requested: version });
  }
  const ok = (result: object) => Response.json({ jsonrpc: '2.0', id, result: modern ? { resultType: 'complete', ...result } : result });

  const keep = modern ? { ttlMs: 3_600_000, cacheScope: 'private' } : {};
  if (method === 'tools/list') return ok({ tools: [TOOL], ...keep });
  if (method === 'tools/call') return params.name === TOOL.name ? ok(await logWorkout(params.arguments, today, add)) : fail(modern ? 400 : 200, -32602, 'Unknown tool');
  if (method === 'server/discover') return ok({ resultType: 'complete', ...keep, supportedVersions: SUPPORTED, capabilities: { tools: {} }, instructions: ABOUT, _meta: { 'io.modelcontextprotocol/serverInfo': INFO } });
  if (method === 'ping') return ok({});
  if (method === 'initialize' && !modern) {
    const want = params.protocolVersion;
    return ok({ protocolVersion: LEGACY.includes(want as string) ? want : LEGACY[0], capabilities: { tools: {} }, serverInfo: INFO, instructions: ABOUT });
  }
  return fail(modern ? 404 : 200, -32601, 'Method not found');
}
