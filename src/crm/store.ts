import { useEffect, useState } from 'react';
import { kv } from '../core/storage/kv';
import { normalizeUsPhone } from '../core/analysis/phone';
import { atLeast, autoStage } from './stage';
import { nextRepeat, tasksForStage } from './cadence';
import { afterActivity, autoStop } from './sequence';
import { DEFAULT_SETTINGS, DEFAULT_SIGNATURE, type Activity, type Customer, type Settings, type Stage, type Task, normalizeStage } from './types';

/**
 * Your CRM data, on this computer only (IndexedDB through kv). Nothing here
 * is sent anywhere; Claude only sees one customer at a time, when you ask
 * for a draft.
 */
const CUSTOMERS = 'customers';
const SETTINGS = 'settings';

export type CustomerMap = Record<string, Customer>;

const now = () => new Date().toISOString();
export const newId = () => crypto.randomUUID();

export async function getCustomers(): Promise<CustomerMap> {
  const m = ((await kv.get(CUSTOMERS))[CUSTOMERS] as CustomerMap | undefined) ?? {};
  for (const c of Object.values(m)) {
    const s = normalizeStage(c.stage);
    if (s !== c.stage) c.stage = s;
  }
  return m;
}

export async function getCustomer(id: string): Promise<Customer | null> {
  return (await getCustomers())[id] ?? null;
}

/**
 * Every change to customers runs one at a time: two changes made at once
 * (pick a vehicle + log "Showing…") would otherwise each start from the same
 * copy and the second would undo the first.
 */
let queue: Promise<unknown> = Promise.resolve();
export function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn);
  queue = run.catch(() => undefined);
  return run;
}

async function saveAll(m: CustomerMap) {
  await kv.set({ [CUSTOMERS]: m });
}

export function blankCustomer(patch: Partial<Customer> = {}): Customer {
  const t = now();
  return {
    id: newId(),
    firstName: '',
    lastName: '',
    phone: '',
    altPhone: '',
    email: '',
    address: '',
    source: '',
    stage: 'new',
    interest: '',
    vehicle: null,
    trade: '',
    notes: '',
    doNotText: false,
    doNotContact: false,
    createdAt: t,
    updatedAt: t,
    activities: [],
    tasks: [],
    ...patch,
  };
}

/** "(256) 555-2964" when it's a real US number, otherwise what was typed. */
export function formatPhone(raw: string): string {
  const n = normalizeUsPhone(raw);
  return n.ok ? n.display : raw.trim();
}

export function addCustomer(c: Customer): Promise<Customer> {
  return serial(async () => {
    const m = await getCustomers();
    const saved = { ...c, phone: formatPhone(c.phone), altPhone: c.altPhone ? formatPhone(c.altPhone) : '' };
    m[saved.id] = saved;
    await saveAll(m);
    return saved;
  });
}

export function addCustomers(list: Customer[]): Promise<void> {
  return serial(async () => {
    const m = await getCustomers();
    for (const c of list) m[c.id] = c;
    await saveAll(m);
  });
}

/** An import: new customers plus fields filled in on existing ones, saved in one go. */
export function importCustomers(add: Customer[], update: { id: string; patch: Partial<Customer> }[]): Promise<void> {
  return serial(async () => {
    const m = await getCustomers();
    for (const c of add) m[c.id] = c;
    const t = now();
    for (const u of update) if (m[u.id]) m[u.id] = { ...m[u.id], ...u.patch, updatedAt: t };
    await saveAll(m);
  });
}

export function updateCustomer(id: string, patch: Partial<Customer> | ((c: Customer) => Partial<Customer>)): Promise<void> {
  return serial(async () => {
    const m = await getCustomers();
    const c = m[id];
    if (!c) return;
    const p = typeof patch === 'function' ? patch(c) : patch;
    const next = { ...c, ...p, updatedAt: now() };
    m[id] = { ...next, ...autoStop(next) };
    await saveAll(m);
  });
}

export function deleteCustomer(id: string): Promise<void> {
  return serial(async () => {
    const m = await getCustomers();
    delete m[id];
    await saveAll(m);
  });
}

/** Delete many customers in one save (Customers → Delete…). */
export function deleteCustomers(ids: string[]): Promise<void> {
  return serial(async () => {
    const m = await getCustomers();
    for (const id of ids) delete m[id];
    await saveAll(m);
  });
}

/** Moving to Appointment / Showed / Sold etc. is logged on the timeline. */
export async function setStage(id: string, stage: Stage, label: string): Promise<void> {
  await updateCustomer(id, (c) => {
    if (c.stage === stage) return {};
    // Long-term and Sold follow-up bring their own email schedule (cadence.ts).
    const tasks = tasksForStage(c, c.stage, stage);
    return { stage, ...(tasks ? { tasks } : {}), activities: [activity({ channel: 'NOTE', direction: 'INTERNAL', outcome: 'Stage', text: `Moved to ${label}` }), ...c.activities] };
  });
}

export function activity(a: Omit<Activity, 'id' | 'at'> & { at?: string; id?: string }): Activity {
  return { ...a, id: a.id ?? newId(), at: a.at ?? now() };
}

