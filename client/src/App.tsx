import { useEffect, useRef, useState } from 'react';
import { api } from './api/client';
import { AlertsPanel } from './components/AlertsPanel';
import { BenchmarkCard } from './components/BenchmarkCard';
import { CandleChart } from './components/CandleChart';
import { ChatAssistant } from './components/ChatAssistant';
import { PortfolioGrid } from './components/PortfolioGrid';
import { RebalanceSimulator } from './components/RebalanceSimulator';
import { TickerRibbon } from './components/TickerRibbon';
import { timeAgo } from './format';
import { usePolling } from './hooks/usePolling';

// The server polls CoinGecko every 60 s; the UI re-reads the server cache more often so updates appear promptly.
const UI_REFRESH_MS = 15_000;

export default function App() {
  const tickers = usePolling(api.tickers, UI_REFRESH_MS);
  const portfolio = usePolling(api.portfolio, UI_REFRESH_MS);
  const alerts = usePolling(api.alerts, UI_REFRESH_MS);
  const [coinId, setCoinId] = useState('bitcoin');
  const [showRebalance, setShowRebalance] = useState(false);
  const [holdingsVersion, setHoldingsVersion] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const [, forceTick] = useState(0);
  const seenTriggered = useRef<Set<number> | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);

  // Re-render every second so the "updated Xs ago" label stays fresh.
  useEffect(() => {
    const id = setInterval(() => forceTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, []);

  // Toast when the server reports a newly triggered alert.
  useEffect(() => {
    if (!alerts.data) return; // wait for the first response so existing alerts don't toast on load
    const list = alerts.data.alerts;
    const triggered = list.filter((a) => a.status === 'triggered');
    if (seenTriggered.current) {
      const fresh = triggered.filter((a) => !seenTriggered.current!.has(a.id));
      if (fresh.length) {
        setToast(`🔔 ${fresh.map((a) => `${a.symbol} is ${a.direction} $${a.targetPrice.toLocaleString()}`).join(' · ')}!`);
        if (toastTimer.current) clearTimeout(toastTimer.current); // an older timer must not cut a newer toast short
        toastTimer.current = setTimeout(() => setToast(null), 6000);
      }
    }
    seenTriggered.current = new Set(triggered.map((a) => a.id));
  }, [alerts.data]);

  const status = tickers.data?.status;
  const quotes = tickers.data?.quotes ?? [];
  const triggeredCount = alerts.data?.alerts.filter((a) => a.status === 'triggered').length ?? 0;

  const selectCoin = (id: string) => {
    setCoinId(id);
    document.getElementById('chart')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand__logo">◆</span> CryptoPulse <span className="muted">portfolio dashboard</span>
        </div>
        <div className="topbar__status">
          {status && (
            <span className={`pill ${status.stale ? 'pill--warn' : 'pill--live'}`} title={status.lastError ?? ''}>
              <span className="dot" /> {status.source === 'coingecko' ? 'CoinGecko' : 'Simulated'} · updated {timeAgo(status.lastUpdated)}
              {status.stale && ' · stale'}
            </span>
          )}
          <span className={`pill ${triggeredCount ? 'pill--alert' : ''}`}>🔔 {triggeredCount}</span>
        </div>
      </header>

      <TickerRibbon quotes={quotes} onSelect={selectCoin} />

      {(tickers.error || portfolio.error) && <div className="error-banner">Backend unreachable: {tickers.error ?? portfolio.error}</div>}

      <main className="layout">
        <div className="layout__main">
          <div id="chart">
            <CandleChart coins={quotes} coinId={coinId} onCoinChange={setCoinId} />
          </div>
          <PortfolioGrid portfolio={portfolio.data} onRebalance={() => setShowRebalance(true)} onSelectCoin={selectCoin} />
          <BenchmarkCard refreshKey={holdingsVersion} />
        </div>
        <aside className="layout__side">
          <ChatAssistant
            onAction={(type) => {
              if (type === 'alert_created') void alerts.refresh();
              if (type === 'trade_recorded') {
                void portfolio.refresh();
                setHoldingsVersion((v) => v + 1);
              }
            }}
          />
          <AlertsPanel alerts={alerts.data?.alerts ?? []} coins={quotes} onChange={() => void alerts.refresh()} />
        </aside>
      </main>

      {showRebalance && (
        <RebalanceSimulator
          onClose={() => {
            setShowRebalance(false);
            void portfolio.refresh();
          }}
        />
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
