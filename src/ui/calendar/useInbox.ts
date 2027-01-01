import { useCallback, useEffect, useState } from 'react';
import { askInbox, doneInbox } from '../../ai/client';
import type { InboxItem } from '../../ai/inbox';
import { live, repo } from '../../data/repo';
import { onPageShow } from '../../platform/lifecycle';

/** 서버가 맡아 둔 기록. 화면을 열 때와 앱이 다시 보일 때 가져온다. 안 되면 조용히 다음에 다시 한다 */
export function useInbox(): { items: InboxItem[]; finish(id: string): void } {
  const link = live.aiLink();
  const [items, setItems] = useState<InboxItem[]>([]);
  const url = link?.url; const key = link?.key;

  const clear = useCallback(async (ids: string[]) => {
    if (url && key) await doneInbox({ url, key, auto: false }, ids).catch(() => {});
  }, [url, key]);

  useEffect(() => {
    if (!url || !key) { setItems([]); return; }
    let on = true;
    const load = async () => {
      try {
        const got = await askInbox({ url, key, auto: false });
        const done = await repo.getReceived();
        if (!on) return;
        setItems(got.filter((i) => !done.includes(i.id)));
        const left = got.filter((i) => done.includes(i.id)).map((i) => i.id);
        if (left.length) void clear(left);
      } catch { /* 다음에 다시 */ }
    };
    void load();
    const off = onPageShow(() => void load());
    return () => { on = false; off(); };
  }, [url, key, clear]);

  return { items, finish: (id) => { setItems((l) => l.filter((i) => i.id !== id)); void clear([id]); } };
}
