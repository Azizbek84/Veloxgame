import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import './App.css';

type Tab = 'tap' | 'tasks' | 'auction' | 'upgrade' | 'friends' | 'profile';
type User = {
  id: string;
  username: string;
  firstName: string;
  photoUrl: string;
  coins: number;
  frozenCoins: number;
  dailyTapsUsed: number;
  dailyTapLimit: number;
  dailyTapDate: string;
  tapReward: number;
  activeTapPackageId: number | null;
  referralCode: string;
  referralCount: number;
  streakDays: number;
  lastStreakDate: string;
};
type Task = {
  id: number;
  title: string;
  description: string;
  type: 'channel' | 'visit' | 'ad';
  url: string;
  reward: number;
  completed: number;
  max_uses?: number;
};
type TapPackage = {
  id: number;
  title: string;
  image_url: string;
  reward_per_tap: number;
  daily_limit: number;
  price_coins: number;
};
type Listing = {
  id: number;
  seller_id?: string;
  seller_username?: string;
  seller_name?: string;
  coins: number;
  price_uzs: number;
  currency?: string;
  note?: string;
  status: string;
  role?: 'seller' | 'buyer';
  seller_trades?: number;
  seller_rating?: number | null;
  seller_rating_count?: number;
  dispute_reason?: string;
};
type Bootstrap = {
  user: User;
  missingChannels: { id: number; username: string; title: string; joined: boolean }[];
  adsToday: number;
  rateUzsPer1000Coins: number;
  referralLink: string;
  referralBonus: number;
  referralPercent: number;
  dailyBonus: number;
  tapPackages: TapPackage[];
  dailyClaimedToday: boolean;
};
type FloatingTap = { id: number; x: number; y: number };
type HistoryData = {
  transactions: { id: number | string; amount: number; kind: string; details: string; created_at: number }[];
  trades: { id: number; coins: number; price_uzs: number; currency?: string; status: string; created_at: number; role: string; dispute_reason?: string; rated: boolean }[];
};
type LeaderboardUser = { rank: number; id: string; username: string; firstName: string; coins: number; referralCount: number; isMe: boolean };
type ProfileView = 'overview' | 'promo' | 'transfer' | 'withdraw' | 'leaderboard';

function NavIcon({ name, active }: { name: string; active: boolean }) {
  const color = active ? '#62e7fb' : '#a3b4c8';
  const common = { fill: 'none', stroke: color, strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  if (name === 'tasks') return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="11" cy="13" r="8" {...common} />
      <path d="m7.5 13 2.2 2.2 4.8-5" {...common} />
      <circle cx="19" cy="5" r="2.2" fill="#f4a13a" />
    </svg>
  );
  if (name === 'tap') return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M5 16.8a9 9 0 0 1 13-11.6M7.6 18.8a6.5 6.5 0 0 1 9.2-9.2" {...common} />
      <circle cx="12" cy="13" r="3.1" {...common} />
      <path d="m12 13 6.7 6.7" {...common} />
    </svg>
  );
  if (name === 'auction') return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="m6 5 7 7m-3-9 7 7m-13 2 8-8m-4 12 7-7m-9 12h14" {...common} />
    </svg>
  );
  if (name === 'upgrade') return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="m13.2 2.8-8.1 11h6.1l-.5 7.4 8.2-11h-6.2z" {...common} />
    </svg>
  );
  if (name === 'friends') return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="9" cy="8" r="3" {...common} />
      <path d="M3.5 19c.4-3.2 2.2-5 5.5-5s5.1 1.8 5.5 5M16 5.5a3 3 0 0 1 0 5.8m1.2 2.9c2.1.6 3.2 2.1 3.3 4.8" {...common} />
    </svg>
  );
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="7.5" r="3.2" {...common} />
      <path d="M5.5 20c.3-4 2.4-6 6.5-6s6.2 2 6.5 6z" {...common} />
    </svg>
  );
}

declare global {
  interface Window {
    Telegram?: {
      WebApp: {
        initData: string;
        initDataUnsafe?: { user?: { id: number } };
        ready: () => void;
        expand: () => void;
        openLink?: (url: string) => void;
        openTelegramLink?: (url: string) => void;
      };
    };
  }
}

async function api<T>(url: string, options: RequestInit = {}): Promise<T> {
  const telegram = window.Telegram?.WebApp;
  const response = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(telegram?.initData ? { 'x-telegram-init-data': telegram.initData } : {}),
      ...(options.headers || {}),
    },
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'So‘rov bajarilmadi.');
  return data as T;
}

const format = (value: number) => Math.floor(value).toLocaleString('uz-UZ');
const tashkentDate = (timestamp: number) => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Tashkent',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
}).format(new Date(timestamp));
const statusName: Record<string, string> = {
  listed: 'Faol',
  awaiting_payment: 'To‘lov kutilmoqda',
  paid_review: 'Chek admin tekshiruvida',
  disputed: 'Nizoli',
  completed: 'Yakunlangan',
  cancelled: 'Bekor qilingan',
};
const transactionName: Record<string, string> = {
  task: 'Vazifa mukofoti',
  daily_bonus: 'Kunlik bonus',
  promo: 'Promokod bonusi',
  referral: 'Do‘st taklif bonusi',
  referral_commission: 'Do‘st faolligi bonusi',
  transfer_sent: 'Do‘stga coin yuborildi',
  transfer_received: 'Do‘stdan coin olindi',
  withdrawal: 'Coin yechish so‘rovi',
  withdrawal_refund: 'Yechish rad etildi · coin qaytarildi',
  auction_escrow: 'Sotuv e’loniga coin band qilindi',
  auction_refund: 'Bekor qilingan e’lon · coin qaytarildi',
  p2p_sale: 'P2P sotuv yakunlandi',
  p2p_refund: 'P2P xarid qaytarildi',
  admin_adjustment: 'Admin balansni o‘zgartirdi',
  admin_escrow_release: 'Admin muzlatilgan coinlarni qaytardi',
  tap_package_purchase: 'Kuchaytirish xaridi',
  auction_fee: 'P2P savdo komissiyasi',
};

