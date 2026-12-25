import { describe, expect, it } from 'vitest';
import { kv } from '../src/core/storage/kv';
import { addCustomer, blankCustomer, getCustomers, logActivity, saveSettings } from '../src/crm/store';
import { fromRecord, importCsv, toRecord } from '../src/crm/record';
import { backupJson, restoreBackup } from '../src/crm/backup';
import { packRecord } from '../src/core/analysis/customExport';
import { draftFollowUp, type FollowUpDraft } from '../src/core/ai/followUp';
import type { ChatMessage } from '../src/core/ai/localEngine';

const NOW = new Date('2026-10-28T15:00:00');

describe('customers and the AI record', () => {
  it('logs activity newest first, and their reply moves them to Contacted', async () => {
    const c = await addCustomer(blankCustomer({ firstName: 'Pat', lastName: 'Sample', phone: '256.555.2964' }));
    expect(c.phone).toBe('(256) 555-2964');
    await logActivity(c.id, { channel: 'TEXT', direction: 'INBOUND', outcome: null, text: 'Is the green one still there?', at: '2026-10-27T10:00:00.000Z' });
    await logActivity(c.id, { channel: 'TEXT', direction: 'OUTBOUND', outcome: null, text: 'It is! Want to see it Saturday?', at: '2026-10-27T11:00:00.000Z' });
    const saved = (await getCustomers())[c.id];
    expect(saved.stage).toBe('contacted');
    expect(saved.activities.map((a) => a.direction)).toEqual(['OUTBOUND', 'INBOUND']);
  });

  it("Claude gets the customer's history, with their words marked as theirs", async () => {
    const c = blankCustomer({
      firstName: 'Pat',
      lastName: 'Sample',
      phone: '(256) 555-2964',
      interest: '2025 Grizzly 700',
      notes: 'Hunts every fall',
      activities: [
        { id: '2', at: '2026-10-27T11:00:00.000Z', channel: 'TEXT', direction: 'OUTBOUND', outcome: null, text: 'Want to see it Saturday?' },
        { id: '1', at: '2026-10-27T10:00:00.000Z', channel: 'TEXT', direction: 'INBOUND', outcome: null, text: 'Is the green one still there?' },
      ],
    });
    const r = toRecord(c, 'Byron Green');
    expect(r.customer.firstName).toBe('Pat');
    expect(r.opportunity.vehicle).toBe('2025 Grizzly 700');
    const seen: ChatMessage[][] = [];
    const draft: FollowUpDraft = { skip: false, skipReason: null, text: 'Pat, the green Grizzly is still here. Does Saturday at 10 work to ride it?', emailSubject: 'The green Grizzly', emailBody: 'Pat,\n\nIt is still here. Does Saturday at 10 work?', why: 'x' };
    await draftFollowUp(r, { name: 'Byron Green', dealership: 'Shoals Outdoor Sports', phone: '' }, async (m) => (seen.push(m), draft), NOW);
    const prompt = seen[0][1].content;
    expect(prompt).toMatch(/Is the green one still there\?/);
    expect(prompt).toMatch(/Hunts every fall/);
    expect(seen[0][0].content).not.toMatch(/eLead/);
  });
});

describe('import', () => {
  it('imports a plain CSV and a Torque list backup with eLead history, skipping phones already here', () => {
    const rec = toRecord(
      blankCustomer({ firstName: 'Chris', lastName: 'Sample', phone: '(256) 555-2199', activities: [{ id: 'a', at: '2026-10-01T10:00:00.000Z', channel: 'TEXT', direction: 'INBOUND', outcome: null, text: 'call me friday' }] }),
      'Byron Green',
    );
    const csv = `Customer,Phone,Vehicle,Notes,Torque Data\nPat Sample,(205) 555-2142,Camry,likes red,\nChris Sample,256-555-2199,,,"${packRecord(rec).replace(/"/g, '""')}"\nDupe,256-555-2964,,,\n`;
    const existing = [blankCustomer({ phone: '(256) 555-2964' })];
    const res = importCsv(csv, 'list.csv', existing);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.customers.map((c) => `${c.firstName} ${c.lastName}`)).toEqual(['Pat Sample', 'Chris Sample']);
    expect(res.duplicates).toBe(1);
    expect(res.withHistory).toBe(1);
    expect(res.customers[1].activities[0]).toMatchObject({ direction: 'INBOUND', text: 'call me friday', imported: true });
    expect(fromRecord(rec).firstName).toBe('Chris');
  });
});

describe('backup', () => {
  it('restores what was backed up', async () => {
    await saveSettings({ name: 'Byron Green' });
    await addCustomer(blankCustomer({ firstName: 'Backed', phone: '(256) 555-2333' }));
    const text = backupJson();
    await kv.set({ customers: {} });
    expect(await restoreBackup(text)).toMatch(/Restored \d+ customers/);
    expect(Object.values(await getCustomers()).some((c) => c.firstName === 'Backed')).toBe(true);
  });

  it('a Torque extension backup brings over what Claude learned, not customers', async () => {
    const before = Object.keys(await getCustomers()).length;
    const msg = await restoreBackup(JSON.stringify({ app: 'Torque', kind: 'backup', data: { styleExamples: [{ at: 'x', kind: 'text', ai: 'a', sent: 'b' }], styleProfile: { text: 'I keep it short.' }, settings: { twilioUrl: 'https://d.x.workers.dev', twilioPassword: 'nope' } } }));
    expect(msg).toMatch(/1 writing examples/);
    expect(Object.keys(await getCustomers()).length).toBe(before);
    const s = (await kv.get('settings')).settings as Record<string, string>;
    expect(JSON.stringify(s)).not.toMatch(/nope|workers\.dev/);
  });
});

describe('changes made at the same moment', () => {
  it('picking a vehicle and logging "Showing…" together keeps both', async () => {
    const { updateCustomer } = await import('../src/crm/store');
    const c = await addCustomer(blankCustomer({ firstName: 'Race', phone: '(256) 555-2444' }));
    const v = { id: 'u1', title: '2008 Azure AZ220', stock: 'U1916', vin: null, price: 12999, image: null, url: null };
    await Promise.all([updateCustomer(c.id, { vehicle: v }), logActivity(c.id, { channel: 'NOTE', direction: 'INTERNAL', outcome: 'Vehicle', text: 'Showing 2008 Azure AZ220' })]);
    const saved = (await getCustomers())[c.id];
    expect(saved.vehicle?.title).toBe('2008 Azure AZ220');
    expect(saved.activities[0].text).toBe('Showing 2008 Azure AZ220');
  });
});