/** The stage change a new activity calls for, as a patch. */
export function stagePatch(c: Customer, entry: Activity): Partial<Customer> {
  const next = autoStage(c, entry);
  return next ? { stage: next } : {};
}

export async function logActivity(id: string, a: Omit<Activity, 'id' | 'at'> & { at?: string; id?: string }): Promise<void> {
  const entry = activity(a);
  await updateCustomer(id, (c) => c.activities.some((x) => x.id === entry.id) ? {} : ({
    activities: [entry, ...c.activities].sort((x, y) => y.at.localeCompare(x.at)),
    // New lead -> Attempted -> Contacted -> Hot, from what happened (see stage.ts).
    ...stagePatch(c, entry),
    // Start / advance / stop the automatic follow-up emails; a reply adds "Reply to them".
    ...afterActivity(c, entry),
  }));
}

export async function deleteActivity(id: string, activityId: string): Promise<void> {
  await updateCustomer(id, (c) => ({ activities: c.activities.filter((a) => a.id !== activityId) }));
}

/** Where setting an appointment moves a customer (nothing if they're already there or past it). */
export function apptStage(c: Pick<Customer, 'stage' | 'pipeline'>): { stage?: Stage } {
  const to: Stage = c.pipeline === 'kenect' ? 'apptset' : 'hot';
  return atLeast(c.stage, to) ? { stage: to } : {};
}

export async function addTask(id: string, t: Omit<Task, 'id' | 'done'>): Promise<void> {
  await updateCustomer(id, (c) => ({
    tasks: [...c.tasks, { ...t, id: newId(), done: false }],
    // An appointment on the calendar: Kenect customers go to Appointment set, everyone else to Hot.
    ...(t.kind === 'appointment' ? apptStage(c) : {}),
  }));
}

export async function updateTask(id: string, taskId: string, patch: Partial<Task>): Promise<void> {
  await updateCustomer(id, (c) => {
    const old = c.tasks.find((t) => t.id === taskId);
    const tasks = c.tasks.map((t) => (t.id === taskId ? { ...t, ...patch } : t));
    // Checking off a monthly / every-3-months follow-up schedules the next one.
    const next = old && !old.done && patch.done ? nextRepeat(old) : null;
    return { tasks: next ? [...tasks, next] : tasks };
  });
}

export async function deleteTask(id: string, taskId: string): Promise<void> {
  await updateCustomer(id, (c) => ({ tasks: c.tasks.filter((t) => t.id !== taskId) }));
}

/** Signatures the CRM used to add by default (Outlook adds yours, so a saved copy of either is dropped). */
const OLD_DEFAULT_SIGNATURE = 'Byron Green\nShoals Outdoor Sports\n(256) 762-0959\nbyrong@shoalsoutdoorsports.com';

export async function getSettings(): Promise<Settings> {
  const saved = (await kv.get(SETTINGS))[SETTINGS] as Partial<Settings> | undefined;
  const s: Settings = { ...DEFAULT_SETTINGS, ...saved };
  // Settings saved at the last store: everything about the store starts over (your name, phone and how you work stay).
  if (saved?.dealership === 'Shoals Outdoor Sports') {
    const { dealership, location, sells, email, inventoryLocation } = DEFAULT_SETTINGS;
    Object.assign(s, { dealership, location, sells, email, inventoryLocation });
  }
  // No signature from Torque: Outlook adds yours. The ones Torque used to add are dropped.
  if (s.signature === OLD_DEFAULT_SIGNATURE || s.signature.trim() === DEFAULT_SIGNATURE) return { ...s, signature: '' };
  return s;
}

export async function saveSettings(patch: Partial<Settings>): Promise<void> {
  await kv.set({ [SETTINGS]: { ...(await getSettings()), ...patch } });
}

/** Re-render when any of these stored keys change. */
export function useStored<T>(keys: string[], read: () => Promise<T>, initial: T): T {
  const [v, setV] = useState<T>(initial);
  useEffect(() => {
    let live = true;
    const load = () => void read().then((x) => live && setV(x));
    load();
    const off = kv.onChange((changed) => changed.some((k) => keys.includes(k)) && load());
    return () => {
      live = false;
      off();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return v;
}

export const useCustomers = () => useStored([CUSTOMERS], getCustomers, {});
export const useSettings = () => useStored([SETTINGS], getSettings, DEFAULT_SETTINGS);
export const useStoredKey = <T,>(key: string, fallback: T) => useStored([key], async () => ((await kv.get(key))[key] as T | undefined) ?? fallback, fallback);

/** Their name; for a business contact with no person's name, the business. */
export const fullName = (c: Pick<Customer, 'firstName' | 'lastName'> & { company?: string }) => `${c.firstName} ${c.lastName}`.trim() || c.company?.trim() || 'No name';

/** Last time you reached out (text, call, email, visit), if ever. */
export function lastContact(c: Customer): string | null {
  return c.activities.find((a) => a.direction === 'OUTBOUND' || a.channel === 'APPOINTMENT')?.at ?? null;
}

export function lastCustomerMessage(c: Customer): Activity | null {
  return c.activities.find((a) => a.direction === 'INBOUND') ?? null;
}

export const openTasks = (c: Customer) => c.tasks.filter((t) => !t.done).sort((a, b) => a.dueAt.localeCompare(b.dueAt));
