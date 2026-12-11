import { useEffect, useState } from 'react';
import { igWarnings, postsForUnit, removeIgPost, retryIgPost, useIgStatus, type IgPost } from '../crm/instagram';
import type { Unit } from '../crm/inventory';
import { when } from './kit';

/**
 * Settings → Instagram: whether @ridewithbyron is connected, and every post
 * Torque has sent (posted, queued, failed), with Retry.
 */

const LABEL: Record<IgPost['status'], string> = {
  uploading: 'Uploading',
  queued: 'Queued',
  working: 'Posting',
  published: 'Posted',
  failed: 'Failed',
};
const BADGE: Record<IgPost['status'], string> = {
  uploading: 'attempted',
  queued: 'new',
  working: 'working',
  published: 'sold',
  failed: 'hot',
};

function PostRow({ p, onChange }: { p: IgPost; onChange: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const act = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setErr(null);
    try {
      await f();
      await onChange();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="stack tight" style={{ borderTop: '1px solid var(--border)', paddingTop: 8 }}>
      <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
        <span className={`badge ${BADGE[p.status]}`}>{LABEL[p.status]}</span>
        <strong className="small">{p.title || 'Listing'}</strong>
        {p.stock && <span className="muted small">#{p.stock}</span>}
        <span className="muted small">
          {p.source === 'copy' ? 'Copied from Marketplace' : 'Published on Marketplace'} · {when(new Date(p.posted ?? p.created).toISOString())}
        </span>
        {p.permalink && (
          <a className="small" href={p.permalink} target="_blank" rel="noreferrer">
            View on Instagram
          </a>
        )}
        {p.status === 'failed' && (
          <button className="btn sm" disabled={busy} onClick={() => void act(() => retryIgPost(p.id))}>
            Retry
          </button>
        )}
        {(p.status === 'failed' || p.status === 'queued') && (
          <button className="link small" disabled={busy} onClick={() => void act(() => removeIgPost(p.id))}>
            Remove
          </button>
        )}
      </div>
      {p.error && <span className="warn small">{p.error}</span>}
      {!p.error && p.note && p.status !== 'published' && <span className="muted small">{p.note}</span>}
      {err && <span className="warn small">{err}</span>}
    </div>
  );
}

export function InstagramSetup() {
  const { status: s, error, reload } = useIgStatus();
  const [show, setShow] = useState(20);
  const posts = s?.posts ?? [];
  const count = (st: IgPost['status']) => posts.filter((p) => p.status === st).length;
  const queued = count('queued') + count('uploading');
  const warnings = igWarnings(s);
  const [checking, setChecking] = useState(false);
  const checkNow = async () => {
    setChecking(true);
    try {
      await reload(true);
    } finally {
      setChecking(false);
    }
  };
  // Opening Settings asks Instagram straight away (not the last answer).
  useEffect(() => {
    void checkNow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <section className="card card-pad stack">
      <h2>Instagram</h2>
      <p className="soft small">
        Every listing you publish on Facebook Marketplace (with the extension) is also posted to Instagram: the same watermarked photos and description, plus 5 hashtags. On
        Facebook → Marketplace → Your listings, <em>Copy to Instagram</em> sends listings you’ve already posted (one every 20 minutes at most, 15 a day).
      </p>
      {error && <div className="notice">Couldn’t check Instagram: {error}</div>}
      {s && !s.configured && (
        <div className="notice stack tight">
          <strong>Not connected yet: missing {s.missing.join(' and ')}.</strong>
          <span>Follow “Instagram cross-posting” in the README once, then add them in Cloudflare → torque-crm → Settings → Variables and Secrets (as Secrets).</span>
        </div>
      )}
      {s?.configured && s.connected && <p className="success">Connected to Instagram{s.username ? ` as @${s.username}` : ''}.</p>}
      {s?.configured && (
        <div className="row">
          <button className="btn sm" disabled={checking} onClick={() => void checkNow()}>
            {checking ? 'Checking…' : 'Check connection now'}
          </button>
        </div>
      )}
      {warnings.map((w) => (
        <div key={w} className="notice">
          {w}
        </div>
      ))}
      {s?.configured && (
        <p className="muted small">
          {count('published')} posted · {queued} queued · {count('failed')} failed
          {queued > 0 && s.nextCopyAt ? ` · next copy ${s.nextCopyAt <= Date.now() + 60_000 ? 'within 5 minutes' : `around ${new Date(s.nextCopyAt).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`}` : ''}
          {s.tokenRefreshed ? ` · token refreshed ${new Date(s.tokenRefreshed).toLocaleDateString()}` : ''}
        </p>
      )}
      {posts.slice(0, show).map((p) => (
        <PostRow key={p.id} p={p} onChange={() => reload()} />
      ))}
      {posts.length > show && (
        <div className="row">
          <button className="link small" onClick={() => setShow((n) => n + 50)}>
            Show more
          </button>
        </div>
      )}
    </section>
  );
}

/** On a unit (Inventory): its Instagram posts. */
export function InstagramLine({ unit }: { unit: Unit }) {
  const { status } = useIgStatus();
  if (!status?.configured) return null;
  const mine = postsForUnit(status.posts, unit);
  const last = mine[0];
  return (
    <div className="row mp-status">
      {last ? (
        <>
          <span className={`badge ${last.status === 'published' ? 'ready' : BADGE[last.status]}`}>{last.status === 'published' ? 'On Instagram' : `Instagram: ${LABEL[last.status]}`}</span>
          <span className="muted small">{when(new Date(last.posted ?? last.created).toISOString())}</span>
          {last.permalink && (
            <a className="small" href={last.permalink} target="_blank" rel="noreferrer">
              View
            </a>
          )}
          {last.error && <span className="warn small">{last.error}</span>}
          {mine.length > 1 && <span className="muted small">({mine.length} posts)</span>}
        </>
      ) : (
        <span className="muted small">Not on Instagram yet (it’s posted when you publish on Marketplace)</span>
      )}
    </div>
  );
}
