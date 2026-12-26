import { useEffect, useState } from 'react';
import { api } from '../../api';
import Modal from './Modal';

const TITLES = {
  patients: 'ייבוא מטופלות',
  commitments: 'ייבוא התחייבויות',
  types: 'ייבוא סוג התחייבות מהבוט',
};

const PATHS = {
  patients: '/api/patients/import',
  commitments: '/api/commitments/import',
  types: '/api/commitments/types',
};

function upload(kind, file, apply) {
  const body = new FormData();
  body.append('file', file);
  body.append('apply', apply ? '1' : '0');
  return api.post(PATHS[kind], body);
}

// Same dry-run as the Google Sheets import: the file is read, suspicious rows
// are listed, and nothing is saved until "שמירה".
export default function ImportPreviewDialog({ kind, file, studioName, onClose, onDone, onError }) {
  const [summary, setSummary] = useState(null);
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    let cancelled = false;
    upload(kind, file, false)
      .then((result) => {
        if (cancelled) return;
        setSummary(result);
        setBusy(false);
      })
      .catch((error) => {
        if (cancelled) return;
        onError(error.message);
        onClose();
      });
    return () => {
      cancelled = true;
    };
  }, [kind, file, onClose, onError]);

  async function apply() {
    setBusy(true);
    try {
      const result = await upload(kind, file, true);
      onClose();
      await onDone(result);
    } catch (error) {
      setBusy(false);
      onError(error.message);
    }
  }

  return (
    <Modal label={TITLES[kind]} wide className="import-dialog">
      <h2>{TITLES[kind]} · {studioName}</h2>
      {!summary ? <p className="note">קוראת את הקובץ...</p> : (
        <>
          <p className="note">הקובץ <b dir="auto">{file.name}</b>. שורות חשודות מסומנות לבדיקה, והייבוא לא נעצר בגללן.</p>
          <ul className="import-summary">
            {kind === 'types' ? (
              <li><b>{summary.updated}</b> התחייבויות יקבלו סוג מהקובץ.</li>
            ) : (
              <>
                <li><b>{summary.inserted}</b> שורות חדשות, <b>{summary.updated}</b> יעודכנו.</li>
                {summary.patients_added ? <li><b>{summary.patients_added}</b> מטופלות חדשות ייכנסו מהקובץ.</li> : null}
                <li>הסוג מהקובץ לא נשמר. אחרי השמירה הבוט יסווג לבד מול קופת חולים, והסוג יחזור למערכת.</li>
              </>
            )}
            {summary.errors?.length ? <li><b>{summary.errors.length}</b> שורות לא ייכנסו.</li> : null}
            {summary.warnings?.length ? <li><b>{summary.warnings.length}</b> אזהרות לבדיקה.</li> : null}
          </ul>
          {summary.warnings?.length ? (
            <details className="import-problems" open>
              <summary>שורות לבדיקה: {summary.warnings.length}</summary>
              <ul>
                {summary.warnings.map((item, index) => (
                  <li key={`${item.row}-${index}`}>{item.row ? `שורה ${item.row}: ` : ''}{item.message}</li>
                ))}
              </ul>
            </details>
          ) : null}
          {summary.errors?.length ? (
            <details className="import-problems">
              <summary>שורות שלא ייכנסו: {summary.errors.length}</summary>
              <ul>
                {summary.errors.map((item, index) => (
                  <li key={`${item.row}-${index}`}>שורה {item.row}: {item.message}</li>
                ))}
              </ul>
            </details>
          ) : null}
        </>
      )}
      <div className="modal-actions">
        <button type="button" className="primary" disabled={!summary || busy} onClick={apply}>
          {busy && summary ? 'שומרת...' : 'שמירה'}
        </button>
        <button type="button" className="ghost" disabled={busy && Boolean(summary)} onClick={onClose}>ביטול</button>
      </div>
    </Modal>
  );
}
