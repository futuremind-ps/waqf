import { useCallback, useEffect, useState } from 'react';
import { api, downloadCsv, fmt, getToken, setToken, toMajor, toMinor } from './api';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type R = Record<string, any>;

const DISCLAIMER = 'وقف نظام سجلّات وشفافية فقط: لا يعالج مدفوعات، ولا يحتفظ بأموال، ولا يحوّلها. التبرعات والمصروفات تتم خارج النظام وتُسجَّل فيه للتوثيق والشفافية.';
const CAT: Record<string, string> = { zakat: 'زكاة', sadaqah: 'صدقة', waqf: 'وقف', general: 'عام', any: 'أي فئة' };
const EXP_CAT: Record<string, string> = {
  poor: 'فقراء', needy: 'مساكين', debtors: 'غارمون (مدينون)', stranded: 'ابن سبيل',
  orphans: 'أيتام', widows: 'أرامل', medical_aid: 'مساعدة طبية', education: 'تعليم وطلبة',
  mosque_maintenance: 'صيانة مسجد', construction: 'بناء وترميم', operations: 'تشغيل وإدارة',
  events: 'فعاليات', other: 'أخرى',
};
const BEN: Record<string, string> = {
  poor_families: 'أسر متعففة', orphans: 'أيتام', widows: 'أرامل', students: 'طلبة',
  patients: 'مرضى', debtors: 'مدينون', elderly: 'مسنّون', general_community: 'عموم المجتمع',
};
const STATUS: Record<string, string> = {
  pending: 'بانتظار الاعتماد', approved: 'معتمد', rejected: 'مرفوض', paid: 'مدفوع',
  active: 'نشط', completed: 'مكتمل', paused: 'موقوف', cancelled: 'ملغى',
};
const METHOD: Record<string, string> = { cash: 'نقدًا', transfer: 'تحويل', other: 'أخرى' };
const todayStr = () => new Date().toISOString().slice(0, 10);

