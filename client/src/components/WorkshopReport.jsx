import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, downloadFile } from '../api';
import { formatIsoDate } from '../format';
import { DownloadIcon, UploadIcon } from './Icons';
import {
  TYPE_LABELS,
  cancelledEmailText,
  missingText,
  proposalLines,
  selectionSummary,
} from '../report/proposal';

function todayIso() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

const PARTS = [
  ['workshop', 'דיווח סדנה'],
  ['workshops', 'סדנאות'],
  ['rows', 'מה דווח'],
  ['result', 'תוצאת הבוט'],
  ['holidays', 'חגים'],
];

// The monthly health-fund report, one workshop at a time:
// the month's snapshot, the proposal for a workshop, the approval and the bot's file,
// the bot's result coming back, and the holiday list.
export default function WorkshopReport({ studioId, studioName, showToast, onChanged }) {
  const [part, setPart] = useState('workshop');
  const [reportDate, setReportDate] = useState(todayIso());
  const [workshops, setWorkshops] = useState([]);

  const fail = useCallback((error) => showToast(error.message, 'error'), [showToast]);

  const loadWorkshops = useCallback(async () => {
    const data = await api.get('/api/report/workshops');
    setWorkshops(data.workshops);
  }, []);

  useEffect(() => {
    loadWorkshops().catch(fail);
  }, [loadWorkshops, studioId, fail]);

  // While the bot is reporting a workshop, its rows come in one by one: refresh every 10 seconds.
  const botRunning = workshops.some((workshop) => workshop.batches.some((batch) => batch.started_at && !batch.finished_at));
  useEffect(() => {
    if (!botRunning) return undefined;
    const timer = setInterval(() => {
      loadWorkshops().then(onChanged).catch(() => {});
    }, 10000);
    return () => clearInterval(timer);
  }, [botRunning, loadWorkshops, onChanged]);

  async function downloadBatch(batch, number) {
    try {
      await downloadFile(`/api/report/batches/${batch.id}/export`, `סדנה-${number}-${batch.month}.xlsx`);
    } catch (error) {
      fail(error);
    }
  }

  return (
    <div className="board-scroll report-screen">
      <div className="board-head">
        <div>
          <h1>דיווח לקופת חולים · {studioName}</h1>
          <p className="note">דיווח סדנה אחר סדנה על בסיס ההגעות האמיתיות שנרשמו בגיליון ההגעות.</p>
        </div>
        <div className="board-actions">
          <label className="year-label">
            יום הדיווח
            <input type="date" value={reportDate} max={todayIso()} onChange={(event) => setReportDate(event.target.value)} />
          </label>
        </div>
      </div>
      <div className="board-tabs">
        <div className="segmented" role="tablist">
          {PARTS.map(([key, label]) => (
            <button key={key} type="button" role="tab" aria-selected={part === key} className={part === key ? 'tab active' : 'tab'} onClick={() => setPart(key)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="board-pad">
        {part === 'workshop' ? (
          <WorkshopPart
            studioId={studioId}
            reportDate={reportDate}
            fail={fail}
            showToast={showToast}
            onApproved={async () => {
              await loadWorkshops();
              onChanged?.();
            }}
            onDownload={downloadBatch}
          />
        ) : null}
        {part === 'workshops' ? (
          <WorkshopsPart
            workshops={workshops}
            onDownload={downloadBatch}
            onCancel={async (batch) => {
              try {
                const result = await api.del(`/api/report/batches/${batch.id}`);
                showToast(`האישור בוטל: ${result.removed} שורות חזרו`);
                await loadWorkshops();
                onChanged?.();
              } catch (error) {
                fail(error);
              }
            }}
          />
        ) : null}
        {part === 'rows' ? (
          <RowsPart
            key={studioId}
            fail={fail}
            showToast={showToast}
            onRemoved={async () => {
              await loadWorkshops();
              onChanged?.();
            }}
          />
        ) : null}
        {part === 'result' ? (
          <ResultPart
            fail={fail}
            showToast={showToast}
            onImported={async () => {
              await loadWorkshops();
              onChanged?.();
            }}
          />
        ) : null}
        {part === 'holidays' ? <HolidaysPart year={reportDate.slice(0, 4)} fail={fail} showToast={showToast} /> : null}
      </div>
    </div>
  );
}

function Snapshot({ snapshot }) {
  if (!snapshot) return <p className="note">טוען תמונת מצב...</p>;
  return (
    <section className="month-block">
      <h2>תמונת מצב לחודש <span className="pill">עד {formatIsoDate(snapshot.report_date)}</span></h2>
      <table className="board-table">
        <thead>
          <tr>
            <th>סוג</th>
            <th>הגעות שלא דווחו</th>
            <th>פגות החודש</th>
            <th>אפשר לדווח</th>
            <th>סדנאות מלאות של {snapshot.types[0]?.workshop_size}</th>
            <th>נשאר לחודש הבא</th>
          </tr>
        </thead>
        <tbody>
          {snapshot.types.map((row) => (
            <tr key={row.type}>
              <td><b>{row.type_label}</b></td>
              <td>{row.unreported}</td>
              <td className={row.expiring ? 'warn-cell' : ''}>{row.expiring || '—'}</td>
              <td>{row.reportable}</td>
              <td><b>{row.full_workshops}</b></td>
              <td>{row.left_over}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {snapshot.types.some((row) => row.expiring) ? (
        <p className="report-warning">יש הגעות על התחייבויות שפגות בסוף החודש. הן נכנסות ראשונות לסדנה, כי בחודש הבא כבר אי אפשר לדווח עליהן.</p>
      ) : null}
      {snapshot.types.some((row) => row.expired) ? (
        <p className="report-warning">{snapshot.types.reduce((sum, row) => sum + row.expired, 0)} הגעות על התחייבויות שכבר פגו לדיווח. אי אפשר לדווח עליהן.</p>
      ) : null}
      {snapshot.open_workshops.length ? (
        <p className="note">
          סדנאות חלקיות להמשיך: {snapshot.open_workshops.map((item) => `${item.number} (${item.type_label}, ${item.total})`).join(' · ')}
        </p>
      ) : null}
    </section>
  );
}

function WorkshopPart({ studioId, reportDate, fail, showToast, onApproved, onDownload }) {
  const [snapshot, setSnapshot] = useState(null);
  const [form, setForm] = useState({ number: '', type: 'dietitian', target: '96' });
  const [existing, setExisting] = useState(null);
  const [proposal, setProposal] = useState(null);
  const [dropped, setDropped] = useState(() => new Set());
  const [approved, setApproved] = useState(null);
  const [busy, setBusy] = useState(false);

  const loadSnapshot = useCallback(async () => {
    setSnapshot(await api.get(`/api/report/snapshot?report_date=${reportDate}`));
  }, [reportDate]);

  useEffect(() => {
    loadSnapshot().catch(fail);
    setProposal(null);
  }, [loadSnapshot, studioId, fail]);

  async function lookUpWorkshop() {
    if (!/^\d+$/.test(form.number.trim())) {
      setExisting(null);
      return;
    }
    try {
      const { workshop } = await api.get(`/api/report/workshops/${form.number.trim()}`);
      setExisting(workshop);
      if (workshop) setForm((current) => ({ ...current, type: workshop.type, target: String(workshop.target) }));
    } catch (error) {
      fail(error);
    }
  }

  async function makeProposal(event) {
    event.preventDefault();
    setBusy(true);
    setApproved(null);
    try {
      const data = await api.post('/api/report/proposal', {
        number: form.number.trim(),
        type: form.type,
        target: Number(form.target),
        report_date: reportDate,
      });
      setProposal(data);
      setDropped(new Set());
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  }

  const lines = useMemo(() => proposalLines(proposal), [proposal]);
  const summary = selectionSummary(proposal, lines, dropped);

  function toggle(key) {
    setDropped((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  async function approve() {
    setBusy(true);
    try {
      const result = await api.post('/api/report/approve', {
        number: proposal.number,
        type: proposal.type,
        target: proposal.target,
        report_date: proposal.report_date,
        ...summary.items,
      });
      setApproved(result);
      setProposal(null);
      showToast(`סדנה ${result.workshop.number} אושרה: ${result.workshop.total} טיפולים`);
      await onApproved();
      await loadSnapshot();
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Snapshot snapshot={snapshot} />

      <section className="month-block">
        <h2>סדנה</h2>
        <form className="report-form" onSubmit={makeProposal}>
          <label className="year-label">
            מספר סדנה
            <input
              inputMode="numeric"
              value={form.number}
              placeholder="מהאתר של קופת החולים"
              onChange={(event) => setForm({ ...form, number: event.target.value })}
              onBlur={lookUpWorkshop}
              required
            />
          </label>
          <label className="year-label">
            סוג
            <select value={form.type} disabled={Boolean(existing)} onChange={(event) => setForm({ ...form, type: event.target.value })}>
              {Object.entries(TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label className="year-label">
            יעד
            <input type="number" min="1" max="100" value={form.target} onChange={(event) => setForm({ ...form, target: event.target.value })} required />
          </label>
          <div className="board-actions">
            <button type="submit" className="primary" disabled={busy}>הצעה</button>
          </div>
        </form>
        {existing ? <p className="note">סדנה {existing.number} התחילה כבר: {missingText(existing.total)} ({existing.real} הגעות).</p> : null}
      </section>

      {approved ? (
        <section className="month-block report-approved">
          <h2>סדנה {approved.workshop.number} אושרה <span className="pill pill-green">{approved.workshop.total} טיפולים</span></h2>
          <p className="note">
            {approved.workshop.full
              ? 'סדנה מלאה. הבוט מדווח אותה במצב "דיווח יומי", בלי הפקת חיוב.'
              : 'סדנה חלקית. הבוט מדווח אותה במצב "דיווח יומי", ובחודש הבא ממשיכים למלא אותה.'}
          </p>
          <p className="note">
            הסדנה מחכה לבוט. בבוט בוחרים «מקור הדיווח: studio-arrivals», לוחצים «משיכת סדנאות שמחכות לבוט» ומריצים.
            הבוט מעדכן כאן כל שורה ברגע שהיא נקלטת או נכשלת, בלי קבצים.
          </p>
          <div className="board-actions">
            <button type="button" className="ghost" onClick={() => onDownload(approved.workshop.batches.at(-1), approved.workshop.number)}>
              <DownloadIcon /> קובץ לבוט (גיבוי)
            </button>
          </div>
        </section>
      ) : null}

      {proposal ? (
        <section className="month-block">
          <h2>
            הצעה לסדנה {proposal.number}
            <span className="pill">{proposal.type_label}</span>
            <span className="pill pill-green">{summary.real} אמיתיות</span>
          </h2>
          <div className="summary-row report-summary">
            <div className="stat stat-green"><b>{summary.workshopReal}</b><span>הגעות אמיתיות בסדנה</span></div>
            <div className={summary.full ? 'stat stat-green' : 'stat stat-amber'}>
              <b>{summary.total}</b>
              <span>{summary.full ? `סדנה מלאה (יעד ${proposal.target})` : `חלקית: בלי חיוב, ממשיכים בחודש הבא (יעד ${proposal.target})`}</span>
            </div>
            <div className="stat"><b>{proposal.counts.real_left}</b><span>הגעות מחכות לסדנה הבאה</span></div>
          </div>
          {proposal.warnings.expiring_left ? (
            <p className="report-warning">{proposal.warnings.expiring_left} הגעות על התחייבויות שפגות החודש לא נכנסו. כדאי לדווח עליהן בסדנה נוספת החודש.</p>
          ) : null}
          {summary.problems.map((text) => <p key={text} className="report-warning">{text}</p>)}
          <table className="board-table report-lines">
            <thead>
              <tr>
                <th aria-label="בדיווח" />
                <th>תאריך</th>
                <th>שם</th>
                <th>ת.ז</th>
                <th>התחייבות</th>
                <th>מה</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line) => (
                <tr key={line.key} className={dropped.has(line.key) ? 'line-dropped' : ''}>
                  <td><input type="checkbox" checked={!dropped.has(line.key)} onChange={() => toggle(line.key)} aria-label={`בדיווח: ${line.name} ${line.date}`} /></td>
                  <td>{formatIsoDate(line.date)}</td>
                  <td>{line.name}</td>
                  <td>{line.patient_id}</td>
                  <td>{line.commitment_number}</td>
                  <td>{line.expiring ? 'הגעה · פגה החודש' : 'הגעה'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="board-actions report-approve">
            <button type="button" className="primary" disabled={busy || summary.problems.length > 0} onClick={approve}>אישור הסדנה</button>
            <button type="button" className="ghost" onClick={() => setProposal(null)}>ביטול</button>
          </div>
        </section>
      ) : null}
    </>
  );
}

// Where an approved batch stands with the bot.
function batchState(batch) {
  if (batch.finished_at) return `הסתיים: ${batch.confirmed} נקלטו`;
  if (batch.started_at) return `הבוט מדווח: ${batch.confirmed} נקלטו עד עכשיו`;
  if (batch.result_at) return `${batch.confirmed} נקלטו`;
  return 'מחכה לבוט';
}

function WorkshopsPart({ workshops, onDownload, onCancel }) {
  if (!workshops.length) return <p className="note">עוד לא אושרה סדנה.</p>;
  return (
    <section className="month-block">
      <h2>סדנאות</h2>
      <table className="board-table">
        <thead>
          <tr>
            <th>סדנה</th>
            <th>סוג</th>
            <th>אמיתיות</th>
            <th>סך הכול</th>
            <th>מצב</th>
            <th>אישורים</th>
          </tr>
        </thead>
        <tbody>
          {workshops.map((workshop) => (
            <tr key={workshop.number}>
              <td><b>{workshop.number}</b></td>
              <td>{workshop.type_label}</td>
              <td>{workshop.real}</td>
              <td>{workshop.total}</td>
              <td>
                {workshop.full ? <span className="pill pill-green">מלאה</span> : <span className="pill">חלקית</span>}
              </td>
              <td className="batch-cell">
                {workshop.batches.map((batch) => (
                  <span key={batch.id} className="batch">
                    {formatIsoDate(batch.report_date)} · {batch.real}
                    {' · '}{batchState(batch)}
                    <button type="button" className="ghost small" onClick={() => onDownload(batch, workshop.number)}>קובץ</button>
                    {!batch.result_at && !batch.started_at ? (
                      <button type="button" className="ghost small" onClick={() => onCancel(batch, workshop.number)}>ביטול</button>
                    ) : null}
                  </span>
                ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

// Everything approved for the report, for the manager to review.
function RowsPart({ fail }) {
  const [rows, setRows] = useState(null);

  const load = useCallback(async () => {
    setRows((await api.get('/api/report/rows')).rows);
  }, []);

  useEffect(() => {
    load().catch(fail);
  }, [load, fail]);

  if (!rows) return <p className="note">טוען...</p>;

  return (
    <section className="month-block">
      <h2>מה דווח <span className="pill">{rows.length} הגעות</span></h2>
      {rows.length ? (
        <table className="board-table report-lines">
          <thead>
            <tr><th>סדנה</th><th>שם</th><th>ת.ז</th><th>התחייבות</th><th>תאריך</th><th>מצב</th></tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td>{row.workshop_number}</td>
                <td>{row.patient_name || ''}</td>
                <td>{row.patient_id}</td>
                <td>{row.commitment_number}</td>
                <td>{formatIsoDate(row.date)}</td>
                <td>{row.status === 'confirmed' ? 'נקלט בקופת חולים' : 'אין אישור קליטה'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="note">אין שורות להצגה.</p>}
    </section>
  );
}

function ResultPart({ fail, showToast, onImported }) {
  const fileInput = useRef(null);
  const [result, setResult] = useState(null);
  const [blocked, setBlocked] = useState([]);

  const loadBlocked = useCallback(async () => {
    setBlocked((await api.get('/api/report/blocked')).commitments);
  }, []);

  useEffect(() => {
    loadBlocked().catch(fail);
  }, [loadBlocked, fail]);

  async function upload(file) {
    const body = new FormData();
    body.append('file', file);
    try {
      const data = await api.post('/api/report/bot-result', body);
      setResult(data);
      showToast(`נקלטו ${data.confirmed} תאריכים. נכשלו ${data.failed_real} הגעות`);
      await loadBlocked();
      await onImported();
    } catch (error) {
      fail(error);
    }
  }

  async function unblock(number) {
    try {
      await api.del(`/api/report/blocked/${encodeURIComponent(number)}`);
      await loadBlocked();
    } catch (error) {
      fail(error);
    }
  }

  const cancelled = result?.failures.find((group) => group.group === 'cancelled');

  return (
    <>
      <section className="month-block">
        <h2>הקובץ שהבוט שמר</h2>
        <p className="note">כשהבוט מושך את הסדנה מהמערכת, התוצאה מגיעה לבד ואין צורך בקובץ. רק אם הרצת מקובץ: אחרי שהבוט רץ, מעלים את הקובץ שלו (עם עמודת AutomationStatus). תאריך שנקלט נשמר כמדווח. הגעה שנכשלה חוזרת לרשימת "לא דווחו".</p>
        <div className="board-actions">
          <button type="button" className="primary" onClick={() => fileInput.current?.click()}><UploadIcon /> העלאת קובץ הבוט</button>
        </div>
        <input
          ref={fileInput}
          type="file"
          accept=".xlsx,.xls"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) upload(file);
          }}
        />
      </section>

      {result ? (
        <section className="month-block">
          <h2>
            תוצאה
            <span className="pill pill-green">{result.confirmed} נקלטו</span>
            <span className="pill">{result.failed_real} הגעות חזרו</span>
          </h2>
          {result.pending_rows ? <p className="report-warning">{result.pending_rows} שורות עוד לא רצו בבוט. אחרי שירוצו, מעלים את הקובץ שוב.</p> : null}
          {result.unmatched ? <p className="report-warning">{result.unmatched} תאריכים בקובץ לא נמצאו בסדנאות שמחכות לבוט.</p> : null}
          {result.failures.map((group) => (
            <div key={group.group} className="failure-group">
              <h3>{group.label} <span className="pill">{group.rows.length}</span></h3>
              <table className="board-table">
                <thead>
                  <tr><th>שם</th><th>ת.ז</th><th>התחייבות</th><th>סדנה</th><th>תאריכים</th><th>סיבה</th></tr>
                </thead>
                <tbody>
                  {group.rows.map((row) => (
                    <tr key={`${row.commitment_number}:${row.dates[0]}`}>
                      <td>{row.name}</td>
                      <td>{row.id_number}</td>
                      <td>{row.commitment_number}</td>
                      <td>{row.workshop}</td>
                      <td>{row.dates.length}</td>
                      <td className="reason-cell">{row.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
          {cancelled ? (
            <div className="failure-group">
              <h3>מייל לקופת חולים על ההתחייבויות המבוטלות</h3>
              <textarea className="email-text" readOnly value={cancelledEmailText(cancelled.rows)} rows={Math.min(12, cancelled.rows.length + 4)} />
            </div>
          ) : null}
        </section>
      ) : null}

      {blocked.length ? (
        <section className="month-block">
          <h2>התחייבויות שקופת חולים סירבה <span className="pill">{blocked.length}</span></h2>
          <p className="note">הן לא מוצעות לתוספות. אחרי שתוקנו באתר, משחררים אותן.</p>
          <table className="board-table">
            <thead><tr><th>התחייבות</th><th>שם</th><th>ת.ז</th><th>נפתחה</th><th>למה</th><th aria-label="שחרור" /></tr></thead>
            <tbody>
              {blocked.map((item) => (
                <tr key={item.commitment_number}>
                  <td>{item.commitment_number}</td>
                  <td>{item.patient_name}</td>
                  <td>{item.patient_id}</td>
                  <td>{item.commitment_month}</td>
                  <td>{{ used: 'מנוצלת באתר', cancelled: 'מבוטלת', expired: 'לא בתוקף' }[item.report_block] || item.report_block}</td>
                  <td><button type="button" className="ghost small" onClick={() => unblock(item.commitment_number)}>שחרור</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}
    </>
  );
}

function HolidaysPart({ year, fail, showToast }) {
  const [list, setList] = useState(null);
  const [extra, setExtra] = useState({ date: '', name: '' });

  useEffect(() => {
    api.get(`/api/report/holidays?year=${year}`).then(setList).catch(fail);
  }, [year, fail]);

  async function setDay(date, blocked, name) {
    try {
      setList(await api.put(`/api/report/holidays/${date}`, { blocked, name }));
    } catch (error) {
      fail(error);
    }
  }

  async function approveYear() {
    try {
      setList(await api.post(`/api/report/holidays/${year}/approve`));
      showToast(`רשימת החגים של ${year} אושרה`);
    } catch (error) {
      fail(error);
    }
  }

  if (!list) return <p className="note">טוען...</p>;
  return (
    <section className="month-block">
      <h2>
        חגים וצומות {list.year}
        {list.approved_at ? <span className="pill pill-green">אושרה {formatIsoDate(list.approved_at.slice(0, 10))}</span> : <span className="pill pill-addition">לא אושרה</span>}
      </h2>
      <p className="note">בימים המסומנים לא נופלות תוספות. הרשימה מהלוח העברי: חגים, ערבי חג, חול המועד, צומות ופורים. אפשר לבטל סימון או להוסיף יום.</p>
      <table className="board-table">
        <thead><tr><th aria-label="חסום" /><th>תאריך</th><th>מה</th></tr></thead>
        <tbody>
          {list.days.map((day) => (
            <tr key={day.date} className={day.blocked ? '' : 'line-dropped'}>
              <td><input type="checkbox" checked={day.blocked} onChange={() => setDay(day.date, !day.blocked)} aria-label={`חסום ${day.date}`} /></td>
              <td>{formatIsoDate(day.date)}</td>
              <td>{day.name}{day.source === 'manual' ? ' (הוספתי)' : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <form
        className="report-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!extra.date) return;
          setDay(extra.date, true, extra.name || 'יום מיוחד');
          setExtra({ date: '', name: '' });
        }}
      >
        <label className="year-label">יום נוסף<input type="date" value={extra.date} onChange={(event) => setExtra({ ...extra, date: event.target.value })} /></label>
        <label className="year-label">שם<input value={extra.name} onChange={(event) => setExtra({ ...extra, name: event.target.value })} /></label>
        <div className="board-actions">
          <button type="submit" className="ghost">הוספה</button>
          <button type="button" className="primary" onClick={approveYear}>אישור הרשימה ל-{list.year}</button>
        </div>
      </form>
    </section>
  );
}
