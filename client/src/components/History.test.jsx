import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import History from './History';

vi.mock('../api', () => ({
  api: {
    get: vi.fn(async () => ({
      months: ['2026-11'],
      workshops: ['20901'],
      rows: [
        {
          key: 'arrival:1', kind: 'real', kind_label: 'הגעה', date: '2026-11-02', month: '2026-11',
          patient_name: 'רונית אברהם', id_number: '012345678', patient_id: '012345678', phone: '050-1112233',
          commitment_number: 'C-1001', workshop_number: '20901', treatment_type: 'dietitian',
          treatment_label: 'דיאטנית', status: 'ok', status_label: 'תקין',
          report_status: '', report_status_label: 'לא דווח', correction: '', visit_number: 1,
          editable: true, in_sheet: true, arrival_id: 1,
        },
        {
          key: 'arrival:3', kind: 'real', kind_label: 'הגעה', date: '2026-11-04', month: '2026-11',
          patient_name: 'אסנת אור', id_number: '311111111', patient_id: '311111111', phone: '',
          commitment_number: 'W-OLD', workshop_number: '20901', treatment_type: 'dietitian',
          treatment_label: 'דיאטנית', status: 'ok', status_label: 'תקין',
          report_status: 'confirmed', report_status_label: 'נקלט בקופת חולים', correction: '', visit_number: 2,
          editable: true, in_sheet: true, arrival_id: 3,
        },
      ],
    })),
    put: vi.fn(),
    del: vi.fn(),
    post: vi.fn(),
  },
  downloadFile: vi.fn(),
}));

test('history is a sheet with column letters, filters and row actions', async () => {
  render(
    <History
      studioId="beta"
      studioName="סטודיו בטא"
      patients={[{ id_number: '012345678', name: 'רונית אברהם' }]}
      workshopReport
      version={1}
      showToast={vi.fn()}
      askConfirm={vi.fn()}
      onChanged={vi.fn()}
    />,
  );

  await waitFor(() => expect(screen.getByRole('grid', { name: 'גיליון היסטוריה' })).toBeInTheDocument());
  expect(screen.getByLabelText('שורת הנוסחה')).toBeInTheDocument();
  expect(screen.getByText('A')).toBeInTheDocument();
  expect(screen.getByText('רונית אברהם')).toBeInTheDocument();
  expect(screen.getByText('אסנת אור')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'הורדת הרשימה' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'עריכה' })).toBeInTheDocument();

  await userEvent.click(screen.getByText('רונית אברהם'));
  expect(screen.getByRole('button', { name: 'מחיקה' })).toBeInTheDocument();

  await userEvent.type(screen.getByLabelText('חיפוש'), 'אסנת');
  expect(screen.queryByText('רונית אברהם')).not.toBeInTheDocument();
  expect(screen.getByText('אסנת אור')).toBeInTheDocument();

  await userEvent.clear(screen.getByLabelText('חיפוש'));
  await userEvent.click(screen.getByRole('button', { name: 'סינון' }));
  await userEvent.click(screen.getByRole('button', { name: 'סינון שם' }));
  await userEvent.click(screen.getByLabelText('אסנת אור'));
  await userEvent.click(screen.getByRole('button', { name: 'אישור' }));
  expect(screen.queryByText('אסנת אור')).not.toBeInTheDocument();
  expect(screen.getByText('רונית אברהם')).toBeInTheDocument();
  const rowheads = [...document.querySelectorAll('td.rowhead')].map((cell) => cell.textContent);
  expect(rowheads).toContain('2');
  expect(rowheads).not.toContain('1');
});
