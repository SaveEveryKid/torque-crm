import type { ActivityChannel, ActivityDirection } from '../core/types/schema';

/** Where a customer is in the deal. */
export type Stage = 'new' | 'attempted' | 'contacted' | 'hot' | 'apptset' | 'working' | 'longterm' | 'sold' | 'soldfollow' | 'lost';

/**
 * New lead: nothing sent yet. Attempted: you've reached out, they haven't answered.
 * Contacted: they responded. Hot: more than one back-and-forth (or an appointment or visit).
 * Appointment set: an appointment is on the calendar (the Kenect board; setting one moves them here).
 * Working deal, Sold and Lost are set by you.
 * Long-term follow-up: not buying now but said to keep them in mind; one email on the 15th of every month.
 * Sold follow-up: a customer who bought; a referral follow-up chain that never ends (see cadence.ts).
 */
export const STAGES: { id: Stage; label: string }[] = [
  { id: 'new', label: 'New lead' },
  { id: 'attempted', label: 'Attempted' },
  { id: 'contacted', label: 'Contacted' },
  { id: 'hot', label: 'Hot' },
  { id: 'apptset', label: 'Appointment set' },
  { id: 'working', label: 'Working deal' },
  { id: 'longterm', label: 'Long-term follow-up' },
  { id: 'sold', label: 'Sold' },
  { id: 'soldfollow', label: 'Sold follow-up' },
  { id: 'lost', label: 'Lost' },
];
export const STAGE_LABEL = Object.fromEntries(STAGES.map((s) => [s.id, s.label])) as Record<Stage, string>;
export const OPEN_STAGES: Stage[] = ['new', 'attempted', 'contacted', 'hot', 'apptset', 'working'];

/** Stages saved before Attempted and Hot existed: Appointment and Showed are now Hot. */
export function normalizeStage(s: string | undefined | null): Stage {
  if (s === 'appointment' || s === 'showed') return 'hot';
  return (STAGES.some((x) => x.id === s) ? s : 'new') as Stage;
}

/**
 * Which follow-up track a customer is on. Email: the commercial email outreach.
 * Kenect: past buyers from Kenect, re-engaged with a few light check-in texts.
 * Sports orgs / Farmers: prospect lists kept on their own boards, worked like email outreach.
 * Both use the same stages and move the same way; the Pipeline page shows one at a time.
 */
export type Pipeline = 'email' | 'kenect' | 'sports' | 'farmers';
export const PIPELINES: { id: Pipeline; label: string }[] = [
  { id: 'email', label: 'Email outreach' },
  { id: 'kenect', label: 'Kenect' },
  { id: 'sports', label: 'Sports orgs' },
  { id: 'farmers', label: 'Farmers' },
];
export const pipelineOf = (c: { pipeline?: Pipeline | null }): Pipeline => (c.pipeline === 'kenect' || c.pipeline === 'sports' || c.pipeline === 'farmers' ? c.pipeline : 'email');

/** A unit from the dealer's inventory, attached to a customer. */
export interface VehicleRef {
  id: string;
  title: string;
  stock: string | null;
  vin: string | null;
  price: number | null;
  image: string | null;
  url: string | null;
}

/** One thing that happened: a text, call, email, visit or note. Newest first on the customer. */
export interface Activity {
  id: string;
  at: string;
  channel: ActivityChannel;
  direction: ActivityDirection;
  /** e.g. "Left voicemail", "Appointment set". */
  outcome: string | null;
  text: string;
  /** Came from an import (eLead history) rather than typed here. */
  imported?: boolean;
}

export type TaskKind = 'call' | 'text' | 'email' | 'appointment' | 'todo';

export const TASK_LABEL: Record<TaskKind, string> = {
  call: 'Call',
  text: 'Text',
  email: 'Email',
  appointment: 'Appointment',
  todo: 'To-do',
};

export interface Task {
  id: string;
  kind: TaskKind;
  dueAt: string;
  title: string;
  done: boolean;
  doneAt?: string | null;
  /** Appointments: did they show? */
  result?: 'showed' | 'no_show' | null;
  /** Scheduled automatically: follow-up email #2, #3 or #4 after the first email. */
  seq?: 2 | 3 | 4;
  /** Long-term follow-up (the 15th of each month) or Sold follow-up (every 3 months): checking it off schedules the next one. */
  repeat?: 'monthly15' | 'quarterly';
  /** They wrote back: answer them. */
  reply?: boolean;
}

