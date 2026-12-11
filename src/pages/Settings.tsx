import { useEffect, useRef, useState } from 'react';
import { kv, logout, type SyncState } from '../core/storage/kv';
import { dialerAddress, dialerProvider, loadStatus, setViaKenect, smsSetup, viaKenect } from '../crm/server';
import { approvePending, editProfileText, rejectPending, type StyleProfile, EMPTY_PROFILE } from '../core/storage/styleProfile';
import { aiReady, maybeProposeProfile } from '../crm/ai';
import { backupFileName, backupJson, download, restoreBackup } from '../crm/backup';
import { saveSettings, useSettings, useStoredKey } from '../crm/store';
import type { Settings } from '../crm/types';
import { openCompose } from '../crm/email';
import { copy, Icon } from '../ui/kit';
import { InstagramSetup } from '../ui/InstagramSetup';

export function SettingsPage() {
  const settings = useSettings();
  return (
    <div className="page" style={{ maxWidth: 820 }}>
      <div className="page-head">
        <div>
          <h1>Settings</h1>
          <p>Changes save as you type.</p>
        </div>
      </div>
      <Profile s={settings} />
      <EmailSetup s={settings} />
      <DialerSetup s={settings} />
      <Texting />
      <InstagramSetup />
      <Learning s={settings} />
      <Backup />
      <Account />
    </div>
  );
}

function Text({ label, k, s, type = 'text', placeholder }: { label: string; k: keyof Settings; s: Settings; type?: string; placeholder?: string }) {
  const [v, setV] = useState(String(s[k] ?? ''));
  useEffect(() => setV(String(s[k] ?? '')), [s, k]);
  return (
    <label className="field">
      {label}
      <input
        type={type}
        value={v}
        placeholder={placeholder}
        onChange={(e) => setV(e.target.value)}
        onBlur={() => void saveSettings({ [k]: type === 'number' ? Number(v) || 0 : v.trim() } as Partial<Settings>)}
      />
    </label>
  );
}

function Profile({ s }: { s: Settings }) {
  return (
    <section className="card card-pad stack">
      <h2>You</h2>
      <div className="form-grid">
        <Text label="Your name" k="name" s={s} />
        <Text label="Dealership" k="dealership" s={s} />
        <Text label="Where the store is (Claude never says anywhere else)" k="location" s={s} placeholder="Florence, Alabama (the Shoals)" />
        <div className="full">
          <Text label="What you sell (Claude uses this)" k="sells" s={s} placeholder="ATVs, side-by-sides, boats…" />
        </div>
        <Text label="Follow up after (days without contact)" k="followUpDays" s={s} type="number" />
        <Text label="Dealer inventory page" k="inventoryPage" s={s} placeholder="/Inventory/All-Inventory-In-Stock" />
      </div>
    </section>
  );
}

function EmailSetup({ s }: { s: Settings }) {
  return (
    <section className="card card-pad stack">
      <h2>Email</h2>
      <p className="soft small">
        The Email buttons open a new message in Outlook, already filled in, and save it to the customer's timeline. You press Send in Outlook.
      </p>
      <div className="form-grid">
        <Text label="Your email" k="email" s={s} type="email" placeholder="you@dealership.com" />
        <Text label="Your phone" k="phone" s={s} type="tel" placeholder="(256) 555-1234" />
        <label className="field">
          Open emails in
          <select value={s.emailApp} onChange={(e) => void saveSettings({ emailApp: e.target.value as Settings['emailApp'] })}>
            <option value="outlook-app">Outlook app on this computer</option>
            <option value="outlook-web">Outlook on the web (Microsoft 365)</option>
          </select>
        </label>
      </div>
      <p className="muted small">
        {s.emailApp === 'outlook-app'
          ? 'Uses your computer’s default email app: in Windows, Settings → Apps → Default apps, search “MAILTO” and pick Outlook.'
          : `Opens outlook.office.com in a new tab; sign in there with ${s.email || 'your work email'} once.`}
      </p>
      <Signature s={s} />
      <label className="check">
        <input type="checkbox" checked={!!s.draftTexts} onChange={(e) => void saveSettings({ draftTexts: e.target.checked })} /> Claude also writes a text with each follow-up
        (never for business customers)
      </label>
      <div>
        <button className="btn sm" disabled={!s.email} onClick={() => openCompose({ to: s.email, subject: 'Torque CRM test', body: 'If this opened in Outlook, email is set up.' }, s)}>
          <Icon name="mail" size={14} /> Send yourself a test
        </button>
      </div>
    </section>
  );
}

function Signature({ s }: { s: Settings }) {
  const [v, setV] = useState(s.signature ?? '');
  useEffect(() => setV(s.signature ?? ''), [s.signature]);
  return (
    <label className="field">
      Extra signature (leave blank: Outlook adds yours automatically)
      <textarea rows={4} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => void saveSettings({ signature: v.trim(), signatureSet: true })} />
    </label>
  );
}