function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const reload = useCallback(() => {
    setLoading(true);
    fn().then((d) => { setData(d); setError(''); })
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(reload, [reload]);
  return { data, error, loading, reload };
}

function State({ loading, error, empty }: { loading: boolean; error: string; empty?: boolean }) {
  if (loading) return <div className="empty">جارٍ التحميل…</div>;
  if (error) return <div className="empty" style={{ color: 'var(--danger)' }}>{error}</div>;
  if (empty) return <div className="empty">لا توجد بيانات بعد.</div>;
  return null;
}

function Progress({ pct }: { pct: number }) {
  return <div className="bar"><div style={{ width: `${Math.min(100, pct)}%` }} /></div>;
}

function Balances({ balances, currency }: { balances: R[]; currency: string }) {
  return (
    <div className="grid kpis">
      {(balances || []).map((b) => (
        <div className="card kpi" key={b.category}>
          <span>رصيد {CAT[b.category] || b.category}</span>
          <b>{fmt(b.balance_minor, currency)}</b>
          <span>وارد {fmt(b.received_minor, currency)} · صادر {fmt(b.spent_minor, currency)}</span>
          {b.category === 'waqf' && (
            <div className="small-text muted">أصل الوقف المحفوظ: {fmt(b.principal_minor, currency)} · العوائد: {fmt(b.non_principal_minor, currency)}</div>
          )}
          {b.principal_warning && <div className="badge red">تنبيه: الصرف تجاوز عوائد الوقف</div>}
        </div>
      ))}
    </div>
  );
}

export default function App() {
  const path = window.location.pathname;
  const fundMatch = path.match(/^\/fund\/([^/]+)/);
  const [page, setPage] = useState<string>(fundMatch ? 'public' : path === '/zakat' ? 'zakat' : getToken() ? 'dashboard' : 'landing');
  const [fund, setFund] = useState<R | null>(null);
  const [toast, setToast] = useState<{ msg: string; error?: boolean } | null>(null);
  const [projectId, setProjectId] = useState<number | null>(null);
  const notify = useCallback((msg: string, error = false) => {
    setToast({ msg, error });
    setTimeout(() => setToast(null), 4200);
  }, []);

  useEffect(() => {
    if (getToken()) api<R>('/api/me').then((r) => setFund(r.fund)).catch(() => setToken(''));
  }, []);

  const go = (p: string) => { setPage(p); window.scrollTo(0, 0); };
  const logout = () => { setToken(''); setFund(null); go('landing'); };
  const currency = fund?.currency || 'ILS';

  if (page === 'public' && fundMatch) {
    return <><PublicFund slug={decodeURIComponent(fundMatch[1])} go={go} />
      {toast && <div className={`toast${toast.error ? ' error' : ''}`}>{toast.msg}</div>}</>;
  }
  if (!fund || ['landing', 'login', 'register', 'zakat'].includes(page)) {
    return (
      <>
        <div className="topbar">
          <span className="logo">وقف · Waqf</span>
          <div className="row no-print">
            <button className="btn ghost small" style={{ color: '#fff', borderColor: '#fff' }} onClick={() => go('zakat')}>حاسبة الزكاة</button>
            <a href="/fund/waqf-demo"><button className="btn ghost small" style={{ color: '#fff', borderColor: '#fff' }}>صفحة شفافية تجريبية</button></a>
            {fund
              ? <button className="btn gold small" onClick={() => go('dashboard')}>لوحة التحكم</button>
              : <>
                <button className="btn ghost small" style={{ color: '#fff', borderColor: '#fff' }} onClick={() => go('login')}>دخول</button>
                <button className="btn gold small" onClick={() => go('register')}>إنشاء صندوق</button>
              </>}
          </div>
        </div>
        {page === 'zakat' && <div className="section"><ZakatCalc notify={notify} /></div>}
        {page === 'login' && <AuthForm mode="login" notify={notify} onDone={(f) => { setFund(f); go('dashboard'); }} go={go} />}
        {page === 'register' && <AuthForm mode="register" notify={notify} onDone={(f) => { setFund(f); go('dashboard'); }} go={go} />}
        {(page === 'landing' || (fund && !['zakat', 'login', 'register'].includes(page))) && <Landing go={go} />}
        {toast && <div className={`toast${toast.error ? ' error' : ''}`}>{toast.msg}</div>}
      </>
    );
  }

  const nav: Array<[string, string]> = [
    ['dashboard', 'لوحة المعلومات'], ['projects', 'المشاريع'], ['donations', 'التبرعات'],
    ['expenses', 'المصروفات والاعتماد'], ['pledges', 'التعهدات الدورية'],
    ['reports', 'التقارير'], ['zakat-app', 'حاسبة الزكاة'], ['settings', 'الإعدادات'],
  ];
  return (
    <div className="shell">
      <aside className="sidebar no-print">
        <div className="logo">وقف</div>
        <div className="fund-name">{fund.name}<br /><span className="small-text">/fund/{fund.slug}</span></div>
        {nav.map(([p, label]) => (
          <button key={p} className={page === p || (p === 'projects' && page === 'project') ? 'active' : ''}
            onClick={() => go(p)}>{label}</button>
        ))}
        <a href={`/fund/${fund.slug}`} target="_blank" rel="noreferrer">
          <button>صفحة الشفافية العامة ↗</button>
        </a>
        <button onClick={logout}>تسجيل الخروج</button>
      </aside>
      <main className="main">
        {page === 'dashboard' && <Dashboard fund={fund} go={go} setProjectId={setProjectId} />}
        {page === 'projects' && <Projects fund={fund} notify={notify} open={(id) => { setProjectId(id); go('project'); }} />}
        {page === 'project' && projectId && <ProjectDetail id={projectId} currency={currency} go={go} />}
        {page === 'donations' && <Donations fund={fund} notify={notify} />}
        {page === 'expenses' && <Expenses fund={fund} notify={notify} />}
        {page === 'pledges' && <Pledges fund={fund} notify={notify} />}
        {page === 'reports' && <Reports fund={fund} notify={notify} />}
        {page === 'zakat-app' && <ZakatCalc notify={notify} />}
        {page === 'settings' && <Settings fund={fund} setFund={setFund} notify={notify} />}
      </main>
      {toast && <div className={`toast${toast.error ? ' error' : ''}`}>{toast.msg}</div>}
    </div>
  );
}

function Landing({ go }: { go: (p: string) => void }) {
  return (
    <>
      <header className="hero">
        <div className="badge gold">عربي أولًا · RTL · مفتوح المصدر</div>
        <h1>وقف — كل تبرع وكل مصروف، <em>في العلن</em></h1>
        <p>نظام شفافية صناديق المجتمع للجان المساجد والجمعيات الخيرية وصناديق الأحياء والخريجين:
          قيود فئات الزكاة والصدقة والوقف، اعتماد مصروفات متعدد، وسجل عام بسلسلة تجزئة لا تُزوَّر بصمت.</p>
        <div className="row" style={{ justifyContent: 'center' }}>
          <button className="btn gold" onClick={() => go('register')}>أنشئ صندوقك</button>
          <a href="/fund/waqf-demo"><button className="btn ghost" style={{ color: '#fff', borderColor: '#fff' }}>شاهد صفحة الشفافية التجريبية</button></a>
          <button className="btn ghost" style={{ color: '#fff', borderColor: '#fff' }} onClick={() => go('zakat')}>حاسبة الزكاة</button>
        </div>
      </header>
      <section className="section">
        <div className="disclaimer" role="note"><b>تنبيه مهم:</b> {DISCLAIMER}</div>
        <div className="grid three" style={{ marginTop: 20 }}>
          {[
            ['قيود الفئات', 'أموال الزكاة لا تُصرف إلا على الفئات المستحقة، وأصل الوقف محفوظ وعوائده فقط قابلة للصرف — النظام يرفض أو ينبّه عند التجاوز.'],
            ['اعتماد جماعي', 'المصروف الصغير يُعتمد تلقائيًا، والمتوسط بمعتمِد واحد، والكبير بمعتمِدَين مختلفين — ولا أحد يعتمد مصروفه بنفسه.'],
            ['سجل لا يُزوَّر بصمت', 'كل تبرع ومصروف يدخل سلسلة SHA-256 مترابطة؛ أي تعديل لاحق يكسر السلسلة ويظهر في صفحة الشفافية العامة.'],
            ['خصوصية المتبرع', 'المتبرع المجهول يظهر «فاعل خير» دائمًا، والمسمّى بالأحرف الأولى افتراضيًا — أرقام الهواتف لا تظهر علنًا أبدًا.'],
            ['تعهدات دورية', 'تعهدات شهرية وأسبوعية بجدول استحقاق وتنبيه تأخير ومطابقة دفعات تلقائية على الفترات.'],
            ['تقارير جاهزة', 'تقارير شهرية وسنوية وCSV بترميز عربي سليم، وكشف حساب قابل للطباعة لكل متبرع.'],
          ].map(([t, d]) => (
            <div className="card" key={t}><h3 style={{ color: 'var(--green)' }}>{t}</h3><p className="muted">{d}</p></div>
          ))}
        </div>
        <p className="muted small-text" style={{ marginTop: 24 }}>
          حساب تجريبي خيالي: demo@waqf.app / demo1234 — كل الأسماء والأرقام وهمية للعرض.
          حاسبة الزكاة أداة تقدير مساعدة فقط، ليست فتوى ولا استشارة مالية.
        </p>
      </section>
    </>
  );
}

function AuthForm({ mode, notify, onDone, go }: {
  mode: 'login' | 'register'; notify: (m: string, e?: boolean) => void;
  onDone: (f: R) => void; go: (p: string) => void;
}) {
  const [form, setForm] = useState({ name: '', email: '', password: '', slug: '', city: '', currency: 'ILS' });
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: string) => setForm({ ...form, [k]: v });
  const submit = async () => {
    setBusy(true);
    try {
      const r = await api<R>(`/api/auth/${mode}`, { method: 'POST', body: form });
      setToken(r.token);
      notify(mode === 'login' ? 'أهلًا بعودتك' : 'تم إنشاء الصندوق');
      onDone(r.fund);
    } catch (e) { notify((e as Error).message, true); } finally { setBusy(false); }
  };
  return (
    <div className="section" style={{ maxWidth: 480 }}>
      <div className="card">
        <h2>{mode === 'login' ? 'تسجيل الدخول' : 'إنشاء صندوق جديد'}</h2>
        <div className="grid" style={{ gap: 12 }}>
          {mode === 'register' && <>
            <div><label>اسم الصندوق</label><input value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="صندوق وقف الحي" /></div>
            <div><label>الرابط المختصر (لصفحة الشفافية)</label><input dir="ltr" value={form.slug} onChange={(e) => set('slug', e.target.value)} placeholder="waqf-demo" /></div>
            <div className="form-grid">
              <div><label>المدينة</label><input value={form.city} onChange={(e) => set('city', e.target.value)} /></div>
              <div><label>العملة</label>
                <select value={form.currency} onChange={(e) => set('currency', e.target.value)}>
                  <option value="ILS">شيكل ₪</option><option value="JOD">دينار أردني</option>
                  <option value="USD">دولار</option><option value="EUR">يورو</option><option value="SAR">ريال سعودي</option>
                </select></div>
            </div>
          </>}
          <div><label>البريد الإلكتروني</label><input dir="ltr" type="email" value={form.email} onChange={(e) => set('email', e.target.value)} /></div>
          <div><label>كلمة المرور</label><input dir="ltr" type="password" value={form.password} onChange={(e) => set('password', e.target.value)} /></div>
          <button className="btn" disabled={busy} onClick={submit}>{busy ? '…' : mode === 'login' ? 'دخول' : 'إنشاء الصندوق'}</button>
          {mode === 'login'
            ? <p className="muted small-text">تجريبي خيالي: demo@waqf.app / demo1234 · <a href="#" onClick={(e) => { e.preventDefault(); go('register'); }}>صندوق جديد؟</a></p>
            : <p className="muted small-text"><a href="#" onClick={(e) => { e.preventDefault(); go('login'); }}>لديك حساب؟ سجّل الدخول</a></p>}
          <div className="disclaimer small-text">{DISCLAIMER}</div>
        </div>
      </div>
    </div>
  );
}