export interface Customer {
  id: string;
  firstName: string;
  lastName: string;
  /** Business they're with (commercial and fleet customers). */
  company?: string;
  /** Their job title there. */
  title?: string;
  phone: string;
  altPhone: string;
  email: string;
  address: string;
  source: string;
  /** Follow-up track (missing = Email). */
  pipeline?: Pipeline;
  stage: Stage;
  /** What they're shopping for, in words ("2024 Grizzly 700, green"). */
  interest: string;
  /** A specific unit from inventory. */
  vehicle: VehicleRef | null;
  trade: string;
  notes: string;
  doNotText: boolean;
  doNotContact: boolean;
  /** An email to them bounced (Outlook): the address doesn't work. */
  emailBounced?: boolean;
  /** The desk interview: what they'll use it for (Find the right unit). */
  needs?: { use: string; tags: string[]; riders: string; budget: string } | null;
  /** The 3 units Claude suggested from inventory. */
  match?: { at: string; summary: string; picks: { v: VehicleRef; reason: string; inStock: number }[] } | null;
  /** Automatic follow-up emails after the first one (started when it's sent, stopped once you make contact). */
  sequence?: { startedAt: string; stoppedAt?: string | null; reason?: string | null } | null;
  /** When you last looked at their texts (for "unread"). */
  textsReadAt?: string | null;
  createdAt: string;
  updatedAt: string;
  activities: Activity[];
  tasks: Task[];
}

export interface Settings {
  name: string;
  dealership: string;
  /** Where the store is (Claude never places it anywhere else). */
  location: string;
  /** What you sell, in plain words (Claude uses it so drafts don't sound like a car lot). */
  sells: string;
  phone: string;
  /** Your work email (Outlook). */
  email: string;
  /** Where the Email buttons open a new message. */
  emailApp: 'outlook-app' | 'outlook-web';
  /** Added to the end of emails opened in Outlook. Blank (the default): Outlook adds yours. */
  signature: string;
  /** You've set the signature yourself (so the default isn't put back). */
  signatureSet?: boolean;
  /** Claude writes a text with each follow-up too (off: emails only). */
  draftTexts: boolean;
  claudeQuality: 'fast' | 'better';
  voicemail: 'connect' | 'hangup';
  dialDelaySeconds: number;
  /** Days without contact before an open customer shows on "Needs follow-up". */
  followUpDays: number;
  inventoryPage: string;
  /** Only this store's inventory (the site's DealershipName), '' = every store. */
  inventoryLocation: string;
  /** Inventory: every unit, only ones not on Facebook Marketplace yet, or only listed ones. */
  inventoryFacebook?: 'all' | 'not' | 'listed';
  /** The same for OfferUp. */
  inventoryOfferUp?: 'all' | 'not' | 'listed';
  /** Inventory: the same for eBay Motors. */
  inventoryEbay?: 'all' | 'not' | 'listed';
}

/**
 * The signature Torque used to add to every email. Not any more: Outlook adds
 * Byron's own, so a saved copy of this is treated as blank.
 */
export const DEFAULT_SIGNATURE = [
  'Byron Green',
  '',
  'Sales Consultant-Florence',
  '',
  '3516 Florence Blvd',
  'Florence, AL  35634',
  '',
  '256.389.8150  Ext. 314',
  '256.263.4614 Fax',
  '',
  'www.shoalsoutdoorsports.com',
].join('\n');

export const DEFAULT_SETTINGS: Settings = {
  name: 'Byron Green',
  dealership: 'Shoals Outdoor Sports',
  location: 'Florence, Alabama (the Shoals)',
  sells: 'powersports and outdoor equipment: ATVs, side-by-sides (UTVs), boats and outboard motors, trailers and riding mowers',
  phone: '(256) 762-0959',
  email: 'byrong@shoalsoutdoorsports.com',
  emailApp: 'outlook-app',
  draftTexts: false,
  signature: '',
  claudeQuality: 'fast',
  voicemail: 'connect',
  dialDelaySeconds: 5,
  followUpDays: 2,
  inventoryPage: '/Inventory/All-Inventory-In-Stock',
  inventoryLocation: 'Shoals Outdoor Sports - Florence',
};
