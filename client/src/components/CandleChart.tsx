import { useEffect, useRef, useState } from 'react';
import { ColorType, createChart, type IChartApi, type ISeriesApi, type UTCTimestamp } from 'lightweight-charts';
import { api, type CandleResponse, type ChartInterval, type MarketQuote } from '../api/client';
import { formatPct, formatUsd, tone } from '../format';

const INTERVALS: ChartInterval[] = ['1H', '24H', '1W', '1M'];

interface Props {
  coins: MarketQuote[];
  coinId: string;
  onCoinChange: (coinId: string) => void;
}

/** Interactive candlestick chart with 1H / 24H / 1W / 1M toggles. Candles are built by the server. */
export function CandleChart({ coins, coinId, onCoinChange }: Props) {
  const [interval, setInterval] = useState<ChartInterval>('24H');
  const [data, setData] = useState<CandleResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;
    const chart = createChart(containerRef.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: '#8b95a7' },
      grid: { vertLines: { color: 'rgba(255,255,255,0.04)' }, horzLines: { color: 'rgba(255,255,255,0.04)' } },
      rightPriceScale: { borderColor: 'rgba(255,255,255,0.08)' },
      timeScale: { borderColor: 'rgba(255,255,255,0.08)', timeVisible: true, secondsVisible: false },
      crosshair: { mode: 1 },
      // Let the mouse wheel scroll the page; drag to pan, pinch/axis-drag to zoom.
      handleScroll: { mouseWheel: false, pressedMouseMove: true },
      handleScale: { mouseWheel: false, axisPressedMouseMove: true, pinch: true },
    });
    seriesRef.current = chart.addCandlestickSeries({
      upColor: '#16c784', downColor: '#ea3943', borderVisible: false, wickUpColor: '#16c784', wickDownColor: '#ea3943',
    });
    chartRef.current = chart;
    return () => chart.remove();
  }, []);

  useEffect(() => {
    let cancelled = false;
    let firstLoad = true;
    // New coin/interval: drop the previous series so it can never be shown under the new name.
    setData(null);
    seriesRef.current?.setData([]);
    const load = async () => {
      setLoading(true);
      try {
        const res = await api.candles(coinId, interval);
        if (cancelled) return;
        setData(res);
        setError(null);
        seriesRef.current?.applyOptions({ priceFormat: { type: 'price', precision: res.precision, minMove: 1 / 10 ** res.precision } });
        seriesRef.current?.setData(res.candles.map((c) => ({ ...c, time: c.time as UTCTimestamp })));
        if (firstLoad) chartRef.current?.timeScale().fitContent(); // background refreshes keep the user's zoom/pan
        firstLoad = false;
      } catch (err) {
        if (!cancelled) setError((err as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    const id = window.setInterval(load, 60_000); // matches the server's poll cadence
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [coinId, interval]);

  const stats = data?.stats;
  return (
    <section className="card chart-card">
      <header className="card__header">
        <div className="chart-card__title">
          <select value={coinId} onChange={(e) => onCoinChange(e.target.value)} aria-label="Select coin">
            {coins.map((c) => (
              <option key={c.id} value={c.id}>{c.name} ({c.symbol})</option>
            ))}
          </select>
          {stats && (
            <span className="chart-card__price">
              {formatUsd(stats.close)} <span className={`badge ${tone(stats.changePct)}`}>{formatPct(stats.changePct)}</span>
            </span>
          )}
        </div>
        <div className="segmented" role="tablist" aria-label="Time interval">
          {INTERVALS.map((i) => (
            <button key={i} role="tab" aria-selected={i === interval} className={i === interval ? 'active' : ''} onClick={() => setInterval(i)}>
              {i}
            </button>
          ))}
        </div>
      </header>
      {stats && (
        <div className="chart-card__stats">
          <span>O <b>{formatUsd(stats.open)}</b></span>
          <span>H <b>{formatUsd(stats.high)}</b></span>
          <span>L <b>{formatUsd(stats.low)}</b></span>
          <span>C <b>{formatUsd(stats.close)}</b></span>
          {data?.source === 'simulated' && <span className="pill pill--warn">simulated: CoinGecko unavailable</span>}
          {loading && <span className="muted">updating…</span>}
        </div>
      )}
      {error && <div className="error-banner">{error}</div>}
      <div ref={containerRef} className="chart-card__canvas" />
    </section>
  );
}