function Dashboard({ fund, go, setProjectId }: { fund: R; go: (p: string) => void; setProjectId: (n: number) => void }) {
  const { data, error, loading } = useLoad(() => api<R>('/api/dashboard'));
  if (!data) return <State loading={loading} error={error} />;
  return (
    <div className="grid">
      <div className="spread"><h1>لوحة {fund.name}</h1>
        <span className={`badge ${data.chain.valid ? '' : 'red'}`}>
          {data.chain.valid ? `✓ سلسلة السجل سليمة (${data.chain.entries} قيد)` : '⚠ سلسلة السجل مكسورة!'}
        </span></div>
      <Balances balances={data.balances} currency={fund.currency} />
      <div className="grid kpis">
        <div className="card kpi"><span>وارد هذا الشهر</span><b>{fmt(data.month_in_minor, fund.currency)}</b></div>
        <div className="card kpi"><span>صادر معتمد هذا الشهر</span><b>{fmt(data.month_out_minor, fund.currency)}</b></div>
        <div className="card kpi"><span>مصروفات بانتظار الاعتماد</span><b>{data.pending_approvals}</b>
          <button className="btn small ghost no-print" onClick={() => go('expenses')}>مراجعة</button></div>
        <div className="card kpi"><span>تعهدات متأخرة</span><b>{data.overdue_pledges}</b>
          <button className="btn small ghost no-print" onClick={() => go('pledges')}>عرض</button></div>
        <div className="card kpi"><span>عدد التبرعات المسجلة</span><b>{data.donations_count}</b></div>
      </div>
      <div className="card">
        <h3>تقدّم المشاريع</h3>
        {data.projects.length === 0 && <div className="empty">لا مشاريع بعد — أنشئ أول مشروع.</div>}
        {data.projects.map((p: R) => (
          <div key={p.id} style={{ marginBottom: 14 }}>
            <div className="spread">
              <button className="btn small ghost" onClick={() => { setProjectId(p.id); go('project'); }}>{p.name}</button>
              <span className="muted small-text">{fmt(p.progress.allocated_minor, fund.currency)} من {fmt(p.goal_minor, fund.currency)} · {p.progress.pct}%</span>
            </div>
            <Progress pct={p.progress.pct} />
          </div>
        ))}
      </div>
      <div className="disclaimer small-text">{DISCLAIMER}</div>
    </div>
  );
}

