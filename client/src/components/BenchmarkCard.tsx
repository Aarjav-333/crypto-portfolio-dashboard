import { useEffect, useRef, useState } from 'react';
import { ColorType, createChart, type IChartApi, type ISeriesApi } from 'lightweight-charts';
import { api, ApiError, type Benchmark } from '../api/client';
import { formatPct, tone } from '../format';

const WINDOWS = [7, 30, 90] as const;
const SERIES = [
  { key: 'portfolio', label: 'My portfolio', color: '#6c8cff' },
  { key: 'btc', label: 'BTC', color: '#f7931a' },
  { key: 'eth', label: 'ETH', color: '#8c8cf0' },
] as const;

/** Historical benchmark: the server replays current holdings vs. holding BTC or ETH. */
interface Props {
  /** Bumped by the parent when holdings change (e.g. a trade logged in chat), so the replay is refetched. */
  refreshKey: number;
}

export function BenchmarkCard({ refreshKey }: Props) {
  const [days, setDays] = useState<(typeof WINDOWS)[number]>(30);
  const [data, setData] = useState<Benchmark | null>(null);
  const [status, setStatus] = useState<string | null>('Loading history…');
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<Record<string, ISeriesApi<'Line'>>>({});

  useEffect(() => {
    if (!containerRef.current) return;
    const chart = createChart(containerRef.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: '#8b95a7' },
      grid: { vertLines: { visible: false }, horzLines: { color: 'rgba(255,255,255,0.04)' } },
      rightPriceScale: { borderColor: 'rgba(255,255,255,0.08)' },
      timeScale: { borderColor: 'rgba(255,255,255,0.08)' },
      handleScroll: { mouseWheel: false },
      handleScale: { mouseWheel: false },
    });
    SERIES.forEach((s) => {
      seriesRef.current[s.key] = chart.addLineSeries({ color: s.color, lineWidth: s.key === 'portfolio' ? 3 : 2, title: s.label, priceLineVisible: false });
    });
    chartRef.current = chart;
    return () => chart.remove();
  }, []);

  useEffect(() => {
    let cancelled = false;
    let retry: number | undefined;
    const load = async () => {
      try {
        const res = await api.benchmark(days);
        if (cancelled) return;
        setData(res);
        setStatus(null);
        SERIES.forEach((s) => seriesRef.current[s.key]?.setData(res.points.map((p) => ({ time: p.date, value: p[s.key] }))));
        chartRef.current?.timeScale().fitContent();
      } catch (err) {
        if (cancelled) return;
        // 5xx = backend starting up or CoinGecko rate limit (503). The server caches what it already
        // fetched, so retrying completes the series.
        if (err instanceof ApiError && err.status >= 500) {
          setStatus(err.status === 503 ? 'Fetching price history (CoinGecko rate limit), retrying shortly…' : 'Waiting for the server…');
          retry = window.setTimeout(load, err.status === 503 ? 20_000 : 5_000);
        } else setStatus((err as Error).message);
      }
    };
    setStatus('Loading history…');
    setData(null);
    SERIES.forEach((s) => seriesRef.current[s.key]?.setData([]));
    void load();
    return () => {
      cancelled = true;
      window.clearTimeout(retry);
    };
  }, [days, refreshKey]);

  return (
    <section className="card benchmark">
      <header className="card__header">
        <div>
          <h2>📈 Performance vs. benchmarks</h2>
          <span className="muted small">Current holdings replayed over the window, indexed to 100</span>
        </div>
        <div className="segmented">
          {WINDOWS.map((d) => (
            <button key={d} className={d === days ? 'active' : ''} onClick={() => setDays(d)}>{d}D</button>
          ))}
        </div>
      </header>
      {data && (
        <div className="benchmark__stats">
          <div><span className="label">Portfolio</span><b className={tone(data.returns.portfolioPct)}>{formatPct(data.returns.portfolioPct)}</b></div>
          <div><span className="label">BTC</span><b className={tone(data.returns.btcPct)}>{formatPct(data.returns.btcPct)}</b></div>
          <div><span className="label">ETH</span><b className={tone(data.returns.ethPct)}>{formatPct(data.returns.ethPct)}</b></div>
          <div><span className="label">Alpha vs BTC</span><b className={tone(data.alphaVsBtcPct)}>{formatPct(data.alphaVsBtcPct)}</b></div>
          <div><span className="label">Max drawdown</span><b className="down">{formatPct(data.maxDrawdownPct.portfolio)}</b></div>
        </div>
      )}
      {status && <div className="muted small">{status}</div>}
      <div ref={containerRef} className="benchmark__canvas" />
      <div className="legend">
        {SERIES.map((s) => <span key={s.key}><i style={{ background: s.color }} /> {s.label}</span>)}
      </div>
    </section>
  );
}
