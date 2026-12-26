import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, downloadFile } from '../api';
import { TYPE_OPTIONS, columnLetter, formatIsoDate, formatMonth, formatMonthTab, parseDateInput } from '../format';
import {
  EMPTY_FILTERS,
  activeFilterCount,
  filterHistory,
  filtersQuery,
  historyCounts,
  sortHistory,
} from '../history/filter';
import {
  activeColumnFilterCount,
  applyColumnFilters,
  rowPassesFilters,
  rowsForColumnValues,
  uniqueColumnValues,
} from '../sheet/columnFilter';
import ColumnFilterMenu from './ColumnFilterMenu';
import { DownloadIcon, FilterIcon } from './Icons';

const STATUS_OPTIONS = [
  ['ok', 'תקין'],
  ['last', 'הגעה אחרונה'],
  ['overflow', 'גלישה'],
  ['no_commitment', 'אין התחייבות'],
  ['unknown_name', 'השם לא ברשימה'],
  ['missing', 'נמחקה מהגיליון'],
  ['off_sheet', 'לא בגיליון'],
];

const EXTRA_FILTERS = ['from', 'to', 'id_number', 'name', 'commitment', 'workshop', 'kind', 'report'];

function statusClass(row) {
  if (row.status === 'ok') return 'st-ok';
  if (row.status === 'last') return 'st-last';
  if (row.status === 'overflow' || row.status === 'no_commitment' || row.status === 'unknown_name' || row.status === 'missing') return 'st-bad';
  return '';
}

function historyColumns(workshopReport) {
  const columns = [
    { key: 'date', title: 'תאריך', width: 96, align: 'center', sortKey: 'date', getValue: (row) => formatIsoDate(row.date) || '' },
    { key: 'patient_name', title: 'שם', width: 140, sortKey: 'patient_name', getValue: (row) => row.patient_name || '' },
    { key: 'id_number', title: 'ת.ז', width: 100, align: 'center', sortKey: 'id_number', getValue: (row) => row.id_number || '' },
    { key: 'phone', title: 'טלפון', width: 110, align: 'center', sortKey: 'phone', getValue: (row) => row.phone || '' },
    { key: 'treatment_label', title: 'סוג', width: 88, sortKey: 'treatment_label', getValue: (row) => row.treatment_label || '' },
    { key: 'commitment_number', title: 'התחייבות', width: 112, align: 'center', sortKey: 'commitment_number', getValue: (row) => row.commitment_number || '' },
    { key: 'commitment_month', title: 'מחודש', width: 96, align: 'center', sortKey: 'commitment_month', getValue: (row) => formatMonth(row.commitment_month) || '' },
    { key: 'visit_number', title: 'הגעה', width: 64, align: 'center', sortKey: 'visit_number', getValue: (row) => (row.visit_number == null ? '' : String(row.visit_number)) },
    { key: 'status_label', title: 'סטטוס', width: 150, sortKey: 'status_label', getValue: (row) => row.status_label || '', getClass: statusClass },
  ];
  if (workshopReport) {
    columns.push(
      { key: 'kind_label', title: 'סוג שורה', width: 80, sortKey: 'kind_label', getValue: (row) => row.kind_label || '', getClass: () => '' },
      { key: 'workshop_number', title: 'סדנה', width: 80, align: 'center', sortKey: 'workshop_number', getValue: (row) => row.workshop_number || '' },
      { key: 'report_status_label', title: 'דיווח', width: 150, sortKey: 'report_status_label', getValue: (row) => row.report_status_label || '' },
    );
  }
  return columns;
}

function cellEditable(column, row) {
  if (!row?.editable || !column) return false;
  if (column.key === 'date') return true;
  if (column.key === 'patient_name') return true;
  return false;
}