function Projects({ fund, notify, open }: { fund: R; notify: (m: string, e?: boolean) => void; open: (id: number) => void }) {
  const { data, error, loading, reload } = useLoad(() => api<R[]>('/api/projects'));
  const [form, setForm] = useState({ name: '', description: '', goal: '', restriction: 'any', ben: 'general_community', start: '', end: '' });
  const create = async () => {
    try {
      await api('/api/projects', {
        method: 'POST',
        body: {
          name: form.name, description: form.description, goal_minor: toMinor(form.goal),
          category_restriction: form.restriction, beneficiary_category: form.ben,
          start_date: form.start, end_date: form.end,
        },
      });
      notify('تم إنشاء المشروع'); setForm({ ...form, name: '', goal: '', description: '' }); reload();
    } catch (e) { notify((e as Error).message, true); }
  };
  const setStatus = async (p: R, status: string) => {
    try { await api(`/api/projects/${p.id}`, { method: 'PUT', body: { ...p, status } }); reload(); }
    catch (e) { notify((e as Error).message, true); }
  };
  return (
    <div className="grid">
      <h1>المشاريع والحملات</h1>
      <div className="card no-print">
        <h3>مشروع جديد</h3>
        <div className="form-grid">
          <div><label>الاسم</label><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
          <div><label>الهدف (مبلغ)</label><input type="number" min="0" value={form.goal} onChange={(e) => setForm({ ...form, goal: e.target.value })} /></div>
          <div><label>فئة التبرع المقبولة</label>
            <select value={form.restriction} onChange={(e) => setForm({ ...form, restriction: e.target.value })}>
              {Object.entries(CAT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select></div>
          <div><label>فئة المستفيدين</label>
            <select value={form.ben} onChange={(e) => setForm({ ...form, ben: e.target.value })}>
              {Object.entries(BEN).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select></div>
          <div><label>من تاريخ</label><input type="date" value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} /></div>
          <div><label>إلى تاريخ</label><input type="date" value={form.end} onChange={(e) => setForm({ ...form, end: e.target.value })} /></div>
        </div>
        <div style={{ marginTop: 10 }}><label>الوصف</label>
          <textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></div>
        <button className="btn" style={{ marginTop: 12 }} onClick={create}>إنشاء المشروع</button>
      </div>
      <State loading={loading} error={error} empty={!!data && data.length === 0} />
      <div className="grid two">
        {(data || []).map((p) => (
          <div className="card" key={p.id}>
            <div className="spread"><h3 style={{ margin: 0 }}>{p.name}</h3>
              <span className="badge gold">{STATUS[p.status] || p.status}</span></div>
            <p className="muted small-text">{p.description}</p>
            <div className="row small-text muted">
              <span>يقبل: {CAT[p.category_restriction]}</span><span>·</span>
              <span>المستفيدون: {BEN[p.beneficiary_category] || p.beneficiary_category}</span>
            </div>
            <div className="spread" style={{ margin: '10px 0 6px' }}>
              <b>{fmt(p.progress.allocated_minor, fund.currency)}</b>
              <span className="muted small-text">من {fmt(p.goal_minor, fund.currency)} · متبقٍ {fmt(p.progress.remaining_minor, fund.currency)} · {p.progress.pct}%</span>
            </div>
            <Progress pct={p.progress.pct} />
            <div className="row no-print" style={{ marginTop: 12 }}>
              <button className="btn small" onClick={() => open(p.id)}>التفاصيل</button>
              {p.status !== 'completed' && <button className="btn small ghost" onClick={() => setStatus(p, 'completed')}>إكمال</button>}
              {p.status === 'active'
                ? <button className="btn small ghost" onClick={() => setStatus(p, 'paused')}>إيقاف مؤقت</button>
                : <button className="btn small ghost" onClick={() => setStatus(p, 'active')}>تفعيل</button>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function ProjectDetail({ id, currency, go }: { id: number; currency: string; go: (p: string) => void }) {
  const { data, error, loading } = useLoad(() => api<R>(`/api/projects/${id}`), [id]);
  if (!data) return <State loading={loading} error={error} />;
  return (
    <div className="grid">
      <div className="spread"><h1>{data.name}</h1>
        <button className="btn ghost small no-print" onClick={() => go('projects')}>← كل المشاريع</button></div>
      <div className="card">
        <p className="muted">{data.description}</p>
        <div className="spread"><b>{fmt(data.progress.allocated_minor, currency)} / {fmt(data.goal_minor, currency)}</b>
          <span className="badge">{data.progress.pct}%</span></div>
        <Progress pct={data.progress.pct} />
        <p className="small-text muted">يقبل فئة: {CAT[data.category_restriction]} · المستفيدون: {BEN[data.beneficiary_category]} · الحالة: {STATUS[data.status]}</p>
      </div>
      <div className="grid two">
        <div className="card"><h3>التخصيصات الواردة</h3>
          {data.allocations.length === 0 && <div className="empty">لا تخصيصات بعد.</div>}
          <table><tbody>
            {data.allocations.map((a: R) => (
              <tr key={a.id}><td>{a.date}</td><td>{a.anonymous ? 'فاعل خير' : a.donor_name}</td>
                <td>{CAT[a.category]}</td><td>{fmt(a.amount_minor, currency)}</td></tr>
            ))}
          </tbody></table>
        </div>
        <div className="card"><h3>مصروفات المشروع</h3>
          {data.expenses.length === 0 && <div className="empty">لا مصروفات بعد.</div>}
          <table><tbody>
            {data.expenses.map((e: R) => (
              <tr key={e.id}><td>{e.date}</td><td>{e.title}</td>
                <td><span className="badge grey">{STATUS[e.status]}</span></td>
                <td>{fmt(e.amount_minor, currency)}</td></tr>
            ))}
          </tbody></table>
        </div>
      </div>
    </div>
  );
}

function Donations({ fund, notify }: { fund: R; notify: (m: string, e?: boolean) => void }) {
  const [q, setQ] = useState('');
  const { data, error, loading, reload } = useLoad(
    () => api<R[]>(`/api/donations${q ? `?q=${encodeURIComponent(q)}` : ''}`), [q]);
  const projects = useLoad(() => api<R[]>('/api/projects'));
  const [form, setForm] = useState({
    donor_name: '', donor_phone: '', category: 'sadaqah', amount: '', method: 'cash',
    date: todayStr(), anonymous: false, is_principal: true, notes: '',
  });
  const [splits, setSplits] = useState<Array<{ project_id: string; amount: string }>>([]);
  const [receipt, setReceipt] = useState<R | null>(null);
  const splitSum = splits.reduce((s, x) => s + toMinor(x.amount), 0);

  const create = async () => {
    try {
      const allocations = splits.filter((s) => s.project_id && toMinor(s.amount) > 0)
        .map((s) => ({ project_id: Number(s.project_id), amount_minor: toMinor(s.amount) }));
      const d = await api<R>('/api/donations', {
        method: 'POST',
        body: { ...form, amount_minor: toMinor(form.amount), allocations },
      });
      notify(`تم تسجيل التبرع — إيصال ${d.receipt_code}`);
      setForm({ ...form, donor_name: '', donor_phone: '', amount: '', notes: '' });
      setSplits([]); reload();
      setReceipt(await api<R>(`/api/donations/${d.id}/receipt`));
    } catch (e) { notify((e as Error).message, true); }
  };
  const voidDonation = async (d: R) => {
    if (!window.confirm(`إلغاء التبرع ${d.receipt_code}؟ سيُسجَّل قيد إلغاء في السجل العام.`)) return;
    try { await api(`/api/donations/${d.id}/void`, { method: 'POST', body: {} }); notify('تم الإلغاء وتوثيقه'); reload(); }
    catch (e) { notify((e as Error).message, true); }
  };

  return (
    <div className="grid">
      <h1>التبرعات</h1>
      <div className="card no-print">
        <h3>تسجيل تبرع (سجلّ فقط — لا تتم أي عملية دفع هنا)</h3>
        <div className="form-grid">
          <div><label>اسم المتبرع (اختياري)</label><input value={form.donor_name} onChange={(e) => setForm({ ...form, donor_name: e.target.value })} /></div>
          <div><label>هاتف المتبرع (اختياري، لا يظهر علنًا)</label><input dir="ltr" value={form.donor_phone} onChange={(e) => setForm({ ...form, donor_phone: e.target.value })} placeholder="0599…" /></div>
          <div><label>الفئة</label>
            <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
              {['zakat', 'sadaqah', 'waqf', 'general'].map((c) => <option key={c} value={c}>{CAT[c]}</option>)}
            </select></div>
          <div><label>المبلغ</label><input type="number" min="0" step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></div>
          <div><label>طريقة الاستلام خارج النظام</label>
            <select value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>
              {Object.entries(METHOD).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select></div>
          <div><label>التاريخ</label><input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></div>
        </div>
        <div className="row" style={{ marginTop: 10 }}>
          <label className="row" style={{ margin: 0 }}>
            <input type="checkbox" style={{ width: 'auto' }} checked={form.anonymous}
              onChange={(e) => setForm({ ...form, anonymous: e.target.checked })} /> متبرع مجهول (يظهر «فاعل خير»)
          </label>
          {form.category === 'waqf' && (
            <label className="row" style={{ margin: 0 }}>
              <input type="checkbox" style={{ width: 'auto' }} checked={form.is_principal}
                onChange={(e) => setForm({ ...form, is_principal: e.target.checked })} /> أصل وقف محفوظ (ألغِه لعائد وقفي قابل للصرف)
            </label>
          )}
        </div>
        <h4>تخصيص على مشاريع (اختياري — يجب أن يساوي المجموع مبلغ التبرع)</h4>
        {splits.map((s, i) => (
          <div className="row" key={i} style={{ marginBottom: 8 }}>
            <select style={{ maxWidth: 300 }} value={s.project_id}
              onChange={(e) => setSplits(splits.map((x, j) => j === i ? { ...x, project_id: e.target.value } : x))}>
              <option value="">اختر مشروعًا…</option>
              {(projects.data || []).map((p) => <option key={p.id} value={p.id}>{p.name} ({CAT[p.category_restriction]})</option>)}
            </select>
            <input style={{ maxWidth: 160 }} type="number" min="0" step="0.01" placeholder="المبلغ" value={s.amount}
              onChange={(e) => setSplits(splits.map((x, j) => j === i ? { ...x, amount: e.target.value } : x))} />
            <button className="btn small ghost" onClick={() => setSplits(splits.filter((_, j) => j !== i))}>حذف</button>
          </div>
        ))}
        <div className="row">
          <button className="btn small ghost" onClick={() => setSplits([...splits, { project_id: '', amount: '' }])}>+ إضافة تخصيص</button>
          {splits.length > 0 && <span className="small-text muted">مجموع التخصيص: {fmt(splitSum, fund.currency)} / التبرع: {fmt(toMinor(form.amount), fund.currency)}</span>}
        </div>
        <button className="btn" style={{ marginTop: 14 }} onClick={create}>تسجيل التبرع وإصدار إيصال</button>
      </div>

      <div className="card">
        <div className="spread no-print"><h3>سجل التبرعات</h3>
          <input style={{ maxWidth: 280 }} placeholder="بحث بالاسم أو الهاتف أو الإيصال…" value={q}
            onChange={(e) => setQ(e.target.value)} /></div>
        <State loading={loading} error={error} empty={!!data && data.length === 0} />
        <div style={{ overflowX: 'auto' }}><table>
          <thead><tr><th>التاريخ</th><th>المتبرع</th><th>الفئة</th><th>المبلغ</th><th>الطريقة</th><th>الإيصال</th><th className="no-print"></th></tr></thead>
          <tbody>
            {(data || []).map((d) => (
              <tr key={d.id} style={d.voided ? { opacity: .45, textDecoration: 'line-through' } : {}}>
                <td>{d.date}</td>
                <td>{d.anonymous ? 'فاعل خير' : d.donor_name || 'فاعل خير'}
                  {d.is_principal ? <span className="badge gold" style={{ marginInlineStart: 6 }}>أصل وقف</span> : null}</td>
                <td><span className="badge">{CAT[d.category]}</span></td>
                <td>{fmt(d.amount_minor, fund.currency)}</td>
                <td>{METHOD[d.method]}</td><td dir="ltr">{d.receipt_code}</td>
                <td className="no-print"><div className="row">
                  <button className="btn small ghost" onClick={async () => setReceipt(await api<R>(`/api/donations/${d.id}/receipt`))}>إيصال QR</button>
                  {!d.voided && <button className="btn small danger" onClick={() => voidDonation(d)}>إلغاء</button>}
                </div></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </div>

      {receipt && (
        <div className="modal-bg" onClick={() => setReceipt(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="receipt">
              <h2 style={{ color: 'var(--green)' }}>وقف — إيصال تبرع</h2>
              <p>{receipt.fund_name}</p>
              <p><b>{fmt(receipt.amount_minor, receipt.currency)}</b> · {CAT[receipt.category]} · {receipt.date}</p>
              <p>المتبرع: {receipt.anonymous ? 'فاعل خير' : receipt.donor_display}</p>
              <img src={receipt.qr_data_url} alt="QR" width={220} height={220} />
              <p dir="ltr"><b>{receipt.receipt_code}</b></p>
              <p className="small-text muted">تحقق علني: /fund/{receipt.slug}</p>
              <p className="small-text muted">{receipt.disclaimer}</p>
            </div>
            <div className="row no-print" style={{ marginTop: 14, justifyContent: 'center' }}>
              <button className="btn" onClick={() => window.print()}>طباعة</button>
              <button className="btn ghost" onClick={() => setReceipt(null)}>إغلاق</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Expenses({ fund, notify }: { fund: R; notify: (m: string, e?: boolean) => void }) {
  const [filter, setFilter] = useState('');
  const { data, error, loading, reload } = useLoad(
    () => api<R[]>(`/api/expenses${filter ? `?status=${filter}` : ''}`), [filter]);
  const projects = useLoad(() => api<R[]>('/api/projects'));
  const [form, setForm] = useState({
    title: '', expense_category: 'poor', source_category: 'zakat', amount: '',
    project_id: '', beneficiary_category: 'poor_families', recorder_name: '', date: todayStr(), receipt_note: '',
  });
  const [approver, setApprover] = useState<Record<number, string>>({});

  const create = async () => {
    try {
      const r = await api<R>('/api/expenses', {
        method: 'POST',
        body: {
          ...form, amount_minor: toMinor(form.amount),
          project_id: form.project_id ? Number(form.project_id) : undefined,
        },
      });
      notify(r.warning ? String(r.warning) : r.status === 'approved'
        ? 'تم تسجيل المصروف واعتماده تلقائيًا (مبلغ صغير)'
        : `تم التسجيل — بانتظار ${r.required_approvals} معتمِد`);
      setForm({ ...form, title: '', amount: '', receipt_note: '' });
      reload();
    } catch (e) { notify((e as Error).message, true); }
  };
  const act = async (e: R, action: string) => {
    try {
      await api(`/api/expenses/${e.id}/${action}`, {
        method: 'POST', body: { approver_name: approver[e.id] || '' },
      });
      notify(action === 'pay' ? 'تم تسجيل الدفع' : action === 'approve' ? 'تم الاعتماد' : 'تم الرفض');
      reload();
    } catch (err) { notify((err as Error).message, true); }
  };

  return (
    <div className="grid">
      <h1>المصروفات والاعتماد</h1>
      <div className="disclaimer small-text">
        حدود الاعتماد: حتى {fmt(fund.small_threshold_minor, fund.currency)} اعتماد تلقائي ·
        حتى {fmt(fund.medium_threshold_minor, fund.currency)} معتمِد واحد ·
        فوق ذلك معتمِدان مختلفان. لا يمكن للمسجّل اعتماد مصروفه.
        أموال الزكاة لا تُصرف إلا على فئات مستحقة.
      </div>
      <div className="card no-print">
        <h3>تسجيل مصروف</h3>
        <div className="form-grid">
          <div><label>العنوان</label><input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></div>
          <div><label>المبلغ</label><input type="number" min="0" step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></div>
          <div><label>مصدر التمويل</label>
            <select value={form.source_category} onChange={(e) => setForm({ ...form, source_category: e.target.value })}>
              {['zakat', 'sadaqah', 'waqf', 'general'].map((c) => <option key={c} value={c}>{CAT[c]}</option>)}
            </select></div>
          <div><label>فئة المصروف</label>
            <select value={form.expense_category} onChange={(e) => setForm({ ...form, expense_category: e.target.value })}>
              {Object.entries(EXP_CAT).map(([k, v]) => (
                <option key={k} value={k}>{v}{(fund.zakat_eligible || []).includes(k) ? ' ✓ زكاة' : ''}</option>
              ))}
            </select></div>
          <div><label>المشروع (اختياري)</label>
            <select value={form.project_id} onChange={(e) => setForm({ ...form, project_id: e.target.value })}>
              <option value="">بدون مشروع</option>
              {(projects.data || []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select></div>
          <div><label>فئة المستفيدين (بدون بيانات شخصية)</label>
            <select value={form.beneficiary_category} onChange={(e) => setForm({ ...form, beneficiary_category: e.target.value })}>
              {Object.entries(BEN).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select></div>
          <div><label>اسم المسجّل</label><input value={form.recorder_name} onChange={(e) => setForm({ ...form, recorder_name: e.target.value })} placeholder="أمين الصندوق" /></div>
          <div><label>التاريخ</label><input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></div>
          <div><label>ملاحظة الفاتورة/الإيصال</label><input value={form.receipt_note} onChange={(e) => setForm({ ...form, receipt_note: e.target.value })} /></div>
        </div>
        <button className="btn" style={{ marginTop: 14 }} onClick={create}>تسجيل المصروف</button>
      </div>

      <div className="card">
        <div className="spread no-print"><h3>سجل المصروفات</h3>
          <select style={{ maxWidth: 220 }} value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">كل الحالات</option>
            {['pending', 'approved', 'paid', 'rejected'].map((s) => <option key={s} value={s}>{STATUS[s]}</option>)}
          </select></div>
        <State loading={loading} error={error} empty={!!data && data.length === 0} />
        <div style={{ overflowX: 'auto' }}><table>
          <thead><tr><th>التاريخ</th><th>العنوان</th><th>الفئة / المصدر</th><th>المبلغ</th><th>الحالة</th><th>المسجّل / المعتمِدون</th><th className="no-print">إجراء</th></tr></thead>
          <tbody>
            {(data || []).filter((e) => !e.voided).map((e) => (
              <tr key={e.id}>
                <td>{e.date}</td><td>{e.title}<div className="small-text muted">{BEN[e.beneficiary_category]}</div></td>
                <td>{EXP_CAT[e.expense_category]}<div className="small-text muted">من {CAT[e.source_category]}</div></td>
                <td>{fmt(e.amount_minor, fund.currency)}</td>
                <td><span className={`badge ${e.status === 'pending' ? 'gold' : e.status === 'rejected' ? 'red' : ''}`}>{STATUS[e.status]}</span>
                  {e.status === 'pending' && <div className="small-text muted">{(e.approvals || []).length}/{e.required_approvals} اعتماد</div>}</td>
                <td className="small-text">{e.recorder_name}
                  {(e.approvals || []).map((a: R, i: number) => <div key={i} className="muted">✓ {a.name} · {a.date}</div>)}</td>
                <td className="no-print">
                  {e.status === 'pending' && (
                    <div className="row">
                      <input style={{ maxWidth: 150 }} placeholder="اسم المعتمِد" value={approver[e.id] || ''}
                        onChange={(ev) => setApprover({ ...approver, [e.id]: ev.target.value })} />
                      <button className="btn small" onClick={() => act(e, 'approve')}>اعتماد</button>
                      <button className="btn small danger" onClick={() => act(e, 'reject')}>رفض</button>
                    </div>
                  )}
                  {e.status === 'approved' && <button className="btn small gold" onClick={() => act(e, 'pay')}>تسجيل الدفع</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table></div>
        <p className="small-text muted">ملاحظة: الاعتماد يُسجَّل باسم المعتمِد داخل حساب الصندوق الواحد (نموذج لجنة صغيرة) — راجع القيود في README.</p>
      </div>
    </div>
  );
}

function Pledges({ fund, notify }: { fund: R; notify: (m: string, e?: boolean) => void }) {
  const { data, error, loading, reload } = useLoad(() => api<R[]>('/api/pledges'));
  const projects = useLoad(() => api<R[]>('/api/projects'));
  const [form, setForm] = useState({
    donor_name: '', donor_phone: '', category: 'sadaqah', amount: '', frequency: 'monthly',
    start_date: todayStr(), periods: '12', project_id: '', anonymous: false,
  });
  const [pay, setPay] = useState<Record<number, string>>({});
  const create = async () => {
    try {
      await api('/api/pledges', {
        method: 'POST',
        body: {
          ...form, amount_minor: toMinor(form.amount), periods: Number(form.periods),
          project_id: form.project_id ? Number(form.project_id) : undefined,
        },
      });
      notify('تم إنشاء التعهد'); reload();
    } catch (e) { notify((e as Error).message, true); }
  };
  const fulfill = async (p: R) => {
    try {
      const r = await api<R>(`/api/pledges/${p.id}/fulfill`, {
        method: 'POST', body: { amount_minor: toMinor(pay[p.id] || ''), method: 'cash' },
      });
      notify(`تم الوفاء — إيصال ${(r.donation as R).receipt_code}`);
      reload();
    } catch (e) { notify((e as Error).message, true); }
  };
  const periodBadge = (s: string) => ({
    paid: 'مدفوعة', partial: 'جزئية', due: 'مستحقة اليوم', overdue: 'متأخرة', upcoming: 'قادمة',
  } as Record<string, string>)[s] || s;

  return (
    <div className="grid">
      <h1>التعهدات الدورية</h1>
      <div className="card no-print">
        <h3>تعهد جديد</h3>
        <div className="form-grid">
          <div><label>اسم المتعهد</label><input value={form.donor_name} onChange={(e) => setForm({ ...form, donor_name: e.target.value })} /></div>
          <div><label>الهاتف</label><input dir="ltr" value={form.donor_phone} onChange={(e) => setForm({ ...form, donor_phone: e.target.value })} /></div>
          <div><label>الفئة</label>
            <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
              {['zakat', 'sadaqah', 'waqf', 'general'].map((c) => <option key={c} value={c}>{CAT[c]}</option>)}
            </select></div>
          <div><label>مبلغ كل فترة</label><input type="number" min="0" step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></div>
          <div><label>التكرار</label>
            <select value={form.frequency} onChange={(e) => setForm({ ...form, frequency: e.target.value })}>
              <option value="monthly">شهري</option><option value="weekly">أسبوعي</option>
            </select></div>
          <div><label>تاريخ البدء</label><input type="date" value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value })} /></div>
          <div><label>عدد الفترات</label><input type="number" min="1" max="120" value={form.periods} onChange={(e) => setForm({ ...form, periods: e.target.value })} /></div>
          <div><label>المشروع (اختياري)</label>
            <select value={form.project_id} onChange={(e) => setForm({ ...form, project_id: e.target.value })}>
              <option value="">بدون مشروع</option>
              {(projects.data || []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select></div>
        </div>
        <label className="row" style={{ marginTop: 10 }}>
          <input type="checkbox" style={{ width: 'auto' }} checked={form.anonymous}
            onChange={(e) => setForm({ ...form, anonymous: e.target.checked })} /> مجهول علنًا (فاعل خير)
        </label>
        <button className="btn" style={{ marginTop: 10 }} onClick={create}>إنشاء التعهد</button>
      </div>
      <State loading={loading} error={error} empty={!!data && data.length === 0} />
      {(data || []).map((p) => (
        <div className="card" key={p.id}>
          <div className="spread">
            <h3 style={{ margin: 0 }}>{p.anonymous ? 'فاعل خير' : p.donor_name || 'فاعل خير'}
              <span className="badge" style={{ marginInlineStart: 8 }}>{CAT[p.category]}</span>
              <span className={`badge ${p.schedule.overdue_count ? 'red' : 'gold'}`} style={{ marginInlineStart: 6 }}>
                {STATUS[p.status] || p.status}{p.schedule.overdue_count ? ` · ${p.schedule.overdue_count} متأخرة` : ''}
              </span></h3>
            <span className="muted small-text">{fmt(p.amount_minor, fund.currency)} / {p.frequency === 'monthly' ? 'شهر' : 'أسبوع'} × {p.periods}</span>
          </div>
          <div className="spread" style={{ margin: '10px 0 6px' }}>
            <span>المدفوع {fmt(p.schedule.paid_minor, fund.currency)} من {fmt(p.schedule.total_minor, fund.currency)}</span>
            <b>{p.schedule.completion_pct}%</b>
          </div>
          <Progress pct={p.schedule.completion_pct} />
          <div className="row" style={{ marginTop: 10 }}>
            {p.schedule.periods.slice(0, 14).map((per: R) => (
              <span key={per.index} className={`badge ${per.state === 'overdue' ? 'red' : per.state === 'paid' ? '' : 'grey'}`}
                title={per.due_date}>{per.due_date} · {periodBadge(per.state)}</span>
            ))}
            {p.schedule.periods.length > 14 && <span className="muted small-text">…و{p.schedule.periods.length - 14} فترة أخرى</span>}
          </div>
          {p.status === 'active' && (
            <div className="row no-print" style={{ marginTop: 12 }}>
              <input style={{ maxWidth: 180 }} type="number" min="0" step="0.01" placeholder="مبلغ الوفاء"
                value={pay[p.id] || ''} onChange={(e) => setPay({ ...pay, [p.id]: e.target.value })} />
              <button className="btn small" onClick={() => fulfill(p)}>تسجيل وفاء (ينشئ تبرعًا مرتبطًا)</button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function Reports({ fund, notify }: { fund: R; notify: (m: string, e?: boolean) => void }) {
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const { data, error, loading } = useLoad(
    () => api<R>(`/api/reports/summary?year=${year}`), [year]);
  const [phone, setPhone] = useState('');
  const [statement, setStatement] = useState<R | null>(null);
  const logs = useLoad(async () => ({
    audit: await api<R[]>('/api/audit'),
    notifications: await api<R[]>('/api/notifications'),
    ledger: await api<R>('/api/ledger'),
  }));
  const dl = async (path: string, name: string) => {
    try { await downloadCsv(path, name); } catch (e) { notify((e as Error).message, true); }
  };
  const lookup = async () => {
    try { setStatement(await api<R>(`/api/donor-statement?phone=${encodeURIComponent(phone)}`)); }
    catch (e) { notify((e as Error).message, true); }
  };
  return (
    <div className="grid">
      <div className="spread"><h1>التقارير</h1>
        <div className="row no-print">
          <input style={{ maxWidth: 110 }} type="number" value={year} onChange={(e) => setYear(e.target.value)} />
          <button className="btn small ghost" onClick={() => dl('/api/reports/donations.csv', 'waqf-donations.csv')}>CSV التبرعات</button>
          <button className="btn small ghost" onClick={() => dl('/api/reports/expenses.csv', 'waqf-expenses.csv')}>CSV المصروفات</button>
          <button className="btn small ghost" onClick={() => dl(`/api/reports/annual.csv?year=${year}`, `waqf-annual-${year}.csv`)}>CSV السنوي</button>
          <button className="btn small" onClick={() => window.print()}>طباعة</button>
        </div></div>
      <State loading={loading} error={error} />
      {data && <>
        <div className="grid kpis">
          <div className="card kpi"><span>وارد {year}</span><b>{fmt(data.total_in_minor, fund.currency)}</b></div>
          <div className="card kpi"><span>صادر معتمد {year}</span><b>{fmt(data.total_out_minor, fund.currency)}</b></div>
          <div className="card kpi"><span>الرصيد</span><b>{fmt(data.balance_minor, fund.currency)}</b></div>
          <div className="card kpi"><span>نسبة المصروفات</span><b>{data.expense_ratio_pct}%</b></div>
        </div>
        <Balances balances={data.balances} currency={fund.currency} />
        <div className="grid two">
          <div className="card"><h3>حسب الشهر</h3>
            {data.by_month.length === 0 && <div className="empty">لا بيانات لهذه السنة.</div>}
            <table><thead><tr><th>الشهر</th><th>وارد</th><th>صادر</th></tr></thead><tbody>
              {data.by_month.map((m: R) => (
                <tr key={m.month}><td>{m.month}</td><td>{fmt(m.in_minor, fund.currency)}</td><td>{fmt(m.out_minor, fund.currency)}</td></tr>
              ))}
            </tbody></table>
          </div>
          <div className="card"><h3>أكبر المشاريع صرفًا · المستفيدون (أعداد مجهّلة)</h3>
            <table><tbody>
              {data.top_projects.map((t: R) => (
                <tr key={t.project_id}><td>{t.name}</td><td>{fmt(t.spent_minor, fund.currency)}</td></tr>
              ))}
              {data.beneficiaries.map((b: R) => (
                <tr key={b.category}><td>{BEN[b.category] || b.category} ({b.count} عملية)</td><td>{fmt(b.total_minor, fund.currency)}</td></tr>
              ))}
            </tbody></table>
            <p className="small-text muted">لا تُحفظ أي بيانات شخصية للمستفيدين في النظام أصلًا — فئات وأعداد فقط.</p>
          </div>
        </div>
      </>}
      <div className="card">
        <h3>كشف حساب متبرع (للمدير — برقم الهاتف)</h3>
        <div className="row no-print">
          <input style={{ maxWidth: 240 }} dir="ltr" placeholder="0599…" value={phone} onChange={(e) => setPhone(e.target.value)} />
          <button className="btn small" onClick={lookup}>بحث</button>
          {statement && <button className="btn small ghost" onClick={() => window.print()}>طباعة الكشف</button>}
        </div>
        {statement && (
          <div style={{ marginTop: 12 }}>
            <p><b>{statement.donor_name || '—'}</b> · {statement.phone} · المجموع: <b>{fmt(statement.total_minor, fund.currency)}</b></p>
            <table><tbody>
              {statement.donations.map((d: R) => (
                <tr key={d.id}><td>{d.date}</td><td>{CAT[d.category]}</td><td dir="ltr">{d.receipt_code}</td><td>{fmt(d.amount_minor, fund.currency)}</td></tr>
              ))}
            </tbody></table>
            <p className="small-text muted">{statement.disclaimer}</p>
          </div>
        )}
      </div>
      {logs.data && (
        <div className="grid two">
          <div className="card"><h3>سجل الشفافية (سلسلة التجزئة)</h3>
            <span className={`badge ${logs.data.ledger.chain.valid ? '' : 'red'}`}>
              {logs.data.ledger.chain.valid ? `✓ سليمة — ${logs.data.ledger.chain.entries} قيد` : '⚠ مكسورة'}
            </span>
            <table><tbody>
              {logs.data.ledger.entries.slice(0, 8).map((e: R) => (
                <tr key={e.seq}><td>#{e.seq}</td><td>{e.type}</td>
                  <td className="hash">{String(e.hash).slice(0, 16)}…</td></tr>
              ))}
            </tbody></table>
          </div>
          <div className="card"><h3>سجل التدقيق والإشعارات</h3>
            <table><tbody>
              {logs.data.audit.slice(0, 6).map((a: R) => (
                <tr key={a.id}><td>{a.action}</td><td className="small-text muted">{a.detail}</td></tr>
              ))}
              {logs.data.notifications.slice(0, 4).map((n: R) => (
                <tr key={`n${n.id}`}><td>إشعار ({n.channel})</td><td className="small-text muted">{n.message}</td></tr>
              ))}
            </tbody></table>
            <p className="small-text muted">الإشعارات تُسجَّل فقط حاليًا؛ قنوات واتساب/SMS قابلة للربط لاحقًا وغير مفعّلة.</p>
          </div>
        </div>
      )}
    </div>
  );
}

function ZakatCalc({ notify }: { notify: (m: string, e?: boolean) => void }) {
  const [form, setForm] = useState({
    cash: '', trade: '', other: '', debts: '', goldGrams: '', goldPrice: '',
    silverGrams: '', silverPrice: '', basis: 'gold',
  });
  const [result, setResult] = useState<R | null>(null);
  const set = (k: string, v: string) => setForm({ ...form, [k]: v });
  const calc = async () => {
    try {
      setResult(await api<R>('/api/public/zakat-calc', {
        method: 'POST',
        body: {
          cash_minor: toMinor(form.cash), trade_goods_minor: toMinor(form.trade),
          other_assets_minor: toMinor(form.other), debts_minor: toMinor(form.debts),
          gold_grams: parseFloat(form.goldGrams) || 0,
          gold_price_per_gram_minor: toMinor(form.goldPrice),
          silver_grams: parseFloat(form.silverGrams) || 0,
          silver_price_per_gram_minor: toMinor(form.silverPrice),
          nisab_basis: form.basis,
        },
      }));
    } catch (e) { notify((e as Error).message, true); }
  };
  return (
    <div className="grid" style={{ maxWidth: 760, margin: '0 auto' }}>
      <h1>حاسبة الزكاة (تقديرية)</h1>
      <div className="disclaimer">
        حاسبة تقديرية مساعدة فقط — <b>ليست فتوى ولا استشارة مالية</b>. الزكاة 2.5% من صافي المال
        إذا بلغ النصاب (85 غرام ذهب أو 595 غرام فضة) ومرّ عليه الحول (سنة قمرية).
        أدخل سعر الغرام الحالي بنفسك؛ راجع أهل العلم الموثوقين لحالتك.
      </div>
      <div className="card">
        <div className="form-grid">
          <div><label>نقد ومدخرات</label><input type="number" min="0" value={form.cash} onChange={(e) => set('cash', e.target.value)} /></div>
          <div><label>عروض تجارة</label><input type="number" min="0" value={form.trade} onChange={(e) => set('trade', e.target.value)} /></div>
          <div><label>أصول زكوية أخرى</label><input type="number" min="0" value={form.other} onChange={(e) => set('other', e.target.value)} /></div>
          <div><label>ديون مستحقة تُخصم</label><input type="number" min="0" value={form.debts} onChange={(e) => set('debts', e.target.value)} /></div>
          <div><label>ذهب (غرام)</label><input type="number" min="0" value={form.goldGrams} onChange={(e) => set('goldGrams', e.target.value)} /></div>
          <div><label>سعر غرام الذهب</label><input type="number" min="0" value={form.goldPrice} onChange={(e) => set('goldPrice', e.target.value)} /></div>
          <div><label>فضة (غرام)</label><input type="number" min="0" value={form.silverGrams} onChange={(e) => set('silverGrams', e.target.value)} /></div>
          <div><label>سعر غرام الفضة</label><input type="number" min="0" value={form.silverPrice} onChange={(e) => set('silverPrice', e.target.value)} /></div>
          <div><label>أساس النصاب</label>
            <select value={form.basis} onChange={(e) => set('basis', e.target.value)}>
              <option value="gold">الذهب (85 غرام)</option>
              <option value="silver">الفضة (595 غرام)</option>
            </select></div>
        </div>
        <button className="btn" style={{ marginTop: 14 }} onClick={calc}>احسب التقدير</button>
        {result && (
          <div style={{ marginTop: 16 }}>
            <table><tbody>
              <tr><td>إجمالي الأصول</td><td>{fmt(result.assets_minor)}</td></tr>
              <tr><td>بعد خصم الديون (الصافي)</td><td>{fmt(result.net_minor)}</td></tr>
              <tr><td>النصاب ({result.nisab_basis === 'gold' ? '85غ ذهب' : '595غ فضة'})</td><td>{fmt(result.nisab_minor)}</td></tr>
              <tr><td>بلغ النصاب؟</td><td>{result.above_nisab ? 'نعم' : 'لا — لا زكاة تقديريًا'}</td></tr>
              <tr><td><b>الزكاة التقديرية (2.5%)</b></td><td><b style={{ color: 'var(--green)', fontSize: 20 }}>{fmt(result.zakat_minor)}</b></td></tr>
            </tbody></table>
            <p className="small-text muted">{result.disclaimer}</p>
          </div>
        )}
      </div>
    </div>
  );
}

function Settings({ fund, setFund, notify }: { fund: R; setFund: (f: R) => void; notify: (m: string, e?: boolean) => void }) {
  const [form, setForm] = useState({
    name: fund.name, city: fund.city || '', currency: fund.currency,
    small: toMajor(fund.small_threshold_minor), medium: toMajor(fund.medium_threshold_minor),
    donor_display: fund.donor_display || 'initials',
  });
  const [eligible, setEligible] = useState<string[]>(fund.zakat_eligible || []);
  const save = async () => {
    try {
      const r = await api<R>('/api/settings', {
        method: 'PUT',
        body: {
          name: form.name, city: form.city, currency: form.currency,
          small_threshold_minor: toMinor(form.small), medium_threshold_minor: toMinor(form.medium),
          donor_display: form.donor_display, zakat_eligible: eligible,
        },
      });
      setFund(r.fund); notify('تم حفظ الإعدادات');
    } catch (e) { notify((e as Error).message, true); }
  };
  return (
    <div className="grid" style={{ maxWidth: 820 }}>
      <h1>إعدادات الصندوق</h1>
      <div className="disclaimer small-text"><b>تنبيه:</b> {DISCLAIMER}</div>
      <div className="card">
        <div className="form-grid">
          <div><label>اسم الصندوق</label><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
          <div><label>المدينة</label><input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} /></div>
          <div><label>العملة</label>
            <select value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })}>
              <option value="ILS">شيكل ₪</option><option value="JOD">دينار أردني</option>
              <option value="USD">دولار</option><option value="EUR">يورو</option><option value="SAR">ريال سعودي</option>
            </select></div>
          <div><label>صفحة الشفافية العامة</label>
            <input dir="ltr" readOnly value={`/fund/${fund.slug}`} /></div>
          <div><label>حد الاعتماد التلقائي (حتى)</label><input type="number" min="0" value={form.small} onChange={(e) => setForm({ ...form, small: e.target.value })} /></div>
          <div><label>حد معتمِد واحد (حتى) — فوقه معتمِدان</label><input type="number" min="0" value={form.medium} onChange={(e) => setForm({ ...form, medium: e.target.value })} /></div>
          <div><label>عرض أسماء المتبرعين علنًا</label>
            <select value={form.donor_display} onChange={(e) => setForm({ ...form, donor_display: e.target.value })}>
              <option value="initials">الأحرف الأولى (موصى به)</option>
              <option value="full">الاسم الكامل (المجهول يبقى «فاعل خير»)</option>
            </select></div>
        </div>
        <h4>فئات المصروف المستحقة للزكاة</h4>
        <div className="row">
          {Object.entries(EXP_CAT).map(([k, v]) => (
            <label key={k} className="row" style={{ margin: 0 }}>
              <input type="checkbox" style={{ width: 'auto' }} checked={eligible.includes(k)}
                onChange={(e) => setEligible(e.target.checked ? [...eligible, k] : eligible.filter((x) => x !== k))} /> {v}
            </label>
          ))}
        </div>
        <button className="btn" style={{ marginTop: 16 }} onClick={save}>حفظ الإعدادات</button>
      </div>
    </div>
  );
}

function PublicFund({ slug, go }: { slug: string; go: (p: string) => void }) {
  const { data, error, loading } = useLoad(() => api<R>(`/api/public/fund/${encodeURIComponent(slug)}`), [slug]);
  return (
    <>
      <div className="topbar">
        <span className="logo">وقف · Waqf</span>
        <div className="row no-print">
          <a href="/zakat"><button className="btn ghost small" style={{ color: '#fff', borderColor: '#fff' }}>حاسبة الزكاة</button></a>
          <a href="/"><button className="btn gold small">الرئيسية</button></a>
        </div>
      </div>
      <div className="section">
        <State loading={loading} error={error} />
        {data && (
          <div className="grid">
            <div className="spread">
              <div><h1 style={{ marginBottom: 4 }}>{data.fund.name}</h1>
                <span className="muted">{data.fund.city} · صفحة شفافية عامة</span></div>
              <span className={`badge ${data.chain.valid ? '' : 'red'}`} style={{ fontSize: 14, padding: '6px 14px' }}>
                {data.chain.valid
                  ? `✓ سلسلة السجل موثّقة (${data.chain.entries} قيد SHA-256)`
                  : `⚠ سلسلة السجل مكسورة عند القيد ${data.chain.broken_at}`}
              </span>
            </div>
            <div className="disclaimer small-text">{data.disclaimer}</div>
            <Balances balances={data.balances} currency={data.fund.currency} />
            <div className="grid two">
              <div className="card"><h3>المشاريع</h3>
                {data.projects.length === 0 && <div className="empty">لا مشاريع منشورة بعد.</div>}
                {data.projects.map((p: R) => (
                  <div key={p.id} style={{ marginBottom: 14 }}>
                    <div className="spread"><b>{p.name}</b>
                      <span className="muted small-text">{fmt(p.progress.allocated_minor, data.fund.currency)} / {fmt(p.goal_minor, data.fund.currency)} · {p.progress.pct}%</span></div>
                    <Progress pct={p.progress.pct} />
                    <span className="small-text muted">{p.description}</span>
                  </div>
                ))}
              </div>
              <div className="card"><h3>المستفيدون (فئات وأعداد فقط)</h3>
                {data.beneficiaries.length === 0 && <div className="empty">لا مصروفات معتمدة بعد.</div>}
                <table><tbody>
                  {data.beneficiaries.map((b: R) => (
                    <tr key={b.category}><td>{BEN[b.category] || b.category}</td>
                      <td>{b.count} عملية</td><td>{fmt(b.total_minor, data.fund.currency)}</td></tr>
                  ))}
                </tbody></table>
                <p className="small-text muted">لا بيانات شخصية للمستفيدين أو المتبرعين المجهولين في هذه الصفحة.</p>
              </div>
            </div>
            <div className="card"><h3>أحدث قيود السجل العام</h3>
              <div style={{ overflowX: 'auto' }}><table>
                <thead><tr><th>#</th><th>النوع</th><th>التفاصيل</th><th>المبلغ</th><th>بصمة القيد</th></tr></thead>
                <tbody>
                  {data.recent_ledger.map((e: R) => (
                    <tr key={e.seq}>
                      <td>{e.seq}</td>
                      <td>{e.type === 'donation' ? 'تبرع' : e.type === 'donation_void' ? 'إلغاء تبرع'
                        : e.type.startsWith('expense') ? 'مصروف' : e.type}</td>
                      <td className="small-text">
                        {e.data.donor && <>{e.data.donor} · {CAT[e.data.category] || e.data.category} · </>}
                        {e.data.title && <>{e.data.title} · {EXP_CAT[e.data.expense_category] || ''} · من {CAT[e.data.source_category] || ''} · </>}
                        {e.data.date}
                      </td>
                      <td>{fmt(e.data.amount_minor, data.fund.currency)}</td>
                      <td className="hash">{String(e.hash).slice(0, 18)}…</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
              <p className="small-text muted">
                كل قيد مرتبط ببصمة القيد السابق (SHA-256)؛ أي تعديل رجعي يكسر السلسلة ويظهر هنا فورًا.
              </p>
            </div>
            <button className="btn ghost no-print" onClick={() => { window.location.href = '/'; }}>إنشاء صندوقك على وقف</button>
            <span className="muted small-text" style={{ display: 'none' }}>{typeof go}</span>
          </div>
        )}
      </div>
    </>
  );
}
