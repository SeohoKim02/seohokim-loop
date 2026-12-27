import { useState } from 'react';
import type { RemovalItem } from '../domain/agent-loop.ts';
import { locale, t } from './i18n.ts';

const size = (bytes: number) => { const [value, unit] = bytes >= 1e9 ? [bytes / 1e9, 'GB'] : bytes >= 1e6 ? [bytes / 1e6, 'MB'] : [Math.ceil(bytes / 1e3), 'KB'];
  return `${value.toLocaleString(locale, { maximumFractionDigits: 1 })} ${unit}`; };

/** Nothing is ticked at first: what goes is the user's choice, item by item or all at once. */
export function AgentRemoval({ items, disabled, onRemove }: { items: RemovalItem[]; disabled: boolean; onRemove: (paths: string[]) => void }) {
  const [picked, setPicked] = useState<string[]>([]);
  const chosen = items.filter((item) => picked.includes(item.path)); const safe = items.filter((item) => !item.unsaved);
  return <div className="agent-removal" data-testid="agent-removal">
    <ul>{items.map((item) => <li key={item.path}><label>
      <input type="checkbox" checked={picked.includes(item.path)} disabled={disabled} onChange={(event) => setPicked(event.target.checked ? [...picked, item.path] : picked.filter((path) => path !== item.path))} />
      <span className="agent-removal-path">{item.path}{item.directory && '/'}</span><span>{item.partial ? t('{0} 이상', size(item.bytes)) : size(item.bytes)}</span>
      {item.unsaved && <strong>{t('여기에만 있는 작업이 있을 수 있음')}</strong>}</label></li>)}</ul>
    <div className="agent-removal-actions">
      <button className="secondary-button" type="button" disabled={disabled || !safe.length} onClick={() => setPicked(safe.map((item) => item.path))}>{t('경고 없는 항목 모두 선택')}</button>
      <button className="primary-button" type="button" disabled={disabled || !chosen.length} onClick={() => onRemove(chosen.map((item) => item.path))}>
        {t('고른 {0}개를 휴지통으로 ({1})', chosen.length, size(chosen.reduce((total, item) => total + item.bytes, 0)))}</button></div>
    <p className="agent-note">{t('고른 것만 앱이 휴지통으로 옮깁니다. 휴지통에서 되돌릴 수 있고, 휴지통을 비워야 용량이 확보됩니다.')}</p>
  </div>;
}
