import type { InboxItem, WorkoutLog } from '../../src/ai/inbox';

export interface Storage {
  list(): Promise<Map<string, unknown>>; put(key: string, value: unknown): Promise<void>; delete(keys: string[]): Promise<number>;
  getAlarm(): Promise<number | null>; setAlarm(at: number): Promise<void>;
}
export interface InboxSpace<Id = unknown> { idFromName(name: string): Id; get(id: Id): { fetch(url: string, init?: RequestInit): Promise<Response> } }
export type Added = 'ok' | 'same' | 'full';

export const KEEP_MS = 30 * 86_400_000;
const MAX_ITEMS = 50;

/** 앱이 가져갈 때까지 기록을 맡아 두는 곳 (Durable Object). 30일이 지나면 지운다 */
export class Inbox {
  constructor(private readonly state: { storage: Storage }) {}

  private async items(): Promise<[string, InboxItem][]> { return [...(await this.state.storage.list())] as [string, InboxItem][]; }

  async fetch(req: Request): Promise<Response> {
    const { storage } = this.state;
    // 내용을 먼저 읽는다. 목록을 본 뒤에 기다리면 그 사이 다른 요청이 끼어들어 겹침과 개수를 잘못 본다
    const body = req.method === 'GET' ? null : await req.json() as { add?: WorkoutLog; done?: string[] };
    const all = await this.items();
    if (!body) return Response.json({ items: all.map(([, i]) => i) });
    if (body.done) {
      const keys = all.filter(([, i]) => body.done!.includes(i.id)).map(([k]) => k);
      if (keys.length) await storage.delete(keys);
      return Response.json({ ok: true });
    }
    const same = JSON.stringify(body.add);
    if (all.some(([, i]) => JSON.stringify(i.log) === same)) return Response.json({ added: 'same' satisfies Added });
    if (all.length >= MAX_ITEMS) return Response.json({ added: 'full' satisfies Added });
    const item: InboxItem = { id: crypto.randomUUID(), at: Date.now(), log: body.add! };
    await storage.put(`${String(item.at).padStart(15, '0')}:${item.id}`, item); // 온 순서대로 읽힌다
    if ((await storage.getAlarm()) === null) await storage.setAlarm(item.at + KEEP_MS);
    return Response.json({ added: 'ok' satisfies Added });
  }

  async alarm(): Promise<void> {
    const all = await this.items();
    const old = all.filter(([, i]) => i.at + KEEP_MS <= Date.now()).map(([k]) => k);
    if (old.length) await this.state.storage.delete(old);
    const next = all.find(([k]) => !old.includes(k));
    if (next) await this.state.storage.setAlarm(next[1].at + KEEP_MS);
  }
}

async function ask(space: InboxSpace, init?: RequestInit): Promise<unknown> {
  const r = await space.get(space.idFromName('me')).fetch('https://inbox/', init);
  if (!r.ok) throw new Error('inbox');
  return r.json();
}
const post = (space: InboxSpace, body: object) => ask(space, { method: 'POST', body: JSON.stringify(body) });

export const addLog = async (space: InboxSpace, log: WorkoutLog): Promise<Added> => (await post(space, { add: log }) as { added: Added }).added;
export const readInbox = async (space: InboxSpace): Promise<object> => await ask(space) as object;
export const clearInbox = async (space: InboxSpace, ids: string[]): Promise<object> => await post(space, { done: ids }) as object;
