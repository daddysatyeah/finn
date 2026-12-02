import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { api, compressImage, FoundItem, Notification, Photo, Report, User } from './api';

type Status = { aiAvailable: boolean; maxPhotoBytes: number; maxFoundPhotos: number; adultDemoOnly: boolean };
type Dialog = 'auth' | 'lost' | 'found' | 'reports' | null;

const logo = '/assets/necn-logo.webp';
const mascot = '/assets/finn-mascot.webp';

function Arrow() { return <span aria-hidden="true" className="arrow">↗</span>; }
function formatDate(value: string) { return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(value)); }
function prefersReducedMotion() { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; }
function scrollToSection(element: Element | null) { element?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth' }); }

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [status, setStatus] = useState<Status>({ aiAvailable: false, maxPhotoBytes: 1024 * 1024, maxFoundPhotos: 6, adultDemoOnly: true });
  const [dialog, setDialog] = useState<Dialog>(null);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [intent, setIntent] = useState<'lost' | 'found' | null>(null);
  const [items, setItems] = useState<FoundItem[]>([]);
  const [foundCount, setFoundCount] = useState(0);
  const [query, setQuery] = useState('');
  const [reports, setReports] = useState<Report[]>([]);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const galleryRef = useRef<HTMLElement>(null);

  const loadItems = useCallback(async (term = '') => {
    try {
      const result = await api<{ items: FoundItem[]; totalCount: number }>(`/api/found${term ? `?q=${encodeURIComponent(term)}` : ''}`);
      setItems(result.items);
      setFoundCount(result.totalCount);
    } catch { setItems([]); setFoundCount(0); }
  }, []);

  const loadDashboard = useCallback(async () => {
    if (!user) return;
    try {
      const [reportResult, notificationResult] = await Promise.all([
        api<{ reports: Report[] }>('/api/reports/mine'),
        api<{ notifications: Notification[] }>('/api/notifications'),
      ]);
      setReports(reportResult.reports);
      setNotifications(notificationResult.notifications);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not load your reports.'); }
  }, [user]);

  useEffect(() => {
    void Promise.all([
      api<{ user: User | null }>('/api/auth/me').then((value) => setUser(value.user)).catch(() => undefined),
      api<Status>('/api/status').then(setStatus).catch(() => undefined),
    ]);
    void loadItems();
  }, [loadItems]);

  useEffect(() => {
    if (dialog && dialogRef.current && !dialogRef.current.open) dialogRef.current.showModal();
    if (!dialog && dialogRef.current?.open) dialogRef.current.close();
    setError('');
    if (dialog === 'reports') void loadDashboard();
  }, [dialog, loadDashboard]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadItems(query), 180);
    return () => window.clearTimeout(timer);
  }, [query, loadItems]);

  function begin(kind: 'lost' | 'found') {
    setError('');
    if (!user) { setIntent(kind); setAuthMode('login'); setDialog('auth'); return; }
    setDialog(kind);
  }

  async function authenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError('');
    const form = new FormData(event.currentTarget);
    const registering = authMode === 'register';
    const body = registering
      ? { fullName: form.get('fullName'), rollNumber: form.get('rollNumber'), department: form.get('department'), password: form.get('password'), adultEvaluator: form.get('adultEvaluator') === 'on' }
      : { rollNumber: form.get('rollNumber'), password: form.get('password') };
    try {
      const result = await api<{ user: User }>(`/api/auth/${registering ? 'register' : 'login'}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      setUser(result.user); setDialog(intent); setIntent(null); void loadItems();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Sign in failed.'); }
    finally { setBusy(false); }
  }

  async function signOut() {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
    setUser(null); setDialog(null); setReports([]); setNotifications([]);
  }

  async function submitReport(event: FormEvent<HTMLFormElement>, kind: 'lost' | 'found', photos: Photo[]) {
    event.preventDefault(); setBusy(true); setError('');
    const form = new FormData(event.currentTarget);
    const payload = new FormData();
    payload.set('name', String(form.get('name') || ''));
    payload.set('description', String(form.get('description') || ''));
    payload.set('location', String(form.get('location') || ''));
    if (kind === 'found') payload.set('collectionLocation', String(form.get('collectionLocation') || ''));
    if (form.get('safePhotoConsent') === 'yes') payload.set('safePhotoConsent', 'yes');
    photos.forEach((photo) => payload.append('photos', photo.file, photo.file.name));
    try {
      await api(`/api/reports/${kind}`, { method: 'POST', body: payload });
      setDialog(null); setIntent(null); await loadItems(); await loadDashboard();
      if (kind === 'found') scrollToSection(galleryRef.current);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The report could not be saved.'); }
    finally { setBusy(false); }
  }

  async function setReportStatus(report: Report, nextStatus: string) {
    try {
      await api(`/api/reports/${encodeURIComponent(report.id)}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: nextStatus }) });
      await loadDashboard(); await loadItems();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not update the report.'); }
  }

  async function markRead(notificationId: string) {
    await api(`/api/notifications/${encodeURIComponent(notificationId)}`, { method: 'PATCH' }).catch(() => undefined);
    await loadDashboard();
  }

  return <>
    <header className="site-header">
      <button className="wordmark" onClick={() => window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'instant' : 'smooth' })} aria-label="FINN home">FINN<span>.</span></button>
      <img className="college-logo" src={logo} alt="Narayana Engineering College, Nellore" />
      <nav aria-label="Main navigation">
        <button className="nav-browse" onClick={() => scrollToSection(items.length ? galleryRef.current : document.getElementById('about'))}>Found items</button>
        {user ? <button onClick={() => setDialog('reports')}>My reports{notifications.some((n) => !n.readAt) && <span className="nav-count" aria-label="Unread possible matches">{notifications.filter((n) => !n.readAt).length}</span>}</button> : <button onClick={() => { setAuthMode('login'); setIntent(null); setDialog('auth'); }}>Log in</button>}
      </nav>
    </header>

    <main>
      <section className="hero" aria-labelledby="hero-title">
        <div className="hero-copy">
          <p className="eyebrow"><span /> Hey, I’m FINN.</p>
          <h1 id="hero-title">Lost<br />something?</h1>
          <p className="hero-lead">Don’t worry. Let’s find it together.</p>
          <div className="hero-actions">
            <button className="action action-primary" onClick={() => begin('lost')}>I lost something <Arrow /></button>
            <button className="action action-secondary" onClick={() => begin('found')}>I found something <Arrow /></button>
          </div>
        </div>
        <div className="mascot-stage"><img className="mascot" src={mascot} alt="FINN, campus companion wearing the Narayana cap, red headphones and navy hoodie" /></div>
        <div className="hero-foot"><button onClick={() => scrollToSection(items.length ? galleryRef.current : document.getElementById('about'))}>Found items <span aria-hidden="true">↓</span></button><span>Campus lost &amp; found · NECN</span></div>
      </section>

      <section className="intro-strip" id="about" aria-label="About FINN">
        <div><p className="section-kicker">THE PROBLEM</p><h2>Lost things are hard to find again.</h2><p>FINN gives a campus one shared place to report missing belongings and browse items that have actually been found.</p></div>
        <div><p className="section-kicker">THE SOLUTION</p><h2>Reports stay open until resolved.</h2><p>Students can add item photos, free-text locations and a collection point. Reports persist across devices and possible matches notify the person who filed the lost complaint.</p></div>
        <div><p className="section-kicker">THE AI</p><h2>{status.aiAvailable ? 'Gemini photo understanding is configured.' : 'Gemini status: not configured.'}</h2><p>{status.aiAvailable ? 'When the key and quota are active, Gemini extracts editable object details and visual attributes. FINN compares those attributes with report text and location context. Matches are suggestions, never ownership proof.' : 'Add a server-side Gemini API key to enable photo understanding and image-assisted matching. Until then, reports use clearly labeled basic text matching.'}</p></div>
      </section>

      <section className="demo-note" aria-labelledby="demo-title">
        <div className="demo-label">ADULT EVALUATOR DEMO · SYNTHETIC OBJECTS ONLY</div>
        <h2 id="demo-title">Try the complete recovery flow.</h2>
        <ol>
          <li>Create two adult evaluator accounts in separate browsers, using synthetic names and roll numbers.</li>
          <li>On the first account, file a lost complaint with a non-sensitive object photo and description.</li>
          <li>On the second, report a similar object with its photo and free-text collection location.</li>
          <li>Return to the first account’s My reports page to check any possible-match notification.</li>
        </ol>
        <p>Use ordinary objects only. Do not upload faces, student IDs, contact details, serial numbers or private student data. Found-item photos and collection locations are shown in the public gallery. Gemini free-tier prompts may be used by Google to improve its products.</p>
      </section>

      {foundCount > 0 && <section className="gallery" id="gallery" ref={galleryRef} aria-labelledby="gallery-title">
        <div className="gallery-heading"><div><p className="section-kicker">REPORTED FOUND ITEMS</p><h2 id="gallery-title">Found on campus.</h2></div><button className="small-action" onClick={() => begin('found')}>Report an item <Arrow /></button></div>
        <label className="search-box"><span aria-hidden="true">⌕</span><input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search items or locations" aria-label="Search found items" /></label>
        {items.length ? <div className="item-grid">{items.map((item) => <article className="item-card" key={item.id}>
          {item.photos[0] && <img className="item-photo" src={item.photos[0]} alt={item.itemName} loading="lazy" />}
          <h3>{item.itemName}</h3><p>{item.description}</p><p className="item-meta">Found at {item.foundAt}</p>
          <p className="collection"><span>COLLECTION LOCATION</span>{item.collectionLocation}</p>
          <p className="item-date">Reported {formatDate(item.createdAt)} · Student report</p>
        </article>)}</div> : <p className="no-results">No found reports match that search.</p>}
      </section>}
    </main>

    <footer className="footer"><span>FINN<span className="red-dot">.</span> · NECN</span><span>Shortlisting prototype · Not approved for campus-wide use</span><button onClick={() => setDialog(user ? 'reports' : 'auth')}>{user ? 'My reports' : 'Log in'}</button></footer>

    <dialog ref={dialogRef} className="modal" onClose={() => { setDialog(null); setIntent(null); setError(''); }}>
      <button className="modal-close" aria-label="Close" onClick={() => setDialog(null)}>×</button>
      {dialog === 'auth' && <AuthForm mode={authMode} onModeChange={setAuthMode} onSubmit={authenticate} busy={busy} error={error} />}
      {dialog === 'lost' && <LostForm onSubmit={(e, photos) => submitReport(e, 'lost', photos)} busy={busy} error={error} />}
      {dialog === 'found' && <FoundForm aiAvailable={status.aiAvailable} onSubmit={(e, photos) => submitReport(e, 'found', photos)} busy={busy} error={error} />}
      {dialog === 'reports' && <Dashboard user={user} reports={reports} notifications={notifications} error={error} onStatus={setReportStatus} onRead={markRead} onSignOut={signOut} />}
    </dialog>
  </>;
}

