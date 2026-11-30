import { useEffect, useMemo, useRef, useState } from 'react';
import { columnsFor, isNumeric, formatCell, highlight, REPORT_INTERVALS } from './report.js';

// The last report fetched, kept across view switches so coming back to the table is instant.
let cached = null;

const MAX_LISTED = 1000;   // distinct values shown in a filter checklist before asking to search

/**
 * The XLSX report as a table: one row per coin and interval, the same columns, number formats and
 * red/green cells as the sheet. Every column header has an Excel-like filter menu (sort, a value
 * checklist with search, min/max for numbers). Default order: Score ascending, buys on top.
 * Clicking a coin opens it in the chart view (`onOpen(symbol, interval)`).
 */
export default function ReportTable({ onOpen }) {
  const [report, setReport] = useState(cached);
  const [loading, setLoading] = useState(!cached);
  const [error, setError] = useState(null);
  const [sort, setSort] = useState({ key: 'score', dir: 'asc' });
  const [filters, setFilters] = useState({});       // column key -> { values: Set | null, min: '', max: '' }
  const [openFilter, setOpenFilter] = useState(null); // column key whose menu is open

  const load = () => {
    setLoading(true);
    fetch('/api/report')
      .then((r) => r.json())
      .then((data) => {
        if (data.error) throw new Error(data.error);
        cached = data;
        setReport(data);
        setError(null);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  };
  useEffect(() => { if (!cached) load(); }, []);

  const columns = useMemo(() => (report ? columnsFor(report.indicators) : []), [report]);
  // Cell text once per row, so filtering and the checklists compare what the user sees.
  const rows = useMemo(
    () => (report?.rows ?? []).map((source) => {
      const raw = { ...source };
      for (const col of columns) if (isNumeric(col) && raw[col.key] == null) raw[col.key] = NaN;
      return { raw, text: Object.fromEntries(columns.map((c) => [c.key, formatCell(c, raw[c.key])])) };
    }),
    [report, columns]
  );
  const colByKey = useMemo(() => Object.fromEntries(columns.map((c) => [c.key, c])), [columns]);

  const passes = (row, key) => {
    const f = filters[key];
    if (!f) return true;
    if (f.values && !f.values.has(row.text[key])) return false;
    if (isNumeric(colByKey[key]) && (f.min !== '' || f.max !== '')) {
      const v = row.raw[key];
      if (Number.isNaN(v)) return false;
      if (f.min !== '' && v < Number(f.min)) return false;
      if (f.max !== '' && v > Number(f.max)) return false;
    }
    return true;
  };
  /** Rows surviving every filter but the one on `except` (its checklist offers exactly those values, like Excel). */
  const filteredExcept = (except) => rows.filter((row) => columns.every((c) => c.key === except || passes(row, c.key)));
  const filtered = useMemo(() => filteredExcept(null), [rows, filters, columns]);   // eslint-disable-line react-hooks/exhaustive-deps

  const sorted = useMemo(() => {
    const col = colByKey[sort.key];
    if (!col) return filtered;
    const dir = sort.dir === 'asc' ? 1 : -1;
    const cmp = isNumeric(col)
      ? (a, b) => { const av = a.raw[sort.key], bv = b.raw[sort.key]; return Number.isNaN(av) - Number.isNaN(bv) || (av - bv) * dir; }   // NaN last either way
      : (a, b) => a.text[sort.key].localeCompare(b.text[sort.key]) * dir;
    return [...filtered].sort((a, b) => cmp(a, b) || a.raw.symbol.localeCompare(b.raw.symbol) || a.raw.interval.localeCompare(b.raw.interval));
  }, [filtered, sort, colByKey]);

  const setFilter = (key, f) => setFilters((cur) => {
    const next = { ...cur };
    if (!f || (!f.values && f.min === '' && f.max === '')) delete next[key]; else next[key] = f;
    return next;
  });
  const activeKeys = Object.keys(filters);
  const generated = report && new Date(report.generatedAt).toISOString().slice(11, 16);

  return (
    <section className="report">
      <div className="report-status">
        {loading && <span>loading report…</span>}
        {error && <span className="error">{error}</span>}
        {report && !loading && (
          <span>
            {filtered.length === rows.length ? `${rows.length} rows` : `${filtered.length} of ${rows.length} rows`}
            {' '}· {report.intervals.join(' · ')} · {report.indicators.map((part) => typeof part === 'string' ? part : `STOCH-RSI ${part.size}`).join(', ')}
            {report.notes?.ignored?.length > 0 && <> · ignored: {report.notes.ignored.join(', ')}</>}
            {report.notes?.missing?.map((entry) => (
              <span key={entry.label} title={entry.coins.join(', ')}> · no value for {entry.label} ({entry.coins.length} coins)</span>
            ))}
            {report.notes?.errors?.map((entry) => (
              <span key={entry.label} title={entry.messages.join('; ')}> · {entry.label}: {entry.messages.join('; ')}</span>
            ))}
            {activeKeys.length > 0 && <> · filtered on {activeKeys.map((k) => colByKey[k]?.header ?? k).join(', ')} <button className="link" onClick={() => setFilters({})}>clear all</button></>}
            {' '}· computed {generated} UTC <button className="link" onClick={load}>refresh</button>
          </span>
        )}
      </div>
      <div className="report-scroll">
        <table>
          <thead>
            <tr>
              {columns.map((col, i) => (
                <th key={col.key} className={`${isNumeric(col) ? 'num' : col.kind} ${filters[col.key] ? 'filtered' : ''} ${openFilter === col.key ? 'open' : ''}`}>
                  <span className="th-label" onClick={() => setSort((s) => ({ key: col.key, dir: s.key === col.key && s.dir === 'asc' ? 'desc' : 'asc' }))}>
                    {col.header}{sort.key === col.key && <span className="arrow">{sort.dir === 'asc' ? '▲' : '▼'}</span>}
                  </span>
                  <button className="funnel" title={`filter ${col.header}`} onClick={() => setOpenFilter((k) => (k === col.key ? null : col.key))}>⏷</button>
                  {openFilter === col.key && (
                    <FilterMenu
                      col={col}
                      alignRight={i > columns.length / 2}
                      filter={filters[col.key]}
                      candidates={filteredExcept(col.key)}
                      sort={sort}
                      onSort={(dir) => setSort({ key: col.key, dir })}
                      onChange={(f) => setFilter(col.key, f)}
                      onClose={() => setOpenFilter(null)}
                    />
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sorted.map(({ raw, text }) => (
              <tr key={`${raw.symbol}|${raw.interval}`}>
                {columns.map((col) => (
                  <td key={col.key} className={`${isNumeric(col) ? 'num' : col.kind} ${highlight(col, raw[col.key])}`}
                    title={col.closeTimeKey && raw[col.closeTimeKey] ? `Candle closed ${raw[col.closeTimeKey]} · ${raw[col.sourceKey]}` : undefined}>
                    {col.key === 'symbol'
                      ? <button className="link coin" title={`open ${raw.symbol} ${raw.interval} in the chart`} onClick={() => onOpen(raw.symbol, raw.interval)}>{text[col.key]}</button>
                      : text[col.key]}
                  </td>
                ))}
              </tr>
            ))}
            {report && !loading && sorted.length === 0 && (
              <tr><td colSpan={columns.length} className="empty">{rows.length ? 'no rows match the filters' : 'the candle store is empty — run KlineHistoryImportBitvavo first'}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/**
 * Excel-style filter menu of one column: sort buttons, min/max for numbers, and a checklist of
 * the distinct values (searchable; "Select all" works on the searched values). Changes apply at once.
 */
function FilterMenu({ col, alignRight, filter, candidates, sort, onSort, onChange, onClose }) {
  const [search, setSearch] = useState('');
  const ref = useRef(null);
  const numeric = isNumeric(col);

  // Close on a click outside or on Escape.
  useEffect(() => {
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose(); };
    const onKey = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [onClose]);

  // Distinct values of the rows the other filters leave, in column order (numbers numerically).
  const values = useMemo(() => {
    const seen = new Map();   // text -> raw (for numeric ordering)
    for (const r of candidates) if (!seen.has(r.text[col.key])) seen.set(r.text[col.key], r.raw[col.key]);
    const list = [...seen.entries()];
    list.sort(numeric
      ? ([, a], [, b]) => Number.isNaN(a) - Number.isNaN(b) || a - b
      : col.key === 'interval'
        ? ([a], [b]) => REPORT_INTERVALS.indexOf(a) - REPORT_INTERVALS.indexOf(b)   // 1d, 2d, 1W, 1M rather than alphabetical
        : ([a], [b]) => a.localeCompare(b));
    return list.map(([text]) => text);
  }, [candidates, col.key, numeric]);
  const needle = search.trim().toLowerCase();
  const shown = needle ? values.filter((v) => v.toLowerCase().includes(needle)) : values;
  const checked = (v) => !filter?.values || filter.values.has(v);
  const allShownChecked = shown.every(checked);
  const noneShownChecked = shown.every((v) => !checked(v));

  const update = (patch) => onChange({ values: filter?.values ?? null, min: filter?.min ?? '', max: filter?.max ?? '', ...patch });
  const setValues = (set) => update({ values: set.size === values.length && values.every((v) => set.has(v)) ? null : set });
  const toggle = (v) => {
    const set = new Set(filter?.values ?? values);
    set.has(v) ? set.delete(v) : set.add(v);
    setValues(set);
  };
  const toggleShown = () => {
    const set = new Set(filter?.values ?? values);
    if (allShownChecked) shown.forEach((v) => set.delete(v)); else shown.forEach((v) => set.add(v));
    setValues(set);
  };

  return (
    <div className={`filter-menu ${alignRight ? 'right' : ''}`} ref={ref} onClick={(e) => e.stopPropagation()}>
      <div className="fm-sort">
        <button className={sort.key === col.key && sort.dir === 'asc' ? 'active' : ''} onClick={() => onSort('asc')}>
          {numeric ? 'Sort smallest → largest' : 'Sort A → Z'}
        </button>
        <button className={sort.key === col.key && sort.dir === 'desc' ? 'active' : ''} onClick={() => onSort('desc')}>
          {numeric ? 'Sort largest → smallest' : 'Sort Z → A'}
        </button>
      </div>
      {numeric && (
        <div className="fm-range">
          <label>between</label>
          <input type="number" step="any" placeholder="min" value={filter?.min ?? ''} onChange={(e) => update({ min: e.target.value })} />
          <span className="muted">and</span>
          <input type="number" step="any" placeholder="max" value={filter?.max ?? ''} onChange={(e) => update({ max: e.target.value })} />
        </div>
      )}
      <input className="fm-search" placeholder="Search…" autoFocus value={search} onChange={(e) => setSearch(e.target.value)} />
      <ul className="fm-values">
        <li>
          <label className="check">
            <input type="checkbox" checked={allShownChecked && shown.length > 0}
              ref={(el) => { if (el) el.indeterminate = !allShownChecked && !noneShownChecked; }}
              onChange={toggleShown} />
            (Select all{needle ? ' search results' : ''})
          </label>
        </li>
        {shown.slice(0, MAX_LISTED).map((v) => (
          <li key={v}>
            <label className="check">
              <input type="checkbox" checked={checked(v)} onChange={() => toggle(v)} />
              {v === '' ? <span className="muted">(blank)</span> : v}
            </label>
          </li>
        ))}
        {shown.length > MAX_LISTED && <li className="muted">… {shown.length - MAX_LISTED} more — narrow with the search box</li>}
        {shown.length === 0 && <li className="muted">no values</li>}
      </ul>
      <div className="fm-actions">
        <button onClick={() => onChange(null)} disabled={!filter}>Clear filter</button>
        <button onClick={onClose}>Close</button>
      </div>
    </div>
  );
}
