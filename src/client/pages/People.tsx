import { Select } from '../components/Select';
import { useQuery } from '@tanstack/react-query';
import { FileSpreadsheet, Printer } from 'lucide-react';
import { useMemo, useState } from 'react';
import { LEVELS, competency, domainRollup, monthLabel, monthsBetween, successful, type Assignment, type Person } from '../../shared/people';
import { workbook } from '../../shared/xlsx';
import { api, formatDate } from '../api';
import { BarChart, KpiTile, saveFile } from '../components/charts';
import { Banner, Button, Card, PageTitle, Skeleton, cx, inputSized } from '../components/ui';

// Service Quality: Competency (S16). Utilization (S15) is in Utilization.tsx.

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Riyadh' });
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function usePeople() {
  return useQuery({ queryKey: ['stats-people'], queryFn: () => api<{ people: Person[]; assignments: Assignment[] }>('/stats/people') });
}

export function Competency() {
  const people = usePeople();
  const [service, setService] = useState('');
  const [person, setPerson] = useState('');
  const [role, setRole] = useState('');
  const data = people.data;
  const comp = useMemo(() => (data ? competency(data.people.filter((p) => !role || p.crew_role === role), data.assignments) : null), [data, role]);
  const domains = useMemo(() => (data ? domainRollup(data.assignments) : []), [data]);
  const trend = useMemo(() => {
    const ok = (data?.assignments ?? []).filter(successful);
    if (!ok.length) return [];
    const months = monthsBetween(ok.reduce((m, a) => (a.start_date < m ? a.start_date : m), ok[0].start_date), today());
    return months.map((m) => ({ key: m, label: monthLabel(m), value: ok.filter((a) => a.start_date.startsWith(m)).length, ids: [] as string[] }));
  }, [data]);
  const cards = (comp?.cards ?? []).filter((c) => (!person || c.id === person) && (!service || c.perService.some((x) => x.service === service)));
  const exportXlsx = () => comp && saveFile(`competency-${today()}.xlsx`, workbook('Competency', ['Person', 'Role', ...comp.services, 'Successful jobs', 'Fail %', 'NPT per job'],
    comp.cards.map((c) => [c.name, c.role, ...comp.services.map((s) => c.perService.find((x) => x.service === s)?.jobs ?? 0), c.totalJobs, c.failPct, c.nptPerJob]), [22, 18, ...comp.services.map(() => 10), 10, 7, 9]), XLSX);
  return (
    <section aria-labelledby="comp-title">
      <PageTitle aside={
        <div className="flex flex-wrap gap-2 print:hidden">
          <Button size="sm" onClick={() => window.print()}><Printer aria-hidden className="size-4" />Print</Button>
          <Button size="sm" onClick={exportXlsx} disabled={!comp}><FileSpreadsheet aria-hidden className="size-4" />XLSX</Button>
        </div>
      }><span id="comp-title">Competency</span></PageTitle>
      <p className="-mt-3 mb-4 text-sm text-text-muted">Experience per person and service, counted from completed jobs without a failure: under 10 Basic, 10–19 Intermediate, 20–29 Advance, 30 or more Expert.</p>
      {people.isPending && <Skeleton className="h-96" />}
      {people.isError && <Banner tone="danger">{people.error.message}</Banner>}
      {comp && data && (
        <>
          <div className="mb-4 flex flex-wrap gap-2 print:hidden">
            <Select aria-label="Service" className={inputSized('h-(--layout-control-sm) w-56')} value={service} onChange={(e) => setService(e.target.value)}><option value="">All services</option>{comp.services.map((s) => <option key={s}>{s}</option>)}</Select>
            <Select aria-label="Person" className={inputSized('h-(--layout-control-sm) w-52')} value={person} onChange={(e) => setPerson(e.target.value)}><option value="">All people</option>{data.people.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</Select>
            <Select aria-label="Role" className={inputSized('h-(--layout-control-sm) w-48')} value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="">All roles</option><option value="slickline_supervisor">Supervisors</option><option value="slickline_operator">Operators</option><option value="assistant_operator">Assistant operators</option><option value="helper">Helpers</option>
            </Select>
          </div>
          <dl className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">{comp.overview.map((o) => <KpiTile key={o.level} label={o.level} value={o.count} note="person-service pairs" />)}</dl>
          <div className="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card>
              <h2 className="label-caps mb-2 text-text-muted">Bench strength</h2>
              <p className="mb-2 text-xs text-text-subtle">Services with one person or nobody at Advance or Expert are a coverage gap.</p>
              <ul className="space-y-1 text-sm">
                {comp.coverage.filter((x) => !service || x.service === service).map((x) => (
                  <li key={x.service} className="flex items-center gap-2"><span className={cx('min-w-0 flex-1 truncate', x.gap && 'font-semibold text-warning')}>{x.gap ? '⚠ ' : ''}{x.service}</span>
                    <span className="font-mono text-xs">{x.advancePlus} at Advance+</span></li>
                ))}
              </ul>
            </Card>
            <Card>
              <h2 className="label-caps mb-2 text-text-muted">Close to the next level</h2>
              {!comp.nearThreshold.length ? <p className="text-sm text-text-subtle">Nobody is within two jobs of a new level.</p> : (
                <ul className="space-y-1 text-sm">{comp.nearThreshold.filter((x) => !service || x.service === service).slice(0, 15).map((x, i) => <li key={i}>{x.name} · {x.service}: <span className="font-mono">{x.toNext}</span> job{x.toNext === 1 ? '' : 's'} from the next level ({x.level} now)</li>)}</ul>
              )}
            </Card>
          </div>
          <div className="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
            <BarChart title="Successful crew jobs by service domain" horizontal buckets={domains.map((d) => ({ key: d.domain, label: `${d.domain} (${d.people} people)`, value: d.jobs, ids: [] }))} />
            <BarChart title="Successful crew jobs per month" buckets={trend} />
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {cards.map((c) => (
              <Card key={c.id}>
                <div className="mb-2 flex items-baseline gap-2"><h3 className="flex-1 font-semibold">{c.name}</h3><span className="font-mono text-xs text-text-muted">{c.totalJobs} jobs</span></div>
                <p className="mb-2 text-xs text-text-subtle">Fail {c.failPct ?? '—'}% · NPT per job {c.nptPerJob ?? '—'} h</p>
                {!c.perService.length ? <p className="text-sm text-text-subtle">No completed jobs yet.</p> : (
                  <ul className="space-y-1 text-sm">
                    {c.perService.filter((x) => !service || x.service === service).sort((a, b) => b.jobs - a.jobs).map((x) => (
                      <li key={x.service} className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate">{x.service}</span>
                        <span className={cx('label-caps rounded-pill px-2 py-0.5', x.level === 'Expert' ? 'bg-success-subtle text-success' : x.level === 'Advance' ? 'bg-info-subtle text-info' : x.level === 'Intermediate' ? 'bg-warning-subtle text-warning' : 'bg-neutral-subtle text-neutral')}>{x.level}</span>
                        <span className="w-6 text-right font-mono text-xs">{x.jobs}</span></li>
                    ))}
                  </ul>
                )}
              </Card>
            ))}
          </div>
          <p className="mt-3 text-xs text-text-subtle">Levels: {LEVELS.map((l) => `${l.label} ${l.min}+`).join(' · ')}. Figures as of {formatDate(today())}.</p>
        </>
      )}
    </section>
  );
}
