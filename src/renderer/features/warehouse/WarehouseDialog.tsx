import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, Warehouse, X } from 'lucide-react';
import { isDirectWarehouse, warehouseOrigin, type Stock, type WarehouseCommand, type WarehouseResult } from '@/shared/warehouse';
import { toggleReservation, type ReservationDraft, type WarehouseChoice } from './catalog';
import { ReservationDialog } from './forms/ReservationDialog';
import { ProposalBar } from './lists/ProposalBar';
import { WarehousePanel, type Panel } from './forms/WarehousePanel';
import { StockCatalog } from './lists/StockCatalog';
import { Bookings } from './lists/Bookings';
import { StaffList } from './lists/StaffList';
import { History } from './lists/History';
import { OfferHistory } from './lists/OfferHistory';
import { useDiscount } from './useDiscount';
import './warehouse.css';

type WarehouseSession = 'checking' | 'signedOut' | 'unavailable' | Stock;
type Tab = 'Каталог' | 'Брони' | 'История' | 'История КП' | 'Администрирование' | 'Сотрудники';
type Props = { sessionId: number; onClose: () => void };
const serverKey = 'markd.warehouse.origin';
const webPreview = import.meta.env.MODE === 'warehouse-web';

export const WarehouseDialog = ({ sessionId, onClose }: Props) => {
  const modal = useRef<HTMLDialogElement>(null);
  const [server, setServer] = useState(() => webPreview ? location.origin : localStorage.getItem(serverKey) ?? warehouseOrigin);
  const direct = !webPreview && isDirectWarehouse(server);
  const [session, setSession] = useState<WarehouseSession>('checking');
  const stock = typeof session === 'object' ? session : undefined;
  const discount = useDiscount(stock?.user.admin === false);
  const resetDiscount = discount.reset;
  const alerts = stock?.user.admin ? stock.discountAlerts : undefined;
  const alert = alerts?.[0];
  const [tab, setTab] = useState<Tab>('Каталог');
  const [panel, setPanel] = useState<Panel>();
  const [reservation, setReservation] = useState<{ lines: ReservationDraft[]; open: boolean }>();
  const lines = reservation?.lines ?? [];
  const [selected, setSelected] = useState<WarehouseChoice[]>([]);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [offline, setOffline] = useState(false);
  const backFocus = useRef<HTMLElement | null>(null);
  const formArea = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const dialog = modal.current;
    const trigger = document.activeElement;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);

  useEffect(() => {
    if (session !== 'checking') return;
    let active = true;
    void window.desktop.warehouse({ action: 'stock' }).then(result => {
      if (!active) return;
      setSession(result.signedOut ? 'signedOut' : result.stock ?? 'unavailable');
      setError(result.error ?? '');
    }).catch(() => {
      if (!active) return;
      setSession('unavailable');
      setError('Не удалось открыть склад');
    });
    return () => { active = false; };
  }, [session]);

  const refresh = useCallback((updated: Stock) => {
    setSession(updated);
    setOffline(false);
    if (!updated.user.admin) setTab(current =>
      current === 'Администрирование' || current === 'Сотрудники' ? 'Каталог' : current);
  }, []);

  const signOut = useCallback(() => {
    setSession('signedOut'); setPanel(undefined); setSelected([]); setReservation(undefined); setTab('Каталог'); setSearch('');
    resetDiscount();
  }, [resetDiscount]);
  const expired = useCallback(() => {
    signOut();
    setError('Сессия истекла. Войдите повторно.');
  }, [signOut]);

  useEffect(() => {
    if (!stock || busy || panel || reservation?.open) return;
    let active = true;
    const timer = window.setInterval(async () => {
      if (document.hidden) return;
      const result = await window.desktop.warehouse({ action: 'stock' }).catch(() => null);
      if (!active) return;
      if (result?.signedOut) return expired();
      if (result?.stock) refresh(result.stock);
      else setOffline(true);
    }, 30_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [busy, panel, stock, refresh, reservation?.open, expired]);

  useEffect(() => {
    if (panel) {
      const field = panel.kind === 'offer' ? formArea.current?.querySelector<HTMLInputElement>('input') : undefined;
      (field ?? formArea.current)?.focus();
    }
    else if (backFocus.current) {
      if (backFocus.current.isConnected) backFocus.current.focus();
      else formArea.current?.focus();
      backFocus.current = null;
    }
  }, [panel]);

  const open = (next: Panel) => {
    backFocus.current = document.activeElement as HTMLElement;
    setError(''); setNote(''); setPanel(next);
  };
  const save = async (command: WarehouseCommand): Promise<WarehouseResult> => {
    if (busy) return { error: 'Дождитесь завершения операции.' };
    setBusy(true); setError(''); setNote('');
    try {
      const result = await window.desktop.warehouse(command);
      if (result.signedOut) signOut();
      if (command.action === 'login' && (result.stock || result.signedOut === false)) {
        if (!result.stock) setSession('unavailable');
        if (!webPreview) localStorage.setItem(serverKey, command.server);
      }
      if (result.stock) refresh(result.stock);
      if (result.saved && !result.signedOut) {
        setPanel(undefined);
        if (command.action === 'reserveOffer') setTab('Брони');
        if (command.action === 'reserve') {
          setReservation(undefined);
          setTab('Брони');
        }
        const downloadNote = webPreview ? 'Скачивание началось' : 'Файл сохранён';
        if (command.action === 'uploadSpecification') setNote('ТТХ сохранены');
        else if (command.action === 'readDiscount') setNote('Уведомление прочитано');
        else if (command.action === 'reserveOffer') setNote('Бронь по КП оформлена');
        else setNote(command.action === 'download' || command.action === 'downloadOffer' ? downloadNote : 'Изменения сохранены');
      }
      if (command.action === 'stock' && result.stock) setNote('Остатки обновлены');
      if (!result.stock && !result.signedOut && (command.action === 'stock' || result.saved &&
          command.action !== 'download' && command.action !== 'downloadOffer')) {
        setOffline(true);
      }
      if (result.error && (command.action !== 'uploadSpecification' || result.saved || result.signedOut)) {
        setError(result.error);
      }
      return result;
    } catch {
      const error = 'Не удалось выполнить операцию. Обновите склад.';
      if (command.action !== 'uploadSpecification') setError(error);
      return { error };
    } finally { setBusy(false); }
  };

  const close = () => {
    if (busy) return;
    if (panel) { setPanel(undefined); setError(''); }
    else onClose();
  };

  const tabs: Tab[] = ['Каталог', 'Брони', 'История', 'История КП'];
  if (stock?.user.admin) tabs.push('Администрирование', 'Сотрудники');

  return <dialog ref={modal} className="wh" aria-labelledby="wh-title"
      onCancel={event => { event.preventDefault(); close(); }}>
      <header>
        <span className="wh-symbol"><Warehouse aria-hidden="true" size={21} /></span>
        <h2 id="wh-title">Склад</h2>
        {webPreview && <span className="wh-demo">Веб-тест</span>}
        {stock && <span>{stock.user.name}</span>}
        {(stock || session === 'unavailable') && <button disabled={busy} onClick={() => void save({ action: 'logout' })}>Выйти</button>}
        <button className="wh-close" aria-label="Закрыть" onClick={close} disabled={busy}><X size={18} /></button>
      </header>
      <div className="wh-content" inert={busy} aria-busy={busy}>
        {session === 'checking' && <div className="wh-opening" role="status">Загрузка склада…</div>}
        {session === 'unavailable' && <div className="wh-stack wh-retry">
          <p role="alert">{error || 'Не удалось загрузить остатки склада.'}</p>
          <button className="wh-primary" onClick={() => { setError(''); setSession('checking'); }}>Повторить загрузку</button>
        </div>}
        {session === 'signedOut' && <form className="wh-stack wh-login" onSubmit={event => {
          event.preventDefault();
          const values = new FormData(event.currentTarget);
          void save({ action: 'login', server: direct ? warehouseOrigin : server.trim(),
            login: String(values.get('login')), password: String(values.get('password')) });
        }}>
          <h3>Вход на склад</h3>
          {webPreview ? <p>Изменения сохраняются в локальной базе демосклада.</p> :
            <label>Адрес сервера<input name="server" type="text" inputMode="url" required maxLength={512}
              autoCapitalize="none" spellCheck={false} aria-describedby={direct ? 'wh-http' : undefined}
              value={server} onChange={event => setServer(event.target.value)} /></label>}
          {direct && <p id="wh-http" role="status"><strong>HTTP без шифрования.</strong> Пароль и данные склада могут перехватить. Используйте отдельный пароль для склада.</p>}
          <label>Логин<input name="login" autoComplete="username" required maxLength={80} /></label>
          <label>Пароль<input name="password" type="password" autoComplete="current-password" required maxLength={256} /></label>
          <button className="wh-primary">Войти</button>
        </form>}
        {stock && <>
          <nav aria-label="Разделы склада">
            {tabs.map(t => <button key={t} aria-pressed={tab === t} onClick={() => {
              setPanel(undefined); setTab(t); setError(''); setNote('');
            }}>{t}</button>)}
            {!panel && <button onClick={() => void save({ action: 'stock' })}>Обновить</button>}
          </nav>
          {!panel && alert && <div className="wh-discount-alert" key={alert.id}>
            <Bell size={18} aria-hidden="true" />
            <span role="status"><strong>{alert.manager}</strong> · В КП введена скидка{' '}
              <strong>{(alert.basisPoints / 100).toLocaleString('ru-RU')}%</strong> при лимите 5%. Скидка не применена.
              <small>{new Date(alert.created).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' })} МСК
                {alerts && alerts.length > 1 && ' · Непрочитанных ' + alerts.length + (alerts.length === 20 ? '+' : '')}</small>
            </span>
            <button onClick={() => void save({ action: 'readDiscount', id: alert.id })}>Прочитано</button>
          </div>}
          <div className="wh-body" data-history={tab === 'История' || tab === 'История КП' || panel?.kind === 'offer' || undefined}
            key={panel?.kind ?? tab} tabIndex={0} ref={formArea}>
            {panel ? <>
              <button onClick={close}>← Назад</button>
              <WarehousePanel panel={panel} stock={stock} save={save} />
            </> : tab === 'Сотрудники' ? <StaffList stock={stock} open={open} />
              : tab === 'Брони' ? <Bookings stock={stock} open={open} save={save} />
              : tab === 'История' ? <History stock={stock} onExpired={expired} />
              : tab === 'История КП' ? <OfferHistory stock={stock} onExpired={expired} save={save}
                  reserve={offer => open({ kind: 'offer', offer })} />
              : <StockCatalog save={save} stock={stock} admin={tab === 'Администрирование'} open={open}
                  discountBps={discount.basisPoints}
                  reservationIds={new Set(lines.map(line => line.product))} onReserve={(item, preferOpen) => {
                    setReservation(current => ({ lines: toggleReservation(stock, current?.lines ?? [], item, preferOpen), open: false }));
                    setError(''); setNote('');
                  }}
                  search={search} onSearch={setSearch} selected={selected} onSelect={setSelected} />}
          </div>
        </>}
      </div>
      {stock && !panel && tab === 'Каталог' && <ProposalBar stock={stock} choices={selected} discount={discount}
        reservationModels={lines.map(line => line.model)}
        onClearReservation={() => setReservation(undefined)}
        onReserve={() => {
          if (!lines.length) return;
          setError(''); setNote('');
          setReservation({ lines, open: true });
        }}
        sessionId={sessionId} busy={busy} onBusy={setBusy} onClose={onClose} onSelect={setSelected} />}
      {stock && reservation?.open && <ReservationDialog
        stock={stock} lines={lines} busy={busy} error={error} save={save}
        onChange={next => {
          setError('');
          setReservation({ lines: next, open: true });
        }}
        onClose={() => {
          setError('');
          setReservation({ lines, open: false });
        }} />}
      <footer>
        <span role="status">{busy ? 'Загрузка…' : note}</span>
        {stock && offline && <span role="alert">Нет связи со складом. Остатки могут быть устаревшими.</span>}
        {error && session !== 'unavailable' && !reservation?.open && <span role="alert">{error}</span>}
      </footer>
    </dialog>;
};