function openLink(url: string) {
  if (url.startsWith('https://t.me/') && window.Telegram?.WebApp.openTelegramLink) {
    window.Telegram.WebApp.openTelegramLink(url);
  } else if (window.Telegram?.WebApp.openLink) {
    window.Telegram.WebApp.openLink(url);
  } else {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

function App() {
  const [data, setData] = useState<Bootstrap | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [listings, setListings] = useState<Listing[]>([]);
  const [myListings, setMyListings] = useState<Listing[]>([]);
  const [tab, setTab] = useState<Tab>('tap');
  const [selectedTapPackageId, setSelectedTapPackageId] = useState<number | null>(null);
  const [profileView, setProfileView] = useState<ProfileView>('overview');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [floatingTaps, setFloatingTaps] = useState<FloatingTap[]>([]);
  const [promoCode, setPromoCode] = useState('');
  const [transferCode, setTransferCode] = useState('');
  const [transferAmount, setTransferAmount] = useState('');
  const [withdrawCoins, setWithdrawCoins] = useState('');
  const [payoutMethod, setPayoutMethod] = useState<'card' | 'phone'>('card');
  const [payoutNumber, setPayoutNumber] = useState('');
  const [payoutName, setPayoutName] = useState('');
  const [auctionCoins, setAuctionCoins] = useState('');
  const [auctionPrice, setAuctionPrice] = useState('');
  const [auctionPayout, setAuctionPayout] = useState('');
  const [auctionCurrency, setAuctionCurrency] = useState('UZS');
  const [auctionNote, setAuctionNote] = useState('');
  const [showListingForm, setShowListingForm] = useState(false);
  const [payment, setPayment] = useState<{ listingId: number; priceUzs: number; currency: string; payout: string } | null>(null);
  const [proofData, setProofData] = useState('');
  const [disputeListingId, setDisputeListingId] = useState<number | null>(null);
  const [disputeText, setDisputeText] = useState('');
  const [history, setHistory] = useState<HistoryData>({ transactions: [], trades: [] });
  const [leaderboard, setLeaderboard] = useState<LeaderboardUser[]>([]);
  const [leaderboardType, setLeaderboardType] = useState<'coins' | 'referrals'>('coins');
  const [startedTasks, setStartedTasks] = useState<Record<number, number>>({});
  const tapQueue = useRef<Promise<void>>(Promise.resolve());
  const pendingTapCosts = useRef(0);

  const refresh = useCallback(async () => {
    const bootstrap = await api<Bootstrap>('/api/bootstrap');
    setData(bootstrap);
    if (!bootstrap.missingChannels.length) {
      const result = await api<{ tasks: Task[] }>('/api/tasks');
      setTasks(result.tasks);
    }
  }, []);

  useEffect(() => {
    window.Telegram?.WebApp.ready();
    window.Telegram?.WebApp.expand();
    refresh().catch((error: unknown) => setNotice(error instanceof Error ? error.message : 'Serverga ulanib bo‘lmadi.'));
  }, [refresh]);

  useEffect(() => {
    if (tab === 'auction') {
      api<{ listings: Listing[]; mine: Listing[] }>('/api/auction')
        .then((r) => { setListings(r.listings); setMyListings(r.mine); })
        .catch((error: unknown) => setNotice(error instanceof Error ? error.message : 'Auction yuklanmadi.'));
      api<HistoryData>('/api/history').then(setHistory).catch((error: unknown) => {
        setNotice(error instanceof Error ? error.message : 'Tarix yuklanmadi.');
      });
    }
    if (tab === 'profile') {
      api<HistoryData>('/api/history').then(setHistory).catch((error: unknown) => {
        setNotice(error instanceof Error ? error.message : 'Tarix yuklanmadi.');
      });
    }
    if (tab === 'friends' || (tab === 'profile' && profileView === 'leaderboard')) {
      const type = tab === 'friends' ? leaderboardType : 'coins';
      const limit = tab === 'profile' ? '&limit=100' : '';
      api<{ users: LeaderboardUser[] }>(`/api/leaderboard?type=${type}${limit}`)
        .then((result) => setLeaderboard(result.users))
        .catch((error: unknown) => setNotice(error instanceof Error ? error.message : 'Reyting yuklanmadi.'));
    }
  }, [tab, leaderboardType, profileView]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const run = async (action: () => Promise<void>, refreshAfter = true) => {
    setBusy(true);
    setNotice('');
    try {
      await action();
      if (refreshAfter) await refresh();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Xatolik yuz berdi.');
    } finally {
      setBusy(false);
    }
  };

  const checkChannels = () => run(async () => {
    const result = await api<{ joined: boolean }>('/api/channels/check', { method: 'POST', body: '{}' });
    if (!result.joined) throw new Error('Hali obuna bo‘lmagan kanallaringiz bor.');
    setNotice('Obuna tasdiqlandi. Velox’ga xush kelibsiz!');
  });

  const tap = (event: MouseEvent<HTMLButtonElement>) => {
    const tapCost = user.tapReward;
    if (dailyTapsRemaining < pendingTapCosts.current + tapCost) {
      setNotice('Kunlik bosish limitingiz tugadi.');
      return;
    }
    pendingTapCosts.current += tapCost;
    const rect = event.currentTarget.getBoundingClientRect();
    const id = Date.now() + Math.random();
    setFloatingTaps((current) => [...current.slice(-5), {
      id,
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    }]);
    window.setTimeout(() => {
      setFloatingTaps((current) => current.filter((item) => item.id !== id));
    }, 850);
    tapQueue.current = tapQueue.current.then(async () => {
      try {
        const result = await api<{
          coins: number;
          daily_taps_used: number;
          daily_tap_limit: number;
          daily_tap_date: string;
          reward: number;
        }>(
          '/api/tap',
          { method: 'POST', body: '{}' },
        );
        setData((current) => current ? {
          ...current,
          user: {
            ...current.user,
            coins: result.coins,
            dailyTapsUsed: result.daily_taps_used,
            dailyTapLimit: result.daily_tap_limit,
            dailyTapDate: result.daily_tap_date,
            tapReward: result.reward,
          },
        } : current);
      } catch (error) {
        setNotice(error instanceof Error ? error.message : 'Tanga qo‘shilmadi.');
      } finally {
        pendingTapCosts.current -= tapCost;
      }
    });
  };

  const buyTapPackage = (tapPackage: TapPackage) => {
    run(async () => {
      await api(`/api/tap-packages/${tapPackage.id}/purchase`, { method: 'POST', body: '{}' });
      setSelectedTapPackageId(null);
      setTab('tap');
      setNotice(`${tapPackage.title} tarifi faollashtirildi.`);
    });
  };

  const startTask = (task: Task) => run(async () => {
    const result = await api<{ url: string }>(`/api/tasks/${task.id}/start`, { method: 'POST', body: '{}' });
    setStartedTasks((current) => ({ ...current, [task.id]: Date.now() }));
    openLink(result.url);
    setNotice(task.type === 'channel' ? 'Obuna bo‘lgach, “Tekshirish”ni bosing.' : '10 soniyadan keyin vazifani tekshirishingiz mumkin.');
  });

  const completeTask = (task: Task) => run(async () => {
    const result = await api<{ coins: number; reward: number }>(`/api/tasks/${task.id}/complete`, {
      method: 'POST',
      body: '{}',
    });
    setNotice(`Vazifa bajarildi: +${format(result.reward)} coin`);
    setStartedTasks((current) => {
      const next = { ...current };
      delete next[task.id];
      return next;
    });
  });

  const claimDaily = () => run(async () => {
    const result = await api<{ reward: number; streakDays: number }>('/api/daily/claim', {
      method: 'POST',
      body: '{}',
    });
    setNotice(`Kunlik bonus olindi: +${format(result.reward)} coin`);
  });

  const redeemPromo = () => run(async () => {
    const result = await api<{ reward: number }>('/api/promos/redeem', {
      method: 'POST',
      body: JSON.stringify({ code: promoCode }),
    });
    setPromoCode('');
    setNotice(`Promokod qabul qilindi: +${format(result.reward)} coin`);
  });

  const transfer = () => run(async () => {
    const result = await api<{ sent: number }>('/api/transfer', {
      method: 'POST',
      body: JSON.stringify({ code: transferCode, amount: Number(transferAmount) }),
    });
    setTransferCode('');
    setTransferAmount('');
    setNotice(`${format(result.sent)} coin yuborildi.`);
  });

  const withdraw = () => run(async () => {
    const result = await api<{ id: number; payoutUzs: number }>('/api/withdrawals', {
      method: 'POST',
      body: JSON.stringify({
        coins: Number(withdrawCoins),
        payout: { type: payoutMethod, number: payoutNumber.trim(), holderName: payoutName.trim() },
      }),
    });
    setPayoutNumber('');
    setPayoutName('');
    setWithdrawCoins('');
    setNotice(`#${result.id} so‘rov yuborildi. Taxminiy to‘lov: ${format(result.payoutUzs)} so‘m.`);
  });

  const createListing = () => run(async () => {
    await api('/api/auction', {
      method: 'POST',
      body: JSON.stringify({
        coins: Number(auctionCoins),
        priceUzs: Number(auctionPrice),
        payout: auctionPayout,
        currency: auctionCurrency,
        note: auctionNote,
      }),
    });
    setAuctionCoins('');
    setAuctionPrice('');
    setAuctionPayout('');
    setAuctionNote('');
    setShowListingForm(false);
    setNotice('E’lon auksionga joylandi. Tangalar xarid yakunlanguncha band qilindi.');
  });

  const buyListing = (listingId: number) => run(async () => {
    const result = await api<{ listingId: number; priceUzs: number; currency: string; payout: string }>(
      `/api/auction/${listingId}/buy`,
      { method: 'POST', body: '{}' },
    );
    setPayment(result);
    setProofData('');
    setNotice('Sotuvchiga to‘lov qiling, keyin tasdiqlashga yuboring.');
  });

  const selectProof = (file?: File) => {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024 || !['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(file.type)) {
      setNotice('Chek JPG, PNG, WEBP yoki PDF bo‘lishi va 5 MB dan oshmasligi kerak.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setProofData(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => setNotice('Chek faylini o‘qib bo‘lmadi.');
    reader.readAsDataURL(file);
  };

  const confirmPayment = () => {
    if (!payment || !proofData) {
      setNotice('Davom etishdan oldin to‘lov chekini yuklang.');
      return;
    }
    void run(async () => {
      await api(`/api/auction/${payment.listingId}/proof`, {
        method: 'POST',
        body: JSON.stringify({ proof: proofData }),
      });
      setPayment(null);
      setProofData('');
      setNotice('To‘lov tekshirishga yuborildi. Admin tasdiqlagach coinlar hisobingizga tushadi.');
    });
  };

  const cancelListing = (id: number) => run(async () => {
    await api(`/api/auction/${id}/cancel`, { method: 'POST', body: '{}' });
    setNotice('Buyurtma bekor qilindi. E’lon holati yangilandi.');
  });

  const openDispute = (id: number) => run(async () => {
    await api(`/api/auction/${id}/dispute`, {
      method: 'POST',
      body: JSON.stringify({ reason: disputeText }),
    });
    setDisputeListingId(null);
    setDisputeText('');
    setNotice('Nizo admin ko‘rib chiqishiga yuborildi.');
  });

  const rateTrade = (id: number, score: number) => run(async () => {
    await api(`/api/auction/${id}/rating`, {
      method: 'POST',
      body: JSON.stringify({ score }),
    });
    setHistory(await api<HistoryData>('/api/history'));
    setNotice('Savdo baholandi. Rahmat!');
  });

  const invite = async () => {
    if (!data?.referralLink) {
      setNotice('Bot username .env faylida hali sozlanmagan.');
      return;
    }
    if (window.Telegram?.WebApp.openTelegramLink) {
      window.Telegram.WebApp.openTelegramLink(
        `https://t.me/share/url?url=${encodeURIComponent(data.referralLink)}&text=${encodeURIComponent('VeloxGame’da menga qo‘shiling!')}`,
      );
      setNotice('Do‘st taklif qilish oynasi ochildi.');
      return;
    }
    try {
      await navigator.clipboard.writeText(data.referralLink);
      setNotice(`Taklif havolasi nusxalandi. Har yangi do‘st uchun ${format(data.referralBonus)} coin beriladi.`);
    } catch {
      setNotice(data.referralLink);
    }
  };

  if (!data) {
    return <main className="loading-screen"><img src="/velox.png" alt="Velox" /><p>{notice || 'Velox yuklanmoqda…'}</p></main>;
  }

  const user = data.user;
  const tapsUsedToday = user.dailyTapDate === tashkentDate(now) ? user.dailyTapsUsed : 0;
  const dailyTapsRemaining = Math.max(0, user.dailyTapLimit - tapsUsedToday);
  const selectedTapPackage = data.tapPackages.find((tapPackage) => tapPackage.id === selectedTapPackageId);
  const withdrawAmount = Number(withdrawCoins);
  const normalizedPayoutNumber = payoutNumber.trim().replace(/[\s()-]/g, '');
  const validPayoutNumber = payoutMethod === 'card'
    ? /^\d{16,19}$/.test(normalizedPayoutNumber)
    : /^\+?\d{9,15}$/.test(normalizedPayoutNumber);
  const validPayoutName = payoutName.trim().length >= 3 && payoutName.trim().length <= 80;
  const withdrawEstimate = Number.isSafeInteger(withdrawAmount) && withdrawAmount > 0
    ? Math.floor(withdrawAmount / 1000 * data.rateUzsPer1000Coins)
    : 0;
  const openProfileView = (view: ProfileView) => {
    setProfileView(view);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <main className={`app-shell${tab === 'tasks' ? ' app-shell-tasks' : ''}`}>
      <header className={`topbar${tab === 'tasks' ? ' topbar-tasks' : ''}`}>
        {tab === 'tasks' ? (
          <div className="tasks-balance">
            <img className="tasks-avatar" src={user.photoUrl || '/velox.png'} alt="" />
            <b>{format(user.coins)}</b>
            <img className="tasks-balance-coin" src="/velox.png" alt="coin" />
          </div>
        ) : (
          <>
            <img className="brand-logo" src="/velox.png" alt="Velox" />
            <div className="brand-copy"><b>VELOX</b><span>O‘yna · Top · Ulash</span></div>
            <div className="header-balance"><img src="/velox.png" alt="" /><b>{format(user.coins)}</b>{user.frozenCoins > 0 && <span className="frozen-badge" title="Band qilingan coinlar">🔒{format(user.frozenCoins)}</span>}</div>
          </>
        )}
      </header>

      {data.missingChannels.length > 0 ? (
        <section className="join-gate panel">
          <div className="lock-icon">⌑</div>
          <h1>Majburiy obuna</h1>
          <p>Velox’dan foydalanish uchun quyidagi kanallarga obuna bo‘ling.</p>
          <div className="channel-list">
            {data.missingChannels.map((channel) => (
              <div className="channel-row" key={channel.id}>
                <span className="channel-speaker">◖</span>
                <b>@{channel.username}</b>
                <button className="button button-small" onClick={() => openLink(`https://t.me/${channel.username}`)}>Kanalga o‘tish</button>
              </div>
            ))}
          </div>
          <button className="button button-wide" disabled={busy} onClick={checkChannels}>Tekshirish</button>
        </section>
      ) : (
        <>
          {notice && <button className="notice" onClick={() => setNotice('')} aria-label="Xabarni yopish">{notice} <span>×</span></button>}

          <section className={`page-content${tab === 'tasks' ? ' tasks-content' : ''}`}>
            {tab === 'tap' && (
              <section className="tap-page">
                <div className="tap-balance"><span>Balansingiz</span><b><img src="/velox.png" alt="" />{format(user.coins)}</b></div>
                <button className="coin-button" onClick={tap} disabled={dailyTapsRemaining <= 0} aria-label={`${format(user.tapReward)} coin olish`}>
                  <span className="coin-ring"><img src="/velox.png" alt="Velox coin" /></span>
                  {floatingTaps.map((item) => (
                    <span
                      className="tap-plus"
                      key={item.id}
                      style={{ left: item.x, top: item.y }}
                    >
                      +{format(user.tapReward)}
                    </span>
                  ))}
                </button>
                <div className="tap-limit">
                  <div className="limit-line"><span>Kunlik limit</span><b>{format(dailyTapsRemaining)}/{format(user.dailyTapLimit)}</b></div>
                  <div className="progress-track"><div style={{ width: `${Math.min(100, (dailyTapsRemaining / user.dailyTapLimit) * 100)}%` }} /></div>
                </div>
              </section>
            )}

            {tab === 'upgrade' && (
              <section className="upgrade-page">
                <h1>Kuchaytirish</h1>
                {selectedTapPackage ? (
                  <article className="upgrade-detail-card">
                    <button className="upgrade-back" onClick={() => setSelectedTapPackageId(null)}>← Orqaga</button>
                    <div className="upgrade-detail-logo">
                      <img
                        src={selectedTapPackage.image_url || '/velox.png'}
                        alt={selectedTapPackage.title}
                        onError={(event) => { event.currentTarget.src = '/velox.png'; }}
                      />
                    </div>
                    <div className="upgrade-detail-row"><span>Nomi:</span><b>{selectedTapPackage.title}</b></div>
                    <div className="upgrade-detail-row"><span>Kunlik limit:</span><b>{format(selectedTapPackage.daily_limit)}</b></div>
                    <div className="upgrade-detail-row"><span>Bir martalik bosish:</span><b className="upgrade-reward">+{format(selectedTapPackage.reward_per_tap)}</b></div>
                    <div className="upgrade-detail-price"><span>Narxi:</span><b><img src="/velox.png" alt="" />{format(selectedTapPackage.price_coins)} coin</b></div>
                    <button
                      className="upgrade-purchase"
                      disabled={busy || user.activeTapPackageId === selectedTapPackage.id || user.coins < selectedTapPackage.price_coins}
                      onClick={() => buyTapPackage(selectedTapPackage)}
                    >
                      {user.activeTapPackageId === selectedTapPackage.id
                        ? 'FAOL'
                        : user.coins < selectedTapPackage.price_coins ? 'COIN YETARLI EMAS' : 'SOTIB OLISH'}
                    </button>
                  </article>
                ) : (
                  <div className={`upgrade-offer-list${data.tapPackages.length === 1 ? ' upgrade-offer-list-single' : ''}`}>
                    {data.tapPackages.length ? data.tapPackages.map((tapPackage) => (
                      <article className="upgrade-offer-card" key={tapPackage.id}>
                        <div className="upgrade-offer-logo">
                          <img
                            src={tapPackage.image_url || '/velox.png'}
                            alt={tapPackage.title}
                            onError={(event) => { event.currentTarget.src = '/velox.png'; }}
                          />
                        </div>
                        <div className="upgrade-offer-name"><span>Nomi:</span><b>{tapPackage.title}</b></div>
                        <div className="upgrade-offer-price"><img src="/velox.png" alt="" /><b>{format(tapPackage.price_coins)} COIN</b></div>
                        <button className="upgrade-view" onClick={() => setSelectedTapPackageId(tapPackage.id)}>KO‘RISH</button>
                      </article>
                    )) : <p className="upgrade-empty">Hozircha faol kuchaytirish yo‘q.</p>}
                  </div>
                )}
              </section>
            )}

            {tab === 'tasks' && (
              <section className="tasks-page">
                <div className="tasks-heading"><h1>Vazifalar</h1><span>{tasks.filter((task) => !task.completed).length}</span></div>
                <div className="task-list">
                  {tasks.map((task) => {
                    const startedAt = startedTasks[task.id];
                    const canCheck = Boolean(startedAt && now - startedAt >= 10000);
                    return (
                      <article className={`task-card task-card-${task.type}`} key={task.id}>
                        <div className={`task-icon task-icon-${task.type}`} aria-hidden="true">{task.type === 'channel' ? '◖' : task.type === 'ad' ? '▣' : '↗'}</div>
                        <div className="task-copy">
                          <b>{task.title}</b>
                          {task.description && <span>{task.description}</span>}
                          <strong>+{format(task.reward)} coin</strong>
                        </div>
                        {task.completed ? <span className="completed-badge">Bajarildi</span> : startedAt ? (
                          <button className="button button-small task-action" disabled={busy || (!canCheck && task.type !== 'channel')} onClick={() => completeTask(task)}>
                            {task.type === 'channel' ? 'Tekshirish' : canCheck ? 'Tekshirish' : `${Math.max(1, Math.ceil((10000 - (now - startedAt)) / 1000))}s`}
                          </button>
                        ) : <button className="button button-small task-action" disabled={busy} onClick={() => startTask(task)}>{task.type === 'channel' ? 'Obuna' : task.type === 'visit' ? 'Ochish' : 'Ko‘rish'}</button>}
                      </article>
                    );
                  })}
                  <article className="task-card task-card-invite">
                    <div className="task-icon task-icon-invite" aria-hidden="true">
                      <img src="/invite-friends.png" alt="" />
                    </div>
                    <div className="task-copy"><b>Do‘st taklif qilish</b><strong>+{format(data.referralBonus)} coin bonus · har bir do‘st</strong></div>
                    <button className="button button-small task-action" onClick={invite}>Bajarish</button>
                  </article>
                </div>
                <div className="daily-card tasks-daily-card">
                  <div className="daily-top"><div><span className="eyebrow">KUNLIK BONUS</span><h2>Har kuni coin oling</h2></div><span className="daily-bonus">+{format(data.dailyBonus)} coin</span></div>
                  <p>Bonusni kuniga bir marta olish mumkin.</p>
                  <div className="daily-progress"><span>Bugungi bonus: +{format(data.dailyBonus)} coin</span><button className="button button-small" disabled={busy || data.dailyClaimedToday} onClick={claimDaily}>{data.dailyClaimedToday ? 'Olingan' : 'Mukofotni olish'}</button></div>
                </div>
              </section>
            )}

            {tab === 'auction' && (
              <section className="auction-page">
                <div className="auction-toolbar">
                  <button className="button auction-create-button" onClick={() => setShowListingForm((visible) => !visible)}>
                    {showListingForm ? 'Bekor qilish' : '+ E’lon joylash'}
                  </button>
                  <div className="auction-balance" aria-label={`Balans: ${format(user.coins)} coin`}>
                    <img src="/velox.png" alt="" />
                    <span>{format(user.coins)}</span>
                  </div>
                </div>
                {payment && (
                  <div className="panel payment-panel">
                    <b>Sotuvchiga {format(payment.priceUzs)} {payment.currency} to‘lang</b>
                    <p className="payment-details">{payment.payout}</p>
                    <p>To‘lovni tashqarida bajaring, chek rasmini yoki PDF’ni yuklang. Admin tekshiradi.</p>
                    <label className="proof-upload">To‘lov cheki
                      <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(event) => selectProof(event.target.files?.[0])} />
                    </label>
                    {proofData && <span className="proof-ready">✓ Chek yuklandi</span>}
                    <button className="button button-wide" onClick={confirmPayment} disabled={busy || !proofData}>To‘lov qildim — tekshirishga yuborish</button>
                  </div>
                )}
                {showListingForm && (
                  <div className="panel form-panel auction-form-panel">
                    <div className="auction-form-heading">
                      <h2>Coin sotuvga qo‘yish</h2>
                      <button className="button button-small button-muted" onClick={() => setShowListingForm(false)}>Yopish</button>
                    </div>
                    <p>E’lon joylanganda coin’lar savdo yakunlanguncha band qilinadi.</p>
                    <label>Coin miqdori<input type="number" min="1000" value={auctionCoins} onChange={(e) => setAuctionCoins(e.target.value)} placeholder="Masalan, 100000" /></label>
                    <label>Valyuta<select value={auctionCurrency} onChange={(e) => setAuctionCurrency(e.target.value)}><option>UZS</option><option>USD</option><option>RUB</option><option>USDT</option></select></label>
                    <label>Narxi<input type="number" min="1000" value={auctionPrice} onChange={(e) => setAuctionPrice(e.target.value)} placeholder="Narx" /></label>
                    <label>To‘lov ma’lumotingiz (karta/hamyon)<input value={auctionPayout} onChange={(e) => setAuctionPayout(e.target.value)} placeholder="Xaridor to‘lashi uchun" /></label>
                    <label>Izoh (ixtiyoriy)<input maxLength={300} value={auctionNote} onChange={(e) => setAuctionNote(e.target.value)} placeholder="Savdo shartlari yoki qisqa izoh" /></label>
                    <button className="button button-wide" onClick={createListing} disabled={busy}>E’lon joylash</button>
                  </div>
                )}
                <h2 className="auction-listing-heading">Ochiq e’lonlar</h2>
                <div className="auction-listings">
                  {listings.length === 0 && <div className="empty-state">Hozircha e’lonlar yo‘q.</div>}
                  {listings.map((listing) => (
                    <article className="auction-listing-card" key={listing.id}>
                      <img className="auction-listing-logo" src="/velox.png" alt="Velox" />
                      <strong className="auction-listing-amount">{format(listing.coins)} <span>COIN</span></strong>
                      <b className="auction-listing-seller">{listing.seller_username ? `@${listing.seller_username}` : listing.seller_name}</b>
                      <span className="auction-listing-reputation">{listing.seller_trades || 0} savdo · ★ {listing.seller_rating ? Number(listing.seller_rating).toFixed(1) : 'yangi'}</span>
                      <strong className="auction-listing-price">{format(listing.price_uzs)} {listing.currency || 'UZS'}</strong>
                      {listing.note && <p className="auction-listing-note">{listing.note}</p>}
                      <button className="button button-wide auction-buy-button" disabled={busy} onClick={() => buyListing(listing.id)}>Sotib olish</button>
                    </article>
                  ))}
                </div>
                {myListings.length > 0 && <>
                  <h2 className="auction-listing-heading">Mening e’lonlarim</h2>
                  <div className="task-list">{myListings.map((listing) => (
                    <article className="task-card" key={listing.id}>
                      <div className="task-copy"><b>{format(listing.coins)} coin · {format(listing.price_uzs)} {listing.currency || 'UZS'}</b><span>{listing.role === 'buyer' ? 'Xarid buyurtmangiz' : 'Sotuv e’loningiz'} · {statusName[listing.status] || listing.status}</span>{listing.dispute_reason && <span>Nizo: {listing.dispute_reason}</span>}</div>
                      {(listing.status === 'listed' || (listing.status === 'awaiting_payment' && listing.role === 'buyer')) && <button className="button button-small button-muted" disabled={busy} onClick={() => cancelListing(listing.id)}>Bekor</button>}
                      {['awaiting_payment', 'paid_review'].includes(listing.status) && (disputeListingId === listing.id ? (
                        <div className="dispute-form">
                          <input value={disputeText} maxLength={500} onChange={(event) => setDisputeText(event.target.value)} placeholder="Nizo sababini yozing" />
                          <button className="button button-small" disabled={busy || disputeText.trim().length < 5} onClick={() => openDispute(listing.id)}>Yuborish</button>
                        </div>
                      ) : <button className="button button-small button-muted" disabled={busy} onClick={() => {
                        setDisputeListingId(listing.id);
                        setDisputeText('');
                      }}>Nizo</button>)}
                    </article>
                  ))}</div>
                </>}
              </section>
            )}

            {tab === 'friends' && (
              <section>
                <div className="section-heading"><div><span className="eyebrow">HAMJAMIYAT</span><h1>Do‘stlar va reyting</h1></div><span className="coin-pill">{user.referralCount} TAKLIF</span></div>
                <div className="panel referral-panel">
                  <span className="eyebrow">SIZNING TAKLIF HAVOLANGIZ</span>
                  <h2>Birga o‘ynang, birga yuting</h2>
                  <p>Har bir yangi do‘st uchun <b>{format(data.referralBonus)} coin</b> va uning daromadidan <b>{data.referralPercent}%</b> bonus oling.</p>
                  <button className="button button-wide" onClick={invite}>Havolani ulashish</button>
                </div>
                <div className="leaderboard-tabs">
                  <button className={leaderboardType === 'coins' ? 'selected' : ''} onClick={() => setLeaderboardType('coins')}>Eng ko‘p coin</button>
                  <button className={leaderboardType === 'referrals' ? 'selected' : ''} onClick={() => setLeaderboardType('referrals')}>Eng ko‘p do‘st</button>
                </div>
                <div className="leaderboard-list">
                  {leaderboard.map((entry) => (
                    <article className={`leaderboard-row${entry.isMe ? ' leaderboard-me' : ''}`} key={entry.id}>
                      <span className="leader-rank">{entry.rank < 4 ? ['🥇', '🥈', '🥉'][entry.rank - 1] : `#${entry.rank}`}</span>
                      <div><b>{entry.firstName}{entry.isMe ? ' · Siz' : ''}</b><small>{entry.username ? `@${entry.username}` : `ID ${entry.id}`}</small></div>
                      <strong>{format(leaderboardType === 'coins' ? entry.coins : entry.referralCount)} {leaderboardType === 'coins' ? 'coin' : 'do‘st'}</strong>
                    </article>
                  ))}
                  {!leaderboard.length && <div className="empty-state">Reyting hozircha bo‘sh.</div>}
                </div>
              </section>
            )}

            {tab === 'profile' && (
              <section>
                {profileView === 'overview' ? (
                  <>
                    <div className="profile-hero">
                      {user.photoUrl ? <img className="profile-avatar" src={user.photoUrl} alt="" /> : <div className="profile-avatar profile-initial">{user.firstName.slice(0, 1).toUpperCase()}</div>}
                      <h1>{user.firstName}</h1><p>{user.username ? `@${user.username}` : `Velox ID: ${user.id}`}</p>
                      <div className="profile-balance"><img src="/velox.png" alt="" />{format(user.coins)} <small>VELOX</small></div>
                      <p className="profile-id">Telegram ID: {user.id}</p>
                    </div>
                    <div className="profile-grid">
                      <button className="profile-action panel" onClick={() => openProfileView('promo')}><span>🎟️</span><b>Promokod</b><small>Promokodni kiriting</small></button>
                      <button className="profile-action panel" onClick={() => openProfileView('transfer')}><span>⇧</span><b>Coin yuborish</b><small>Do‘stingizga coin jo‘nating</small></button>
                      <button className="profile-action panel" onClick={() => openProfileView('withdraw')}><span>↗</span><b>Pul yechish</b><small>UZS hisobiga chiqarish</small></button>
                      <button className="profile-action panel" onClick={() => openProfileView('leaderboard')}><span>🏆</span><b>Top reyting</b><small>Eng ko‘p coin olgan Top 100</small></button>
                    </div>
                    <div className="panel history-panel">
                      <h2>Coin tarixi</h2>
                      {history.transactions.length === 0 && <p className="empty-state">Hozircha tranzaksiyalar yo‘q.</p>}
                      {history.transactions.slice(0, 20).map((item) => (
                        <div className="history-row" key={item.id}>
                          <div><b>{transactionName[item.kind] || item.kind.replace(/_/g, ' ')}</b><small>{item.details || new Date(item.created_at).toLocaleString('uz-UZ')}</small></div>
                          <strong className={item.amount < 0 ? 'negative' : ''}>{item.amount > 0 ? '+' : ''}{format(item.amount)} coin</strong>
                        </div>
                      ))}
                    </div>
                    {history.trades.length > 0 && <div className="panel history-panel">
                      <h2>Savdo tarixi</h2>
                      {history.trades.map((trade) => (
                        <div className="history-row trade-history-row" key={trade.id}>
                          <div><b>#{trade.id} · {trade.role === 'seller' ? 'Sotuvchi' : 'Xaridor'} · {statusName[trade.status] || trade.status}</b><small>{format(trade.coins)} coin · {format(trade.price_uzs)} {trade.currency || 'UZS'}</small></div>
                          {trade.status === 'completed' && !trade.rated && <div className="rating-buttons">{[1, 2, 3, 4, 5].map((score) => <button key={score} onClick={() => rateTrade(trade.id, score)} aria-label={`${score} yulduz`}>★</button>)}</div>}
                        </div>
                      ))}
                    </div>}
                  </>
                ) : (
                  <>
                    <button className="profile-back" onClick={() => openProfileView('overview')}>← Profilga qaytish</button>
                    {profileView === 'promo' && (
                      <div className="panel form-panel profile-form-page">
                        <span className="eyebrow">MUKOFOT</span><h1>Promokod</h1>
                        <p>Promokodingizni kiriting va coin mukofotini oling.</p>
                        <label>Promokod<input value={promoCode} onChange={(e) => setPromoCode(e.target.value)} placeholder="Masalan: VELOX2026" /></label>
                        <button className="button button-wide" disabled={busy || !promoCode.trim()} onClick={redeemPromo}>Promokodni faollashtirish</button>
                      </div>
                    )}
                    {profileView === 'transfer' && (
                      <div className="panel form-panel profile-form-page">
                        <span className="eyebrow">DO‘STLARGA</span><h1>Coin yuborish</h1>
                        <p>Sizning yuborish kodingiz: <b className="my-code">{user.referralCode}</b></p>
                        <label>Do‘stingiz kodi<input maxLength={5} value={transferCode} onChange={(e) => setTransferCode(e.target.value.toUpperCase())} placeholder="5 ta harf/raqam" /></label>
                        <label>Coin miqdori<input type="number" min="1" step="1" value={transferAmount} onChange={(e) => setTransferAmount(e.target.value)} placeholder="Miqdor" /></label>
                        <button className="button button-wide" disabled={busy || !transferCode || Number(transferAmount) < 1} onClick={transfer}>Coin yuborish</button>
                      </div>
                    )}
                    {profileView === 'leaderboard' && (
                      <div className="profile-leaderboard">
                        <div className="section-heading"><div><span className="eyebrow">ENG FAOL O‘YINCHILAR</span><h1>Top 100 reyting</h1></div><span className="coin-pill">COIN</span></div>
                        <div className="leaderboard-list">
                          {leaderboard.map((entry) => (
                            <article className={`leaderboard-row${entry.isMe ? ' leaderboard-me' : ''}`} key={entry.id}>
                              <span className="leader-rank">{entry.rank < 4 ? ['🥇', '🥈', '🥉'][entry.rank - 1] : `#${entry.rank}`}</span>
                              <div><b>{entry.firstName}{entry.isMe ? ' · Siz' : ''}</b><small>{entry.username ? `@${entry.username}` : `ID ${entry.id}`}</small></div>
                              <strong>{format(entry.coins)} coin</strong>
                            </article>
                          ))}
                          {!leaderboard.length && <div className="empty-state">Reyting hozircha bo‘sh.</div>}
                        </div>
                      </div>
                    )}
                    {profileView === 'withdraw' && (
                      <div className="panel form-panel profile-form-page withdraw-form">
                        <span className="eyebrow">UZS HISOBIGA</span><h1>Pul yechish</h1>
                        <label>Yechiladigan coin miqdori<input className="withdraw-amount" type="number" min="0" step="1" max={user.coins} value={withdrawCoins} onChange={(e) => setWithdrawCoins(e.target.value)} placeholder="Coin miqdorini kiriting" /></label>
                        {withdrawCoins && !Number.isSafeInteger(withdrawAmount) && <p className="field-error">Butun coin miqdorini kiriting.</p>}
                        {withdrawAmount > 0 && withdrawAmount < 2000000 && <p className="field-error">Siz minimal yechishingiz uchun coin miqdori 2 000 000 bo‘lishi kerak.</p>}
                        {withdrawAmount > user.coins && <p className="field-error">Kiritilgan miqdor balansingizdan oshib ketdi.</p>}
                        {withdrawEstimate > 0 && <div className="withdraw-estimate">Taxminiy to‘lov <b>{format(withdrawEstimate)} so‘m</b></div>}
                        <label>Yechish usuli<select value={payoutMethod} onChange={(event) => setPayoutMethod(event.target.value === 'phone' ? 'phone' : 'card')}><option value="card">Karta</option><option value="phone">Telefon raqami</option></select></label>
                        <label>{payoutMethod === 'card' ? 'Karta raqami' : 'Telefon raqami'}<input type="text" inputMode={payoutMethod === 'card' ? 'numeric' : 'tel'} maxLength={24} value={payoutNumber} onChange={(event) => setPayoutNumber(event.target.value)} placeholder={payoutMethod === 'card' ? '8600 0000 0000 0000' : '+998 90 123 45 67'} /></label>
                        {payoutNumber && !validPayoutNumber && <p className="field-error">{payoutMethod === 'card' ? '16–19 xonali karta raqamini kiriting.' : 'Telefon raqamini to‘g‘ri kiriting.'}</p>}
                        <label>Kimning nomida?<input maxLength={80} value={payoutName} onChange={(event) => setPayoutName(event.target.value)} placeholder="Ism-familiya" /></label>
                        {payoutName && !validPayoutName && <p className="field-error">Ism-familiyani kamida 3 ta belgi bilan kiriting.</p>}
                        <button className="button button-wide" disabled={busy || !Number.isSafeInteger(withdrawAmount) || withdrawAmount < 2000000 || withdrawAmount > user.coins || !validPayoutNumber || !validPayoutName} onClick={withdraw}>Yechish so‘rovini yuborish</button>
                      </div>
                    )}
                  </>
                )}
              </section>
            )}
          </section>

          <nav className="bottom-nav" aria-label="Asosiy menyu">
            {([
              ['tasks', 'tasks', 'Vazifalar'],
              ['auction', 'auction', 'Auksion'],
              ['tap', 'tap', 'Asosiy'],
              ['upgrade', 'upgrade', 'Kuchaytirish'],
              ['profile', 'profile', 'Profil'],
            ] as [Tab, string, string][]).map(([key, icon, label]) => (
              <button className={`nav-item${tab === key ? ' active' : ''}${key === 'tap' ? ' nav-main' : ''}${key === 'upgrade' ? ' nav-upgrade' : ''}`} key={key} onClick={() => {
                setTab(key);
                if (key === 'profile') setProfileView('overview');
                if (key === 'upgrade') setSelectedTapPackageId(null);
              }}>
                <span><NavIcon name={icon} active={tab === key} /></span><b>{label}</b>
              </button>
            ))}
          </nav>
        </>
      )}
    </main>
  );
}

export default App;
