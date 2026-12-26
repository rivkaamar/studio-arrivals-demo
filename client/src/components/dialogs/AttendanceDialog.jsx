import { useState } from 'react';
import { api, downloadFile } from '../../api';
import { monthStartDisplay, parseDateInput, parseMonthInput, todayDisplay } from '../../format';
import { absenceMissingPhone, absenceWomenLabel } from '../../sheet/rows';
import { DateField } from '../DatePicker';
import Modal from './Modal';

const LISTS = {
  absent: {
    path: '/api/absentees',
    title: 'נעדרות',
    note: 'התחייבויות שנפתחו בחודש שנבחר, בלי שום הגעה בין שני התאריכים.',
    fromLabel: 'לא הגיעו מתאריך',
    empty: 'אין נעדרות בטווח הזה.',
  },
  arrived: {
    path: '/api/attendees',
    title: 'הגיעו',
    note: 'התחייבויות שנפתחו בחודש שנבחר, עם הגעה אחת לפחות בין שני התאריכים. להן כן לפתוח התחייבות חדשה. ברשימה גם מי שהגיעה ואין לה התחייבות שנפתחה באותו חודש.',
    fromLabel: 'הגיעו מתאריך',
    empty: 'אף אחת לא הגיעה בטווח הזה.',
  },
};

// Commitments opened in a month, by whether the woman arrived between two dates:
// kind is absent (no arrival) or arrived (at least one).
// lastMonth keeps the opening month typed last time, while the sheet stays open.
export default function AttendanceDialog({ kind, lastMonth, onMonthChange, onClose, onError }) {
  const list = LISTS[kind];
  const [month, setMonth] = useState(lastMonth);
  const [from, setFrom] = useState(() => monthStartDisplay(lastMonth));
  const [to, setTo] = useState(() => todayDisplay());
  const [rows, setRows] = useState(null);

  function changeMonth(value) {
    setMonth(value);
    onMonthChange(value);
    const start = monthStartDisplay(value);
    if (start) setFrom(start);
  }

  function params() {
    const opened = parseMonthInput(month);
    const fromDate = parseDateInput(from);
    const toDate = parseDateInput(to);
    if (!opened || !fromDate || !toDate) {
      onError('צריך חודש פתיחה ושני תאריכים. לדוגמה 11/2026, 21/11/2026 ו-30/11/2026');
      return null;
    }
    if (fromDate > toDate) {
      onError('תאריך ההתחלה מאוחר מתאריך הסיום');
      return null;
    }
    return `month=${opened}&from=${fromDate}&to=${toDate}`;
  }

  async function search() {
    const query = params();
    if (!query) return;
    try {
      const data = await api.get(`${list.path}?${query}`);
      setRows(data.rows);
    } catch (error) {
      onError(error.message);
    }
  }

  async function download() {
    const query = params();
    if (!query) return;
    try {
      await downloadFile(`${list.path}/export?${query}`, `${list.title}-${parseMonthInput(month)}.xlsx`);
    } catch (error) {
      onError(error.message);
    }
  }

  return (
    <Modal label={list.title} wide onBackdrop={onClose}>
      <h2>{list.title}</h2>
      <p className="note">{list.note}</p>
      <div className="absence-fields">
        <DateField label="חודש פתיחת ההתחייבויות" value={month} onChange={changeMonth} placeholder="11/2026" mode="month" />
        <DateField label={list.fromLabel} value={from} onChange={setFrom} placeholder="01/11/2026" />
        <DateField label="עד תאריך" value={to} onChange={setTo} placeholder="01/12/2026" />
      </div>
      <div className="modal-actions">
        <button type="button" className="primary" onClick={search}>הצג</button>
        <button type="button" className="ghost" onClick={download}>הורדת אקסל</button>
        <button type="button" className="ghost" onClick={onClose}>סגירה</button>
      </div>
      {rows ? (
        <>
          <p className="absence-summary">
            {absenceWomenLabel(rows)}
            {absenceMissingPhone(rows) ? <span className="missing"> · {absenceMissingPhone(rows)}</span> : null}
          </p>
          {rows.length ? (
            <table className="absence-table">
              <thead>
                <tr>
                  <th>שם</th>
                  <th>ת.ז</th>
                  <th>טלפון</th>
                  <th>מספר התחייבות</th>
                  <th>סוג</th>
                  {kind === 'arrived' ? <th>הגעות בטווח</th> : null}
                  <th>כמה הגעות השתמשו</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const missingPhone = !String(row.phone || '').trim();
                  return (
                    <tr key={`${row.id_number}-${row.commitment_number || 'none'}`} className={missingPhone ? 'no-phone' : undefined}>
                      <td>{row.name}</td>
                      <td>{row.id_number}</td>
                      <td className={missingPhone ? 'no-phone' : undefined}>{missingPhone ? 'אין טלפון' : row.phone}</td>
                      <td>{row.commitment_number || '—'}</td>
                      <td>{row.type_label}</td>
                      {kind === 'arrived' ? <td>{row.arrivals_in_range}</td> : null}
                      <td>{row.used}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <p className="note">{list.empty}</p>
          )}
        </>
      ) : null}
    </Modal>
  );
}