function DialerSetup({ s }: { s: Settings }) {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [, setChecked] = useState(0);
  // Secrets added on Cloudflare since this page opened show up without a reload.
  useEffect(() => void loadStatus().then(() => setChecked((n) => n + 1)), []);
  const test = async () => {
    setBusy(true);
    setMsg(null);
    const p = dialerProvider();
    try {
      const { callerId } = await p.ping();
      let claude = '';
      try {
        await p.pingDrafts();
        claude = ' Claude is ready.';
      } catch (e) {
        claude = ` Claude isn't set up yet: ${(e as Error).message}`;
      }
      setMsg({ ok: true, text: `Connected. Calls will show ${callerId}.${claude}` });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="card card-pad stack">
      <h2>Dialer and Claude</h2>
      <p className="soft small">
        Your Torque dialer (the Cloudflare Worker) places calls through SignalWire and asks Claude for drafts. Its address and password are set on Cloudflare (DIALER_URL and DIALER_PASSWORD
        in the Torque CRM project's settings), so the password never reaches this browser.
      </p>
      {aiReady() ? (
        <p className="success">Dialer set up: {dialerAddress()}</p>
      ) : (
        <p className="notice">Not set up yet. In Cloudflare → Workers &amp; Pages → torque-crm → Settings → Variables and Secrets, add DIALER_URL and DIALER_PASSWORD, then redeploy.</p>
      )}
      <div className="form-grid">
        <label className="field">
          Claude
          <select value={s.claudeQuality} onChange={(e) => void saveSettings({ claudeQuality: e.target.value as Settings['claudeQuality'] })}>
            <option value="fast">Fast (Haiku)</option>
            <option value="better">Best writing (Sonnet)</option>
          </select>
        </label>
        <label className="field">
          Voicemail
          <select value={s.voicemail} onChange={(e) => void saveSettings({ voicemail: e.target.value as Settings['voicemail'] })}>
            <option value="connect">Connect me — I'll leave a message</option>
            <option value="hangup">Hang up and move on</option>
          </select>
        </label>
        <Text label="Seconds between calls" k="dialDelaySeconds" s={s} type="number" />
      </div>
      <div className="row">
        <button className="btn" disabled={busy || !aiReady()} onClick={() => void test()}>
          {busy ? 'Testing…' : 'Test connection'}
        </button>
      </div>
      {msg && <p className={msg.ok ? 'success' : 'error'}>{msg.text}</p>}
    </section>
  );
}

function Texting() {
  const [, setChecked] = useState(0);
  const [kenect, setKenect] = useState(viaKenect());
  const [copied, setCopied] = useState(false);
  useEffect(() => void loadStatus().then(() => setChecked((n) => n + 1)), []);
  const t = smsSetup();
  const [checking, setChecking] = useState(false);
  const [report, setReport] = useState<{ via?: string; login: string; space: string; projectIdStart: string; tokenLength: number; tokenStart: string; from: string | null; notes: string[] } | null>(null);
  const check = async () => {
    setChecking(true);
    try {
      const res = await fetch('/api/sms/check', { credentials: 'same-origin' });
      setReport(await res.json());
    } finally {
      setChecking(false);
    }
  };
  return (
    <section className="card card-pad stack">
      <h2>Texting</h2>
      <label className="check">
        <input
          type="checkbox"
          checked={kenect}
          onChange={(e) => {
            setViaKenect(e.target.checked);
            setKenect(e.target.checked);
          }}
        />{' '}
        Send texts through Kenect (the store's number). Texts you send in Torque wait in a queue; Claude sends them in Kenect in Chrome and brings customers' replies back into
        Torque.
      </label>
      <p className="soft small">
        Text customers from Torque CRM through your SignalWire number. Texts go out through your dialer (torque-dialer), which already has your SignalWire login. Their replies land on
        their timeline and in Texts. Only you press Send: nothing is ever texted automatically.
      </p>
      <p className="small">
        Your dialer needs the texting update once: download{' '}
        <a href="https://github.com/SaveEveryKid/idea/raw/claude/adoring-lovelace-woaj5n/signalwire/worker.js" target="_blank" rel="noreferrer">
          the new worker.js
        </a>
        , open Cloudflare → torque-dialer → Edit code, replace everything with it and click Deploy. Check texting setup (below) tells you if it's needed.
      </p>
      {t.ready ? (
        <p className="success">Texting is set up, from {t.from}.</p>
      ) : (
        <div className="notice stack tight">
          <strong>Not set up yet{t.missing?.length ? `: missing ${t.missing.join(', ')}` : ''}.</strong>
          <span>
            Texting goes through your dialer: in Cloudflare → torque-crm → Settings → Variables and Secrets, add <code>DIALER_URL</code> and <code>DIALER_PASSWORD</code> (Secrets) — see
            Dialer and Claude above.
          </span>
        </div>
      )}
      <div className="row">
        <button className="btn sm" disabled={checking} onClick={() => void check()}>
          {checking ? 'Checking…' : 'Check texting setup'}
        </button>
      </div>
      {report && (
        <div className={report.login.startsWith('OK') ? 'success' : 'notice'}>
          <strong>{report.login}</strong>
          {report.via !== 'dialer' && (<div className="small" style={{ marginTop: 6 }}>
            Space: {report.space} · Project ID starts {report.projectIdStart || '(none)'} · Token: {report.tokenLength} characters, starts “{report.tokenStart}” · From: {report.from ?? '(none)'}
          </div>)}
          {report.notes.map((n) => (
            <div key={n} className="small">
              • {n}
            </div>
          ))}
        </div>
      )}
      {t.incomingUrl && (
        <div className="stack tight">
          <strong className="small">So replies come in: in SignalWire → Phone Numbers → your number → Messaging Settings, set “Handle messages using” to LaML Webhooks and “When a message comes in” to:</strong>
          <div className="row">
            <input readOnly value={t.incomingUrl} className="grow" onFocus={(e) => e.target.select()} />
            <button className="btn sm" onClick={() => void copy(t.incomingUrl!).then(() => setCopied(true))}>
              <Icon name="copy" size={14} /> {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <span className="muted small">Keep this address private. Changing your login password changes it (paste the new one into SignalWire).</span>
        </div>
      )}
    </section>
  );
}

function Learning({ s }: { s: Settings }) {
  const profile = useStoredKey<StyleProfile>('styleProfile', EMPTY_PROFILE);
  const examples = useStoredKey<unknown[]>('styleExamples', []);
  const [text, setText] = useState(profile.text);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setText(profile.text), [profile.text]);
  const update = async () => {
    setBusy(true);
    setError(null);
    try {
      await maybeProposeProfile(s, true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="card card-pad stack">
      <h2>How you sell</h2>
      <p className="soft small">
        Claude learns from every draft you send: what you changed and why ({examples.length} so far). Every 10 edits it proposes an updated profile for you to OK. Restoring a backup from the Torque
        extension (below) brings over everything it already learned.
      </p>
      {profile.pending && (
        <div className="notice stack tight">
          <strong>Claude proposes an update</strong>
          <span>{profile.pending.summary}</span>
          <textarea rows={8} readOnly value={profile.pending.text} />
          <div className="row">
            <button className="btn green sm" onClick={() => void approvePending()}>
              Use it
            </button>
            <button className="btn sm" onClick={() => void rejectPending()}>
              Keep mine
            </button>
          </div>
        </div>
      )}
      <textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} placeholder="No profile yet. Write how you sell in your own words, or let Claude build one after a few edits." />
      <div className="row">
        <button className="btn sm" disabled={text === profile.text} onClick={() => void editProfileText(text)}>
          Save profile
        </button>
        <button className="btn sm" disabled={busy || !aiReady() || examples.length === 0} onClick={() => void update()}>
          <Icon name="sparkle" size={14} /> {busy ? 'Building…' : 'Update from my edits now'}
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </section>
  );
}

function Account() {
  const [sync, setSync] = useState<SyncState>(kv.sync());
  useEffect(() => kv.onSync(setSync), []);
  return (
    <section className="card card-pad stack">
      <h2>Account</h2>
      <p className="soft small">
        Your customers are saved in your own Cloudflare database, so they're the same on every computer and phone you log in from.{' '}
        {sync.status === 'error' ? <span className="warn">Not saved yet: {sync.error} (retrying)</span> : sync.status === 'saving' ? 'Saving…' : 'Everything is saved.'}
      </p>
      <div className="row">
        <button className="btn" onClick={() => void logout()}>
          Log out
        </button>
      </div>
    </section>
  );
}

function Backup() {
  const file = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const restore = async (f: File | undefined) => {
    if (!f) return;
    if (!confirm('Restore this backup? A Torque CRM backup replaces the customers and history on this computer. A Torque (Chrome extension) backup brings over what Claude learned.')) return;
    try {
      setMsg({ ok: true, text: await restoreBackup(await f.text()) });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
    if (file.current) file.current.value = '';
  };
  return (
    <section className="card card-pad stack">
      <h2>Backup</h2>
      <p className="soft small">Your data is saved on Cloudflare. A backup file is your own copy too: download one now and then.</p>
      <div className="row">
        <button className="btn primary" onClick={() => download(backupFileName(), backupJson())}>
          <Icon name="download" size={16} /> Download backup
        </button>
        <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => void restore(e.target.files?.[0])} />
        <button className="btn" onClick={() => file.current?.click()}>
          <Icon name="upload" size={16} /> Restore a backup
        </button>
      </div>
      {msg && <p className={msg.ok ? 'success' : 'error'}>{msg.text}</p>}
    </section>
  );
}
