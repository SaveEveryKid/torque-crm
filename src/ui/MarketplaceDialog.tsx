import { useEffect, useRef, useState } from 'react';
import { money, type Unit } from '../crm/inventory';
import { closingText, listingDescription, odometer, vehiclePart } from '../crm/listingText';
import { listOnEbay, listOnMarketplace, listOnOfferUp, MIN_EXTENSION, MIN_EXTENSION_EBAY, MIN_EXTENSION_OFFERUP, olderThan, toListing, savePayment, saveTerms, useLister, useListed, usePayments, useTerms } from '../crm/lister';
import { coverText, hasTerms, monthlyPayment, paymentCover, paymentLine, readNumber, type Terms } from '../crm/payment';
import { readyPhotos, type ReadyPhoto } from '../crm/cleanPhotos';
import { prepareOwnPhoto } from '../crm/ownPhotos';
import { saveSettings, useSettings } from '../crm/store';
import { Icon, Modal, when } from './kit';

/**
 * LIST ON MARKETPLACE: check the vehicle, the payment (it goes on the cover
 * photo; nothing is added to the others), the photos and the description, then List on Facebook. The extension opens
 * Facebook's vehicle form and fills it; you click Publish there yourself.
 */
export function MarketplaceDialog({ u, onClose, site = 'facebook' }: { u: Unit; onClose: () => void; site?: 'facebook' | 'offerup' | 'ebay' }) {
  const lister = useLister();
  const offerup = site === 'offerup';
  const ebay = site === 'ebay';
  const where = offerup ? 'OfferUp' : ebay ? 'eBay' : 'Facebook';
  const needs = offerup ? MIN_EXTENSION_OFFERUP : ebay ? MIN_EXTENSION_EBAY : MIN_EXTENSION;
  const listed = useListed(site)[u.id];
  const max = offerup ? (lister && lister.offerup ? lister.offerup.maxPhotos : 12) : ebay ? (lister && lister.ebay ? lister.ebay.maxPhotos : 24) : lister ? lister.maxPhotos : 20;
  const [off, setOff] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const settings = useSettings();
  // The website's photos with the store's logo cropped off (null while that's being done).
  const [ready, setReady] = useState<{ photos: ReadyPhoto[]; failed: number } | null>(null);
  useEffect(() => {
    let live = true;
    setReady(null);
    void readyPhotos(u.photos).then((x) => {
      if (!live) return;
      setReady(x);
      setOff((o) => new Set([...o, ...x.photos.filter((p) => p.skip).map((p) => p.src)]));
    });
    return () => void (live = false);
  }, [u]);
  const dealerPhotos = (ready?.photos ?? []).map((p) => p.src);
  const cropped = (ready?.photos ?? []).filter((p) => p.cropped).length;
  // Your own photos (resized for Facebook), after the dealer's. They always
  // make the cut: when there are more than Facebook takes, dealer photos give way.
  const [own, setOwn] = useState<string[]>([]);
  const [adding, setAdding] = useState(0);
  const photos = [...dealerPhotos, ...own];
  const ownChosen = own.filter((p) => !off.has(p)).slice(0, max);
  const chosen = [...dealerPhotos.filter((p) => !off.has(p)).slice(0, max - ownChosen.length), ...ownChosen];
  const addOwn = async (files: FileList | null) => {
    const list = [...(files ?? [])].filter((f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic)$/i.test(f.name));
    if (!list.length) return;
    setError(null);
    // Your own clean photos replace the dealer's (they carry the store's logo): those are left out; click one to put it back.
    setOff((o) => new Set([...o, ...dealerPhotos]));
    setAdding(list.length);
    for (const f of list) {
      try {
        const ready = await prepareOwnPhoto(f);
        setOwn((o) => [...o, ready]);
      } catch (e) {
        setError(`${f.name}: ${(e as Error).message}`);
      }
      setAdding((n) => n - 1);
    }
  };
  const removeOwn = (p: string) => setOwn((o) => o.filter((x) => x !== p));
  // THE PAYMENT, on the cover photo and in the description. eBay doesn't allow words on photos, so not there.
  const payments = usePayments();
  const savedTerms = useTerms();
  const [typed, setTyped] = useState<string | null>(null);
  const [termsTyped, setTermsTyped] = useState<Partial<Record<keyof Terms, string>>>({});
  const [noPayment, setNoPayment] = useState(false);
  const term = (k: keyof Terms) => termsTyped[k] ?? (savedTerms[k] === null ? '' : String(savedTerms[k]));
  const terms: Terms = { down: readNumber(term('down')), apr: readNumber(term('apr')), months: readNumber(term('months')) };
  const worked = monthlyPayment(u.price, terms);
  // What you type wins; then the payment worked out from the terms; then the one from last time.
  const paymentText = typed ?? String(worked ?? payments[u.id] ?? '');
  const wantsPayment = !ebay && !noPayment;
  const payment = wantsPayment ? Math.ceil(readNumber(paymentText) ?? 0) || null : null;
  const tooLow = !!payment && !!worked && payment < worked;
  const cover = chosen[0] ?? null;
  const [stamped, setStamped] = useState<{ src: string; payment: number; url: string } | null>(null);
  const [coverError, setCoverError] = useState<string | null>(null);
  useEffect(() => {
    setCoverError(null);
    if (!cover || !payment) return;
    let live = true;
    const t = setTimeout(() => {
      paymentCover(cover, payment).then(
        (url) => live && setStamped({ src: cover, payment, url }),
        (e: Error) => live && setCoverError(e.message),
      );
    }, 250);
    return () => ((live = false), clearTimeout(t));
  }, [cover, payment]);
  const coverReady = stamped && stamped.src === cover && stamped.payment === payment ? stamped.url : null;
  // The description, exactly as the extension types it.
  const closing = closingText(settings.listingText, settings.name);
  const payLine = paymentLine(payment, terms);
  const standard = listingDescription(u, closing, payLine);
  const [edited, setEdited] = useState<string | null>(null);
  const description = edited ?? standard;
  // Changing the payment after editing the description changes it there too.
  const lastLine = useRef(payLine);
  useEffect(() => {
    const old = lastLine.current;
    lastLine.current = payLine;
    if (old !== payLine) setEdited((e) => (e === null ? e : old && e.includes(old) ? e.replace(old, () => payLine) : payLine ? `${e.trimEnd()}\n\n${payLine}` : e));
  }, [payLine]);
  // Changed closing lines can be kept for every listing (the vehicle's own part never is).
  const top = [vehiclePart(u), payLine].filter(Boolean).join('\n\n');
  const newClosing = edited?.startsWith(top) ? edited.slice(top.length).trim() : '';
  const outdated = !!lister && olderThan(lister.version, needs);
  const toggle = (p: string) => setOff((s) => (s.has(p) ? new Set([...s].filter((x) => x !== p)) : new Set([...s, p])));

  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      if (wantsPayment) {
        await savePayment(u.id, payment);
        await saveTerms(terms);
      }
      const photosToSend = coverReady ? [coverReady, ...chosen.slice(1)] : chosen;
      await (offerup ? listOnOfferUp : ebay ? listOnEbay : listOnMarketplace)(toListing(u, photosToSend, description.trim()));
      setSent(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      wide
      title={offerup ? 'List on OfferUp' : ebay ? 'List on eBay Motors (local classified ad)' : 'List on Facebook Marketplace'}
      onClose={onClose}
      foot={
        <>
          <button className="btn" onClick={onClose}>
            {sent ? 'Close' : 'Cancel'}
          </button>
          {lister && !sent && (
            <button className="btn primary" disabled={busy || !ready || !chosen.length || !description.trim() || outdated || (wantsPayment && (!payment || !coverReady || tooLow))} onClick={() => void go()}>
              <Icon name="external" size={16} /> {busy ? `Opening ${where}…` : `List on ${where} (${chosen.length} photo${chosen.length === 1 ? '' : 's'})`}
            </button>
          )}
        </>
      }
    >
      <div className="stack mp">
        {lister === false && <InstallSteps />}
        {outdated && <InstallSteps update={lister.version} needs={needs} />}
        {u.pending && <p className="notice small">The website has this one marked sale pending.</p>}
        {listed && <p className="notice small">You sent this unit to {offerup ? 'OfferUp' : ebay ? 'eBay' : 'Marketplace'} {when(listed.at)}.</p>}

        <dl className="facts">
          <dt>{offerup || ebay ? (ebay ? 'Format' : 'Category') : 'Vehicle type'}</dt>
          <dd>{offerup ? 'Vehicles' : ebay ? 'Local classified ad (you pick the eBay Motors category)' : lister ? lister.vehicleType : 'Car/Truck'}</dd>
          <dt>Year / make / model</dt>
          <dd>{[u.year, u.make, u.model].filter(Boolean).join(' · ') || <span className="muted">fill in on {where}</span>}</dd>
          <dt>Price</dt>
          <dd>{u.price ? money(u.price) : <span className="error-text">No price: type it on {where}</span>}</dd>
          <dt>Location</dt>
          <dd>{offerup || ebay ? 'ZIP 35674 (Tuscumbia, AL)' : lister ? lister.location : 'Tuscumbia, Alabama'}</dd>
          {ebay && (
            <>
              <dt>VIN / miles</dt>
              <dd>{u.vin || <span className="muted">no VIN: type it on eBay</span>} · {odometer(u)?.toLocaleString('en-US') ?? <span className="muted">miles: type them on eBay</span>}</dd>
            </>
          )}
          {!offerup && !ebay && (
            <>
              <dt>Color / fuel</dt>
              <dd>{[u.color && `${u.color} (exterior)`, u.interior && `${u.interior} (interior)`, u.fuel].filter(Boolean).join(' · ') || <span className="muted">pick on Facebook</span>}</dd>
              <dt>Miles</dt>
              <dd>{odometer(u)?.toLocaleString('en-US') ?? <span className="muted">not on the website: type them on Facebook</span>}</dd>
            </>
          )}
        </dl>

        {!ebay && (
          <div className="stack tight mp-pay">
            <div className="row between">
              <h3>Payment on the cover photo</h3>
              <button className="link small" onClick={() => setNoPayment((n) => !n)}>
                {noPayment ? 'Put a payment on this one' : 'No payment on this one'}
              </button>
            </div>
            {!noPayment && (
              <>
                <div className="mp-pay-row">
                  <label>
                    Down payment $
                    <input inputMode="decimal" value={term('down')} onChange={(e) => (setTermsTyped((t) => ({ ...t, down: e.target.value })), setTyped(null))} placeholder="0 if none" />
                  </label>
                  <label>
                    APR %
                    <input inputMode="decimal" value={term('apr')} onChange={(e) => (setTermsTyped((t) => ({ ...t, apr: e.target.value })), setTyped(null))} placeholder="rate" />
                  </label>
                  <label>
                    Months
                    <input inputMode="numeric" value={term('months')} onChange={(e) => (setTermsTyped((t) => ({ ...t, months: e.target.value })), setTyped(null))} placeholder="72" />
                  </label>
                  <label>
                    As low as $ / month
                    <input inputMode="numeric" value={paymentText} onChange={(e) => setTyped(e.target.value)} placeholder="payment" aria-label="Payment per month" />
                  </label>
                </div>
                {!payment && <p className="notice small">Fill in the down payment, APR and months and the payment is worked out from the price, or just type the payment. Your terms are remembered for the next one.</p>}
                {payment && !hasTerms(terms) && <p className="notice small">Add the down payment, APR and months too. An ad that shows a payment is supposed to say what it’s based on; Torque puts them in the description.</p>}
                {tooLow && <p className="notice small">That’s lower than these terms come to (${worked?.toLocaleString('en-US')}). Raise the payment or change the terms so they match.</p>}
                {coverError && <p className="error">{coverError}</p>}
                {coverReady && (
                  <div className="mp-preview">
                    <img src={coverReady} alt={`Cover photo: ${coverText(payment!)}`} />
                  </div>
                )}
              </>
            )}
          </div>
        )}

        <div className="row between">
          <h3>
            Photos <span className="muted small">{chosen.length} of {photos.length} chosen{photos.length > max ? ` (${where} takes up to ${max})` : ''}</span>
          </h3>
          <span className="row tight">
            {own.length > 0 && dealerPhotos.some((p) => !off.has(p)) && (
              <button className="link small" onClick={() => setOff(new Set(dealerPhotos))}>
                Use only my photos
              </button>
            )}
            {off.size > 0 && (
              <button className="link small" onClick={() => setOff(new Set((ready?.photos ?? []).filter((p) => p.skip).map((p) => p.src)))}>
                Use all
              </button>
            )}
            <label className="btn sm">
              <Icon name="upload" size={14} /> {adding ? `Adding ${adding}…` : 'Add your own photos'}
              <input type="file" accept="image/*" multiple hidden disabled={!ready} onChange={(e) => (void addOwn(e.target.files), (e.target.value = ''))} />
            </label>
          </span>
        </div>
        {!ready && <p className="muted small">Taking the store’s logo off the photos…</p>}
        {!!ready?.failed && <p className="notice small">{ready.failed} photo{ready.failed === 1 ? '' : 's'} couldn’t be checked for the logo, so {ready.failed === 1 ? 'it was' : 'they were'} left out. Close this and open it again to retry.</p>}
        {ready && ready.photos.some((p) => p.skip) && <p className="notice small">The website’s “New Arrival” or store ad picture is left out: it’s mostly logo. Add your own photos for this one.</p>}
        {ready && !cropped && u.condition !== 'New' && ready.photos.some((p) => !p.skip) && <p className="notice small">These weren’t taken in front of the usual backdrop. Look them over for a dealership sign.</p>}
        {ready && !dealerPhotos.length && !own.length && (
          <p className="notice small">No photos on the website yet. Click Add your own photos above.</p>
        )}
        <div className="mp-photos">
          {photos.map((p, i) => {
            const on = !off.has(p) && chosen.includes(p);
            const mine = own.includes(p);
            return (
              <button key={mine ? `own-${i}` : p} className={`mp-thumb${on ? ' on' : ''}`} onClick={() => toggle(p)} title={on ? 'Leave this photo out' : 'Use this photo'}>
                <img src={p} alt={`Photo ${i + 1}${mine ? ' (yours)' : ''}`} loading="lazy" referrerPolicy="no-referrer" />
                <span className="mp-check">{on ? <Icon name="check" size={12} /> : null}</span>
                {mine && (
                  <span
                    className="mp-own"
                    role="button"
                    title="Remove this photo"
                    onClick={(e) => (e.stopPropagation(), removeOwn(p))}
                  >
                    Yours ×
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <p className="muted small">
          {payment ? 'The first chosen photo is the cover and gets the payment (shown above). Nothing is added to the others' : 'Nothing is added to the photos'}{cropped ? `, and the store’s logo is cropped off ${cropped} of them` : ''}. Add your own photos and the website’s are left out. Click a photo
          to leave it out or put it back.
        </p>

        <h3>Description</h3>
        <textarea className="mp-desc" rows={12} value={description} onChange={(e) => setEdited(e.target.value)} aria-label="Description" />
        {newClosing && newClosing !== closing && (
          <button className="link small" style={{ alignSelf: 'flex-start' }} onClick={() => void saveSettings({ listingText: newClosing }).then(() => setEdited(null))}>
            Use these closing lines on every listing from now on
          </button>
        )}

        {error && <p className="error">{error}</p>}
        {sent && (
          <p className="success">
            {ebay
              ? 'eBay is open in a new tab. Torque types the title on “What are you selling?”: pick the eBay Motors category and condition, then it fills the listing form (photos, title, VIN, year, make, model, price, ZIP, description) and sets the format to Classified ad. The panel in the corner has a Copy button for anything eBay wouldn’t take. Check the fees, then click List yourself.'
              : offerup
              ? 'OfferUp is open in a new tab. Torque opens its Post an item form and fills it: your photos, the title, description, price, New or Used, the Vehicles category and Tuscumbia as the location. The panel in the corner shows anything it could not do. Check it, then click Post item yourself.'
              : 'Facebook is open in a new tab and filling in the draft with your photos. Check everything there, then click Next and Publish yourself.'}
          </p>
        )}
      </div>
    </Modal>
  );
}

function InstallSteps({ update, needs = MIN_EXTENSION }: { update?: string; needs?: string }) {
  return (
    <div className={`notice stack tight${update ? ' mp-update' : ''}`}>
      <strong>
        {update
          ? `Update your Torque Marketplace Lister: you have v${update}, this needs v${needs} or newer`
          : 'One-time setup: install the Torque Marketplace Lister in Chrome'}
      </strong>
      {update && (
        <span className="small">
          The new one also fills in the miles, checks the clean title box and picks Excellent condition.
        </span>
      )}
      {!update && <span className="small">Already installed it? Refresh this page (F5) first: Torque loses touch with the extension whenever it's reloaded.</span>}
      <ol className="small help-steps">
        {update && <li>In Chrome, open chrome://extensions and click Remove on Torque Marketplace Lister (every copy, if there's more than one).</li>}
        <li>
          {/* The version is in the file's name, so the newest folder is easy to tell from old ones. */}
          <a href="/torque-marketplace-lister.zip" download={`torque-lister-${MIN_EXTENSION}.zip`}>
            Download the extension
          </a>
          , then right-click it in Downloads and choose Extract All. Keep that folder: Chrome runs the extension from it.
        </li>
        <li>At chrome://extensions, turn on Developer mode (top right), click Load unpacked and pick the folder you just extracted. If it says the manifest is missing, pick the folder inside it.</li>
        <li>Check that its card says {MIN_EXTENSION}, then refresh this page (F5). Stay logged in to Facebook (and OfferUp and eBay, if you list there) in Chrome.</li>
      </ol>
    </div>
  );
}
