import { onPageShow } from './lifecycle';

/**
 * 홈 화면 앱은 배경에서 되살아날 뿐 새로 열리지 않아, 두면 예전 버전에 머문다.
 * 다시 보일 때마다 새 버전을 확인하고, 새 버전이 준비되면 알린다
 */
export function watchUpdate(onReady: () => void): () => void {
  const sw = navigator.serviceWorker as ServiceWorkerContainer | undefined;
  if (!sw) return () => {};
  let controlled = !!sw.controller;
  // 처음 설치는 이미 최신 화면이라 알리지 않는다
  const changed = () => { if (controlled) onReady(); controlled = true; };
  sw.addEventListener('controllerchange', changed);
  const off = onPageShow(() => { void sw.getRegistration().then((r) => r?.update()).catch(() => {}); }); // 오프라인이면 다음에
  return () => { sw.removeEventListener('controllerchange', changed); off(); };
}

export const reloadApp = () => window.location.reload();