function AuthForm({ mode, onModeChange, onSubmit, busy, error }: { mode: 'login'|'register'; onModeChange: (mode:'login'|'register')=>void; onSubmit:(event:FormEvent<HTMLFormElement>)=>void; busy:boolean; error:string }) {
  return <div className="modal-content">
    <p className="section-kicker">{mode === 'login' ? 'WELCOME BACK' : 'ADULT EVALUATOR ACCESS'}</p>
    <h2>{mode === 'login' ? 'Log in to FINN.' : 'Create a demo account.'}</h2>
    <p className="modal-intro">Use synthetic details only. Roll numbers are self-reported for this prototype and do not verify identity.</p>
    <form onSubmit={onSubmit}>
      {mode === 'register' && <><label>Full name<input name="fullName" required minLength={2} maxLength={80} autoComplete="name" placeholder="Synthetic evaluator name" /></label><label>Department<input name="department" required minLength={2} maxLength={60} placeholder="e.g. Computer Science" /></label></>}
      <label>Roll number<input name="rollNumber" required minLength={2} maxLength={40} autoComplete="username" placeholder="Synthetic roll number" /></label>
      <label>Password<input name="password" required minLength={mode === 'register' ? 12 : 1} maxLength={128} type="password" autoComplete={mode === 'register' ? 'new-password' : 'current-password'} placeholder={mode === 'register' ? 'At least 12 characters' : 'Your password'} /></label>
      {mode === 'register' && <label className="consent"><input type="checkbox" name="adultEvaluator" required /> <span>I am 18 or older and will use only synthetic account details and non-sensitive object photos in this adult evaluator demo.</span></label>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="form-submit" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Log in' : 'Create account'} <Arrow /></button>
    </form>
    <p className="switch-auth">{mode === 'login' ? 'New adult evaluator?' : 'Already have a demo account?'} <button onClick={() => onModeChange(mode === 'login' ? 'register' : 'login')}>{mode === 'login' ? 'Create account' : 'Log in'}</button></p>
  </div>;
}

function usePhotos(max: number) {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [photoError, setPhotoError] = useState('');
  const [processing, setProcessing] = useState(false);
  async function select(files: FileList | null) {
    setPhotoError('');
    const incoming = [...(files || [])];
    if (incoming.length > max) { setPhotoError(`Choose up to ${max} photo${max > 1 ? 's' : ''}.`); return; }
    setProcessing(true);
    try {
      const next: Photo[] = [];
      for (const file of incoming) {
        const optimized = await compressImage(file);
        next.push({ file: optimized, preview: URL.createObjectURL(optimized) });
      }
      setPhotos((old) => { old.forEach((photo) => URL.revokeObjectURL(photo.preview)); return next; });
    } catch (cause) { setPhotoError(cause instanceof Error ? cause.message : 'Could not process the selected photo.'); }
    finally { setProcessing(false); }
  }
  return { photos, select, photoError, setPhotoError, processing };
}

function PhotoPicker({ max, photos, onSelect, error }: { max:number; photos:Photo[]; onSelect:(files:FileList|null)=>void; error:string }) {
  return <div>
    <label className="upload-zone"><span className="camera-icon" aria-hidden="true">◉</span><b>Add object photo{max > 1 ? 's' : ''}</b><small>JPG, PNG or WebP · Up to {max} · Optimized to 1 MB each</small><input type="file" accept="image/jpeg,image/png,image/webp" multiple={max > 1} onChange={(e) => onSelect(e.target.files)} /></label>
    {photos.length > 0 && <div className="photo-previews">{photos.map((photo, i) => <img key={`${photo.file.name}-${i}`} src={photo.preview} alt={`Selected object photo ${i + 1}`} />)}</div>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </div>;
}

function LostForm({ onSubmit, busy, error }: { onSubmit:(event:FormEvent<HTMLFormElement>,photos:Photo[])=>void; busy:boolean; error:string }) {
  const picker = usePhotos(1);
  return <div className="modal-content">
    <p className="section-kicker">LOST COMPLAINT</p><h2>What did you lose?</h2><p className="modal-intro">Your complaint stays active until you resolve or cancel it.</p>
    <form onSubmit={(e) => onSubmit(e, picker.photos)}>
      <label>Item name<input name="name" required minLength={2} maxLength={80} placeholder="e.g. Black wireless earbud" /></label>
      <label>Description<textarea name="description" maxLength={500} placeholder="Color, material or other details that could help identify it" /></label>
      <label>Last seen location<input name="location" required minLength={2} maxLength={160} placeholder="Free text, e.g. Library, second floor" /></label>
      <PhotoPicker max={1} photos={picker.photos} onSelect={picker.select} error={picker.photoError} />
      <label className="consent"><input type="checkbox" name="safePhotoConsent" value="yes" required /> <span>I’m using a synthetic demo report and non-sensitive object details or photos only. If I upload a photo, it may be processed by Gemini free tier.</span></label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="form-submit" disabled={busy || picker.processing}>{busy ? 'Saving complaint…' : 'Register complaint'} <Arrow /></button>
    </form>
  </div>;
}

function FoundForm({ aiAvailable, onSubmit, busy, error }: { aiAvailable:boolean; onSubmit:(event:FormEvent<HTMLFormElement>,photos:Photo[])=>void; busy:boolean; error:string }) {
  const picker = usePhotos(6);
  const [suggesting, setSuggesting] = useState(false);
  const [notice, setNotice] = useState('');
  async function suggest() {
    if (!picker.photos.length) { picker.setPhotoError('Add at least one object photo first.'); return; }
    if (!(document.getElementById('found-consent') as HTMLInputElement | null)?.checked) { setNotice('Confirm the non-sensitive object-photo consent below before requesting Gemini analysis.'); return; }
    setSuggesting(true); setNotice(''); picker.setPhotoError('');
    const form = new FormData(); form.set('safePhotoConsent','yes'); picker.photos.forEach((photo) => form.append('photos', photo.file, photo.file.name));
    try {
      const data = await api<{ provider:'gemini'|'basic'; itemName?:string; description?:string; message:string }>('/api/ai/suggest', { method:'POST', body:form });
      const formElement = document.getElementById('found-form') as HTMLFormElement | null;
      const itemName = formElement?.elements.namedItem('name') as HTMLInputElement | null;
      const description = formElement?.elements.namedItem('description') as HTMLTextAreaElement | null;
      if (data.itemName && itemName && !itemName.value) itemName.value = data.itemName;
      if (data.description && description && !description.value) description.value = data.description;
      setNotice(data.message);
    } catch (cause) { setNotice(cause instanceof Error ? cause.message : 'Photo analysis is unavailable. Enter details manually.'); }
    finally { setSuggesting(false); }
  }
  return <div className="modal-content">
    <p className="section-kicker">FOUND ITEM</p><h2>What did you find?</h2><p className="modal-intro">Report the actual item and where its owner can collect it.</p>
    <form id="found-form" onSubmit={(e) => onSubmit(e, picker.photos)}>
      <PhotoPicker max={6} photos={picker.photos} onSelect={picker.select} error={picker.photoError} />
      <button className="text-button ai-button" type="button" disabled={suggesting || picker.processing || !picker.photos.length} onClick={() => void suggest()}>{suggesting ? 'Gemini is looking…' : aiAvailable ? 'Suggest details with Gemini' : 'Check photo understanding'} <Arrow /></button>
      {notice && <p className={`ai-notice ${notice.includes('Gemini suggested') ? 'ai-on' : ''}`} role="status">{notice}</p>}
      <label>Item name<input name="name" required minLength={2} maxLength={80} placeholder="e.g. Silver water bottle" /></label>
      <label>Description<textarea name="description" maxLength={500} placeholder="Describe the item without personal or identifying details" /></label>
      <label>Where it was found<input name="location" required minLength={2} maxLength={160} placeholder="Free text, e.g. Near the canteen entrance" /></label>
      <label>Where it is currently kept<input name="collectionLocation" required minLength={2} maxLength={160} placeholder="Free text, e.g. Main office front desk" /></label>
      <label className="consent"><input type="checkbox" id="found-consent" name="safePhotoConsent" value="yes" required /> <span>I’m using only synthetic demo details and non-sensitive object photos. Found photos and collection locations will appear in the public gallery; photos may be sent to Gemini free tier for analysis.</span></label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="form-submit" disabled={busy || picker.processing}>{busy ? 'Saving found report…' : 'Report found item'} <Arrow /></button>
    </form>
  </div>;
}

function Dashboard({ user, reports, notifications, error, onStatus, onRead, onSignOut }: { user:User|null; reports:Report[]; notifications:Notification[]; error:string; onStatus:(report:Report,status:string)=>void; onRead:(id:string)=>void; onSignOut:()=>void }) {
  return <div className="modal-content dashboard">
    <p className="section-kicker">MY FINN</p><h2>Your reports{user ? `, ${user.fullName.split(' ')[0]}` : ''}.</h2><p className="modal-intro">Possible matches are suggestions only. Ownership is not verified.</p>
    {error && <p className="form-error" role="alert">{error}</p>}
    <h3 className="dashboard-heading">Possible matches · {notifications.length}</h3>
    {notifications.length ? notifications.map((note) => <article className={`notice-card ${note.readAt ? '' : 'unread'}`} key={note.id}>
      {note.item.photos[0] && <img src={note.item.photos[0]} alt={note.item.itemName} />}
      <div><p className="section-kicker">{note.provider === 'gemini' ? 'GEMINI-ASSISTED POSSIBLE MATCH' : 'BASIC POSSIBLE MATCH'}</p><h4>{note.item.itemName}</h4><p>{note.explanation}</p><p><b>Found at:</b> {note.item.foundAt}<br /><b>Collection location:</b> {note.item.collectionLocation}</p><p className="item-date">Not proof of ownership. Reported {formatDate(note.createdAt)}.</p>{!note.readAt && <button className="text-button" onClick={() => void onRead(note.id)}>Mark as read</button>}</div>
    </article>) : <p className="empty-state">No possible matches yet. FINN checks active reports when a new lost or found report is filed.</p>}
    <h3 className="dashboard-heading">Your reports · {reports.length}</h3>
    {reports.length ? reports.map((report) => <article className="report-row" key={report.id}>
      <div><p className="section-kicker">{report.kind === 'lost' ? 'LOST COMPLAINT' : 'FOUND REPORT'} · {report.status.toUpperCase()}</p><h4>{report.itemName}</h4><p>{report.kind === 'lost' ? 'Last seen' : 'Found at'} {report.location}{report.collectionLocation ? ` · Collection: ${report.collectionLocation}` : ''}</p><p className="item-date">{report.aiProvider === 'gemini' ? 'Gemini image analyzed' : 'Basic matching'} · {formatDate(report.createdAt)}</p></div>
      {report.status === 'active' && <div className="report-actions"><button onClick={() => void onStatus(report,'resolved')}>Mark resolved</button><button onClick={() => void onStatus(report,'cancelled')}>Cancel</button></div>}
      {report.status !== 'active' && <button className="text-button" onClick={() => void onStatus(report,'active')}>Reopen report</button>}
    </article>) : <p className="empty-state">You haven’t filed a report yet.</p>}
    <button className="sign-out" onClick={onSignOut}>Log out</button>
  </div>;
}
