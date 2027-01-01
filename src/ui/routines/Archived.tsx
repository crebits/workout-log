import { format } from 'date-fns';
import { repo } from '../../data/repo';
import type { Routine } from '../../types';
import { routineTitle } from '../../workout/routineTitle';

/** 보관한 루틴. 함께 보관한 것끼리 묶어 한 번에 되돌린다 */
export function Archived({ routines, onRestore }: { routines: Routine[]; onRestore(): void }) {
  const old = routines.filter((r) => r.archivedAt && !r.deletedAt);
  if (!old.length) return null;
  const times = [...new Set(old.map((r) => r.archivedAt!))].sort((a, b) => b - a);
  const swap = (at: number, count: number) => {
    if (window.confirm(`지금 루틴을 보관하고 이 순환(${count}칸)으로 바꿀까요?`)) { onRestore(); void repo.restoreCycle(at); }
  };
  return (
    <details className="archived">
      <summary>보관한 루틴 ({old.filter((r) => r.kind === 'workout').length})</summary>
      {times.map((at) => {
        const group = old.filter((r) => r.archivedAt === at).sort((a, b) => a.order - b.order);
        const day = format(at, 'yyyy-MM-dd HH:mm');
        return (
          <section key={at} className="panel" aria-label={`${day}에 보관`}>
            <div className="row"><strong className="small">{day}에 보관</strong><span className="spacer" />
              <button className="chip" onClick={() => swap(at, group.length)}>이전 순환으로 바꾸기</button></div>
            <ul className="item-list">
              {group.map((r) => (
                <li key={r.id} className="row"><span className="item-name">{routineTitle(r)}</span>
                  {r.kind === 'workout' && <button className="chip" aria-label={`${routineTitle(r)} 하나만 되돌리기`} onClick={() => void repo.restoreRoutine(r.id)}>하나만 되돌리기</button>}</li>
              ))}
            </ul>
          </section>
        );
      })}
    </details>
  );
}
