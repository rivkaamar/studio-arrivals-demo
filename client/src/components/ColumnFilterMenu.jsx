import { useMemo, useState } from 'react';
import { valueLabel } from '../sheet/columnFilter';

// The Google Sheets filter menu for one column: search, value checkboxes, OK and Cancel.
export default function ColumnFilterMenu({
  title,
  values,
  selected,
  anchor,
  onApply,
  onClear,
  onClose,
  onSort,
}) {
  const all = values;
  const [query, setQuery] = useState('');
  const [checked, setChecked] = useState(() => new Set(selected ?? all));
  const shown = useMemo(() => {
    const text = query.trim().toLowerCase();
    if (!text) return all;
    return all.filter((value) => valueLabel(value).toLowerCase().includes(text));
  }, [all, query]);
  const allShownChecked = shown.length > 0 && shown.every((value) => checked.has(value));

  function toggle(value) {
    setChecked((current) => {
      const next = new Set(current);
      if (next.has(value)) next.delete(value);
      else next.add(value);
      return next;
    });
  }

  function toggleShown() {
    setChecked((current) => {
      const next = new Set(current);
      if (allShownChecked) shown.forEach((value) => next.delete(value));
      else shown.forEach((value) => next.add(value));
      return next;
    });
  }

  function apply() {
    const picked = all.filter((value) => checked.has(value));
    if (picked.length === all.length) onClear();
    else onApply(picked);
  }

  return (
    <div
      className="column-filter-menu"
      role="dialog"
      aria-label={`סינון ${title}`}
      style={{ top: anchor.top, right: anchor.right }}
      onMouseDown={(event) => event.stopPropagation()}
    >
      {onSort ? (
        <div className="column-filter-sort">
          <button type="button" onClick={() => onSort('asc')}>מיון א-ת</button>
          <button type="button" onClick={() => onSort('desc')}>מיון ת-א</button>
        </div>
      ) : null}
      <div className="column-filter-head">סינון לפי ערכים</div>
      <input
        className="column-filter-search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="חיפוש"
        aria-label="חיפוש ערכים"
        autoFocus
      />
      <label className="column-filter-item">
        <input type="checkbox" checked={allShownChecked} onChange={toggleShown} />
        <span>בחירת הכל</span>
      </label>
      <div className="column-filter-list">
        {shown.map((value) => (
          <label key={valueLabel(value)} className="column-filter-item">
            <input type="checkbox" checked={checked.has(value)} onChange={() => toggle(value)} />
            <span>{valueLabel(value)}</span>
          </label>
        ))}
        {!shown.length ? <div className="column-filter-empty">אין ערכים תואמים</div> : null}
      </div>
      <div className="column-filter-actions">
        <button type="button" className="ghost" onClick={onClear}>ניקוי</button>
        <span className="column-filter-gap" />
        <button type="button" className="ghost" onClick={onClose}>ביטול</button>
        <button type="button" className="primary" onClick={apply}>אישור</button>
      </div>
    </div>
  );
}
