import { useState } from 'react';
import { downloadFile } from '../../api';
import { formatMonthTab } from '../../format';
import { reportCounts, reportSummaryText } from '../../sheet/rows';
import Modal from './Modal';

// Downloads the monthly report in the health fund's format.
export default function ReportDialog({ months, activeMonth, arrivals, accounts, onClose, onError }) {
  const [reportMonth, setReportMonth] = useState(activeMonth);
  const selected = months.includes(reportMonth) ? reportMonth : activeMonth;
  const summary = reportCounts(arrivals, selected);

  async function download(account) {
    try {
      const query = new URLSearchParams({ month: selected });
      if (account) query.set('account', account.id);
      const name = account
        ? `דיווח-קופה-${formatMonthTab(selected)}-${account.name}.xlsx`
        : `דיווח-קופה-${formatMonthTab(selected)}.xlsx`;
      await downloadFile(`/api/export?${query}`, name);
      if (!account || account === accounts.at(-1)) onClose();
    } catch (error) {
      onError(error.message);
    }
  }

  return (
    <Modal label="הורדת דיווח לקופת חולים">
      <h2>הורדת דיווח לקופת חולים</h2>
      <p className="note">קובץ בפורמט הדיווח: שורה לכל התחייבות, עם תאריכי ההגעה של החודש בעמודות Date1 עד Date10. נכללות הגעות שיש להן התחייבות.{accounts?.length ? ' בסטודיו זה יורד קובץ נפרד לכל חשבון, לפי חודש פתיחת ההתחייבות.' : ''}</p>
      <label className="export-choice">
        <span>חודש</span>
        <select value={selected} onChange={(event) => setReportMonth(event.target.value)}>
          {months.map((item) => (
            <option key={item} value={item}>{formatMonthTab(item)}</option>
          ))}
        </select>
      </label>
      <p className="absence-summary">{reportSummaryText(summary)} ייכנסו לקובץ</p>
      <div className="modal-actions">
        {accounts?.length ? accounts.map((account) => (
          <button key={account.id} type="button" className="primary" onClick={() => download(account)}>{account.name}</button>
        )) : (
          <button type="button" className="primary" onClick={() => download()}>הורדה</button>
        )}
        <button type="button" className="ghost" onClick={onClose}>ביטול</button>
      </div>
    </Modal>
  );
}