// The manager's history of one studio: every arrival of every month, and every
// row that went into a workshop report, shown as a sheet with search and filters.
export default function History({ studioId, studioName, patients, workshopReport, version, showToast, askConfirm, onChanged }) {
  const [data, setData] = useState(null);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [sort, setSort] = useState({ key: 'date', direction: 'desc' });
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [moreFilters, setMoreFilters] = useState(false);
  const [active, setActive] = useState({ r: 0, c: 0 });
  const [filler, setFiller] = useState(20);
  const [filterOn, setFilterOn] = useState(false);
  const [columnFilters, setColumnFilters] = useState({});
  const [filterMenu, setFilterMenu] = useState(null);
  const gridRef = useRef(null);
  const editorRef = useRef(null);
  const formulaRef = useRef(null);
  const scrollRef = useRef(null);

  const fail = useCallback((error) => showToast(error.message, 'error'), [showToast]);

  const load = useCallback(async () => {
    setData(await api.get('/api/history'));
  }, []);

  useEffect(() => {
    load().catch(fail);
  }, [load, studioId, version, fail]);

  const columns = useMemo(() => historyColumns(workshopReport), [workshopReport]);
  const shown = useMemo(() => {
    if (!data) return [];
    return sortHistory(filterHistory(data.rows, filters), sort.key, sort.direction);
  }, [data, filters, sort]);
  const visible = useMemo(
    () => (filterOn ? applyColumnFilters(shown, columns, columnFilters) : shown),
    [shown, columns, filterOn, columnFilters],
  );
  const counts = historyCounts(visible);
  const extraOpen = moreFilters || EXTRA_FILTERS.some((key) => filters[key]);
  const filteredCount = activeColumnFilterCount(columnFilters);
  function isHidden(index) {
    if (!filterOn || !filteredCount || index >= shown.length) return false;
    return !rowPassesFilters(shown[index], columns, columnFilters);
  }
  const lastRow = Math.max(shown.length + filler - 1, 0);
  const activeRow = !isHidden(active.r) ? (shown[active.r] || null) : null;
  const activeColumn = columns[active.c] || columns[0];
  const reference = `${columnLetter(active.c)}${active.r + 1}`;
  const canEditFormula = Boolean(editing && activeRow && cellEditable(activeColumn, activeRow) && editing.key === activeRow.key);
  const formulaText = canEditFormula
    ? (activeColumn.key === 'date' ? editing.date : editing.patient_name)
    : (activeRow && activeColumn ? activeColumn.getValue(activeRow) : '');

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return undefined;
    const measure = () => {
      const room = Math.ceil((element.clientHeight - 32) / 24);
      setFiller(Math.max(8, room - shown.length));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [shown.length]);

  useEffect(() => {
    setActive((current) => ({
      r: Math.min(current.r, lastRow),
      c: Math.min(current.c, Math.max(columns.length - 1, 0)),
    }));
  }, [lastRow, columns.length]);

  useEffect(() => {
    if (!filterOn || !filteredCount) return;
    if (!isHidden(active.r) && active.r < shown.length) return;
    const next = [...Array(shown.length).keys()].find((index) => !isHidden(index));
    setActive((current) => ({ ...current, r: next ?? Math.min(shown.length, lastRow) }));
  }, [columnFilters, filterOn, filteredCount, shown, lastRow]);

  useEffect(() => {
    if (!filterMenu) return undefined;
    const close = (event) => {
      if (event.type === 'keydown' && event.key !== 'Escape') return;
      if (event.target?.closest?.('.column-filter-menu') || event.target?.closest?.('.filter-btn')) return;
      setFilterMenu(null);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', close);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', close);
      window.removeEventListener('resize', close);
    };
  }, [filterMenu]);

  useEffect(() => {
    if (editing) editorRef.current?.focus();
  }, [editing?.key, editing?.field]);

  function setFilter(key, value) {
    setFilters((current) => ({ ...current, [key]: value }));
    setActive({ r: 0, c: active.c });
  }

  function toggleSort(key) {
    if (!key) return;
    setSort((current) => (
      current.key === key
        ? { key, direction: current.direction === 'asc' ? 'desc' : 'asc' }
        : { key, direction: key === 'date' ? 'desc' : 'asc' }
    ));
  }

  function startEdit(row, field = 'date') {
    if (!row?.editable) return;
    const nextField = field === 'patient_name' ? 'patient_name' : 'date';
    setEditing({
      key: row.key,
      kind: row.kind,
      arrival_id: row.arrival_id,
      report_row_id: row.report_row_id,
      date: formatIsoDate(row.date),
      patient_name: row.patient_name || '',
      field: nextField,
    });
    const columnIndex = columns.findIndex((column) => column.key === nextField);
    const rowIndex = shown.findIndex((item) => item.key === row.key);
    if (rowIndex >= 0 && columnIndex >= 0) setActive({ r: rowIndex, c: columnIndex });
  }

  async function saveEdit() {
    if (!editing) return;
    const date = parseDateInput(editing.date);
    if (!date) {
      showToast('תאריך לא תקין. לדוגמה 23/11/2026', 'error');
      return;
    }
    setBusy(true);
    try {
      {
        const name = editing.patient_name.trim();
        if (!name) throw new Error('חסר שם');
        const match = patients.find((patient) => patient.name === name || patient.id_number === name);
        await api.put(`/api/arrivals/${editing.arrival_id}`, {
          date,
          patient_id: match?.id_number || undefined,
          patient_name: match?.name || name,
        });
      }
      setEditing(null);
      await load();
      await onChanged?.();
      showToast('השורה עודכנה');
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  }

  function askDelete(row) {
    askConfirm({
      text: `למחוק את ההגעה של ${row.patient_name} מ-${formatIsoDate(row.date)}?`,
      run: async () => {
        try {
          await api.del(`/api/arrivals/${row.arrival_id}`);
          showToast('ההגעה נמחקה');
          await load();
          await onChanged?.();
        } catch (error) {
          fail(error);
        }
      },
    });
  }


  async function download() {
    try {
      await downloadFile(`/api/history/export${filtersQuery(filters)}`, 'היסטוריה.xlsx');
    } catch (error) {
      fail(error);
    }
  }

  function selectCell(rowIndex, columnIndex) {
    if (editing && shown[rowIndex]?.key !== editing.key) setEditing(null);
    setActive({ r: rowIndex, c: columnIndex });
    gridRef.current?.focus();
  }

  function onGridKeyDown(event) {
    if (event.target !== gridRef.current && event.target !== formulaRef.current) return;
    if (editing) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setEditing(null);
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        saveEdit();
      }
      return;
    }
    const maxR = lastRow;
    const maxC = columns.length - 1;
    function stepRow(r, delta) {
      let next = r + delta;
      while (next >= 0 && next <= maxR && isHidden(next)) next += delta;
      return Math.min(maxR, Math.max(0, next));
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((current) => ({ ...current, r: stepRow(current.r, 1) }));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((current) => ({ ...current, r: stepRow(current.r, -1) }));
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      setActive((current) => ({ ...current, c: Math.min(maxC, current.c + 1) }));
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      setActive((current) => ({ ...current, c: Math.max(0, current.c - 1) }));
    } else if (event.key === 'Enter' || event.key === 'F2') {
      event.preventDefault();
      if (activeRow) startEdit(activeRow, activeColumn.key);
    }
  }

  function onEditorKeyDown(event) {
    if (event.key === 'Enter') {
      event.preventDefault();
      saveEdit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setEditing(null);
      gridRef.current?.focus();
    }
  }

  if (!data) return <div className="loading">טוען את ההיסטוריה...</div>;

  return (
    <div className="sheet-body history-screen">
      <div className="report-line history-line">
        <span><b>{counts.total}</b> {counts.total === 1 ? 'שורה' : 'שורות'}</span>
        <span><b>{counts.arrivals}</b> {counts.arrivals === 1 ? 'הגעה' : 'הגעות'}</span>
        {workshopReport ? <span><b>{counts.reported}</b> דווחו בסדנה</span> : null}
        {!visible.length ? <span>{activeFilterCount(filters) || filteredCount ? 'אין שורות שמתאימות לסינון.' : 'עוד אין הגעות בסטודיו הזה.'}</span> : null}
        <span className="history-studio">{studioName}</span>
        <button type="button" className="ghost history-download" onClick={download}><DownloadIcon />הורדת הרשימה</button>
      </div>

      <div className="history-toolbar">
        <input
          className="history-search"
          value={filters.q}
          onChange={(event) => setFilter('q', event.target.value)}
          placeholder={workshopReport ? 'חיפוש: שם, ת.ז, התחייבות, סדנה, טלפון...' : 'חיפוש: שם, ת.ז, התחייבות, טלפון...'}
          aria-label="חיפוש"
        />
        <select value={filters.month} onChange={(event) => setFilter('month', event.target.value)} aria-label="חודש">
          <option value="">כל החודשים</option>
          {data.months.map((month) => <option key={month} value={month}>{formatMonthTab(month)}</option>)}
        </select>
        <select value={filters.type} onChange={(event) => setFilter('type', event.target.value)} aria-label="סוג">
          <option value="">כל הסוגים</option>
          {TYPE_OPTIONS.map((option) => <option key={option.code} value={option.code}>{option.label}</option>)}
        </select>
        <select value={filters.status} onChange={(event) => setFilter('status', event.target.value)} aria-label="סטטוס">
          <option value="">כל הסטטוסים</option>
          {STATUS_OPTIONS.filter(([value]) => workshopReport || (value !== 'missing' && value !== 'off_sheet')).map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>
        <button type="button" className={extraOpen ? 'ghost history-more on' : 'ghost history-more'} onClick={() => setMoreFilters((open) => !open)}>
          עוד סינון{activeFilterCount(filters) ? ` · ${activeFilterCount(filters)}` : ''}
        </button>
        {activeFilterCount(filters) ? (
          <button type="button" className="ghost" onClick={() => { setFilters(EMPTY_FILTERS); setMoreFilters(false); }}>ניקוי סינון</button>
        ) : null}
        <span className="history-toolbar-gap" />
        {activeRow && editing?.key === activeRow.key ? (
          <>
            <button type="button" className="ghost" disabled={busy} onClick={saveEdit}>שמירה</button>
            <button type="button" className="ghost" disabled={busy} onClick={() => setEditing(null)}>ביטול</button>
          </>
        ) : activeRow ? (
          <>
            {activeRow.editable ? (
              <button type="button" className="ghost" onClick={() => startEdit(activeRow, 'date')}>עריכה</button>
            ) : null}
            {activeRow.kind === 'real' && activeRow.in_sheet ? (
              <button type="button" className="ghost" onClick={() => askDelete(activeRow)}>מחיקה</button>
            ) : null}
          </>
        ) : null}
      </div>

      {extraOpen ? (
        <div className="history-toolbar history-toolbar-more">
          <label>מתאריך<input value={filters.from} onChange={(event) => setFilter('from', event.target.value)} placeholder="01/11/2026" /></label>
          <label>עד תאריך<input value={filters.to} onChange={(event) => setFilter('to', event.target.value)} placeholder="30/11/2026" /></label>
          <label>ת.ז<input value={filters.id_number} onChange={(event) => setFilter('id_number', event.target.value)} /></label>
          <label>שם<input value={filters.name} onChange={(event) => setFilter('name', event.target.value)} /></label>
          <label>התחייבות<input value={filters.commitment} onChange={(event) => setFilter('commitment', event.target.value)} /></label>
          {workshopReport ? (
            <label>
              סדנה
              <input list="history-workshops" value={filters.workshop} onChange={(event) => setFilter('workshop', event.target.value)} />
              <datalist id="history-workshops">
                {data.workshops.map((number) => <option key={number} value={number} />)}
              </datalist>
            </label>
          ) : null}
          {workshopReport ? (
            <label>
              סוג שורה
              <select value={filters.kind} onChange={(event) => setFilter('kind', event.target.value)}>
                <option value="">הכל</option>
                <option value="real">הגעה</option>
              </select>
            </label>
          ) : null}
          {workshopReport ? (
            <label>
              דיווח
              <select value={filters.report} onChange={(event) => setFilter('report', event.target.value)}>
                <option value="">הכל</option>
                <option value="unreported">לא דווח</option>
                <option value="reported">דווח</option>
                <option value="sent">אין אישור קליטה</option>
                <option value="confirmed">נקלט בקופת חולים</option>
                <option value="correction">לתיקון בקופת חולים</option>
              </select>
            </label>
          ) : null}
        </div>
      ) : null}

      <div className="formula-bar">
        <div className="name-box">{reference}</div>
        <div className="fx" aria-hidden="true">fx</div>
        <input
          ref={formulaRef}
          className="formula-input"
          value={formulaText}
          readOnly={!canEditFormula}
          spellCheck={false}
          autoComplete="off"
          aria-label="שורת הנוסחה"
          onFocus={() => {
            if (!activeRow || !cellEditable(activeColumn, activeRow)) return;
            if (!editing || editing.key !== activeRow.key) startEdit(activeRow, activeColumn.key);
          }}
          onChange={(event) => {
            if (!canEditFormula) return;
            if (activeColumn.key === 'date') setEditing({ ...editing, date: event.target.value, field: 'date' });
            else setEditing({ ...editing, patient_name: event.target.value, field: 'patient_name' });
          }}
          onKeyDown={onEditorKeyDown}
        />
        <button
          type="button"
          className={filterOn ? 'filter-toggle on' : 'filter-toggle'}
          aria-pressed={filterOn}
          aria-label="סינון"
          title="סינון לפי עמודות"
          onClick={() => {
            setFilterMenu(null);
            setFilterOn((on) => {
              if (on) setColumnFilters({});
              return !on;
            });
          }}
        >
          <FilterIcon />
        </button>
        {filteredCount ? (
          <button type="button" className="filter-clear" onClick={() => setColumnFilters({})}>
            ניקוי סינון · {visible.length}
          </button>
        ) : null}
      </div>

      <div className="grid-scroll" ref={scrollRef}>
        <div
          className="grid-focus"
          ref={gridRef}
          tabIndex={0}
          onKeyDown={onGridKeyDown}
          role="grid"
          aria-label="גיליון היסטוריה"
        >
          <table className="sheet history-sheet">
            <colgroup>
              <col className="row-col" />
              {columns.map((column) => (
                <col key={column.key} style={{ width: column.width }} />
              ))}
              <col className="fill-col" />
            </colgroup>
            <thead>
              <tr>
                <th className="rowhead corner" />
                {columns.map((column, index) => (
                  <th
                    key={column.key}
                    className={index === active.c ? 'col-active' : undefined}
                    onClick={() => toggleSort(column.sortKey)}
                    title={column.sortKey ? 'לחיצה ממיינת' : undefined}
                  >
                    <span className="letter">{columnLetter(index)}</span>
                    <span className="col-title">
                      {column.title}{column.sortKey && sort.key === column.sortKey ? (sort.direction === 'asc' ? ' ↑' : ' ↓') : ''}
                      {filterOn ? (
                        <button
                          type="button"
                          className={columnFilters[column.key] ? 'filter-btn on' : 'filter-btn'}
                          aria-label={`סינון ${column.title}`}
                          onClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            const rect = event.currentTarget.getBoundingClientRect();
                            setFilterMenu({
                              index,
                              top: rect.bottom + 2,
                              right: Math.max(8, window.innerWidth - rect.right),
                            });
                          }}
                        >
                          ▾
                        </button>
                      ) : null}
                    </span>
                  </th>
                ))}
                <th className="fill-cell" aria-hidden="true" />
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: shown.length + filler }, (_, index) => {
                if (isHidden(index)) return null;
                const row = shown[index] || null;
                const open = Boolean(row && editing?.key === row.key);
                return (
                  <tr key={row?.key ?? `empty-${index}`}>
                    <td
                      className={`rowhead${index === active.r ? ' row-active' : ''}`}
                      onMouseDown={(event) => {
                        event.preventDefault();
                        selectCell(index, active.c);
                      }}
                    >
                      {index + 1}
                    </td>
                    {columns.map((column, columnIndex) => {
                      const selected = active.r === index && active.c === columnIndex;
                      const text = row ? column.getValue(row) : '';
                      const className = [
                        selected ? 'active' : '',
                        row ? column.getClass?.(row) || '' : '',
                        column.align === 'center' ? 'center' : '',
                      ].filter(Boolean).join(' ');
                      const editingThis = open && cellEditable(column, row) && editing.field === column.key;
                      return (
                        <td
                          key={column.key}
                          className={className}
                          title={text}
                          onMouseDown={() => selectCell(index, columnIndex)}
                          onDoubleClick={() => {
                            if (row && cellEditable(column, row)) startEdit(row, column.key);
                          }}
                        >
                          {editingThis ? (
                            <input
                              ref={editorRef}
                              className="editor"
                              list={column.key === 'patient_name' ? 'history-patients' : undefined}
                              value={column.key === 'date' ? editing.date : editing.patient_name}
                              spellCheck={false}
                              autoComplete="off"
                              onChange={(event) => {
                                if (column.key === 'date') setEditing({ ...editing, date: event.target.value, field: 'date' });
                                else setEditing({ ...editing, patient_name: event.target.value, field: 'patient_name' });
                              }}
                              onKeyDown={onEditorKeyDown}
                            />
                          ) : (
                            <span className="cell-text">{text}</span>
                          )}
                        </td>
                      );
                    })}
                    <td className="fill-cell" aria-hidden="true" />
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      {filterMenu
        ? createPortal(
            <ColumnFilterMenu
              title={columns[filterMenu.index].title}
              values={uniqueColumnValues(
                rowsForColumnValues(shown, columns, columnFilters, columns[filterMenu.index].key),
                columns[filterMenu.index],
              )}
              selected={columnFilters[columns[filterMenu.index].key] || null}
              anchor={filterMenu}
              onApply={(values) => {
                setColumnFilters((current) => ({ ...current, [columns[filterMenu.index].key]: values }));
                setFilterMenu(null);
                setActive({ r: 0, c: filterMenu.index });
              }}
              onClear={() => {
                setColumnFilters((current) => {
                  const next = { ...current };
                  delete next[columns[filterMenu.index].key];
                  return next;
                });
                setFilterMenu(null);
              }}
              onClose={() => setFilterMenu(null)}
              onSort={(direction) => {
                const key = columns[filterMenu.index].sortKey;
                if (key) setSort({ key, direction });
                setFilterMenu(null);
              }}
            />,
            document.body,
          )
        : null}
      <datalist id="history-patients">
        {patients.map((patient) => <option key={patient.id_number} value={patient.name}>{patient.id_number}</option>)}
      </datalist>
    </div>
  );
}
