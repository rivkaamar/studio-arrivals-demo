// Each studio's own rules, in one place. Adding a studio, or changing how long its
// commitments last, is an edit here, not a new special case in the logic.
//
// commitmentMonths:   how many months a commitment is valid, counting its opening month.
// showLastCommitment: show the opening month of the patient's last commitment on the arrivals sheet.
// workshopReport:     the monthly health-fund report is made here, one workshop at a time.
// stripLeadingZeros:  the bot file sends the id without the zeros the site added.
// accounts:           Studio Gamma reports on two health-fund accounts, by the commitment's opening month.
export const STUDIOS = [
  { id: 'alpha', name: 'סטודיו אלפא', commitmentMonths: 3, showLastCommitment: false, workshopReport: false },
  { id: 'beta', name: 'סטודיו בטא', commitmentMonths: 2, showLastCommitment: true, workshopReport: true },
  {
    id: 'gamma',
    name: 'סטודיו גמא',
    commitmentMonths: 2,
    showLastCommitment: true,
    workshopReport: true,
    stripLeadingZeros: true,
    accounts: [
      { id: 'old', name: 'חשבון ראשי (ישן)', until: '2026-09' },
      { id: 'new', name: 'חשבון ראשי', from: '2026-10' },
    ],
  },
];

export const DEFAULT_COMMITMENT_MONTHS = 3;

export function studioRules(id) {
  return STUDIOS.find((studio) => studio.id === id);
}
