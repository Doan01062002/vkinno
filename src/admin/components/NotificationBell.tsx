import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Bell,
  Bot,
  Check,
  CheckCheck,
  Globe,
  QrCode,
  RefreshCw,
  ShoppingCart,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { apiFetch } from '../lib/api';
import { formatDate } from '../lib/format';

export interface NotificationItem {
  key: string;
  category: 'order' | 'sepay' | 'lead' | 'stock' | 'blog';
  severity: 'info' | 'warning' | 'danger';
  title: string;
  body: string;
  href: string;
  created_at: string;
  is_read: boolean;
}

interface NotificationsPayload {
  unread_count: number;
  total_count: number;
  items: NotificationItem[];
}

function CategoryIcon({ category, severity }: { category: NotificationItem['category']; severity: NotificationItem['severity'] }) {
  const tone =
    severity === 'danger'
      ? 'bg-danger/15 text-danger'
      : severity === 'warning'
        ? 'bg-warning/15 text-warning'
        : 'bg-primary/10 text-primary';
  const Icon =
    category === 'order'
      ? ShoppingCart
      : category === 'sepay'
        ? QrCode
        : category === 'lead'
          ? Globe
          : category === 'blog'
            ? Bot
            : AlertTriangle;
  return (
    <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${tone}`} aria-hidden>
      <Icon size={15} />
    </span>
  );
}

/** Chuông thông báo ở đầu trang quản trị: lọc đúng quyền user, đánh dấu đã đọc lưu DB. */
export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'unread' | 'all'>('all');
  const wrapRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const qc = useQueryClient();
  const navigate = useNavigate();

  const query = useQuery({
    queryKey: ['/notifications'],
    queryFn: () => apiFetch<NotificationsPayload>('/notifications'),
    retry: false,
    refetchInterval: 45_000,
    refetchIntervalInBackground: false,
  });

  const markRead = useMutation({
    mutationFn: (key: string) => apiFetch('/notifications/read', { method: 'POST', json: { key } }),
    onSuccess: (_res, key) => {
      qc.setQueryData<NotificationsPayload>(['/notifications'], (old) => {
        if (!old) return old;
        const items = old.items.map((it) => (it.key === key ? { ...it, is_read: true } : it));
        return { ...old, items, unread_count: items.filter((it) => !it.is_read).length };
      });
    },
  });

  const markAllRead = useMutation({
    mutationFn: () => apiFetch('/notifications/read-all', { method: 'POST', json: {} }),
    onSuccess: () => {
      qc.setQueryData<NotificationsPayload>(['/notifications'], (old) => {
        if (!old) return old;
        return { ...old, unread_count: 0, items: old.items.map((it) => ({ ...it, is_read: true })) };
      });
      void qc.invalidateQueries({ queryKey: ['/notifications'] });
    },
  });

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        btnRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const unreadCount = query.data?.unread_count ?? 0;
  const items = query.data?.items ?? [];
  const visible = tab === 'unread' ? items.filter((it) => !it.is_read) : items;

  const handleOpenItem = (it: NotificationItem) => {
    if (!it.is_read) markRead.mutate(it.key);
    setOpen(false);
    navigate(it.href);
  };

  return (
    <div ref={wrapRef} className="relative">
      <button
        ref={btnRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={unreadCount > 0 ? `Thông báo (${unreadCount} chưa đọc)` : 'Thông báo'}
        title="Thông báo"
        className="relative rounded-lg p-2 text-muted hover:bg-subtle hover:text-fg focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none"
      >
        <Bell size={18} aria-hidden />
        {unreadCount > 0 && (
          <span
            data-testid="notif-badge"
            className="absolute top-0.5 right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-bold leading-none text-white tabular-nums"
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Trung tâm thông báo"
          className="fixed inset-x-3 top-15 z-50 rounded-xl border border-line bg-surface shadow-xl sm:absolute sm:inset-x-auto sm:top-full sm:right-0 sm:mt-2 sm:w-96"
        >
          <div className="flex items-center justify-between gap-2 border-b border-line px-3.5 py-2.5">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-fg">Thông báo</h2>
              {unreadCount > 0 && (
                <span className="rounded-full bg-danger/15 px-2 py-0.5 text-xs font-medium text-danger tabular-nums">
                  {unreadCount} mới
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={() => markAllRead.mutate()}
                  disabled={markAllRead.isPending}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-primary hover:bg-primary/10 disabled:opacity-50"
                >
                  <CheckCheck size={14} aria-hidden />
                  Đọc tất cả
                </button>
              )}
              <button
                type="button"
                aria-label="Làm mới thông báo"
                onClick={() => void query.refetch()}
                disabled={query.isFetching}
                className="rounded-md p-1.5 text-muted hover:bg-subtle hover:text-fg disabled:opacity-50"
              >
                <RefreshCw size={14} className={query.isFetching ? 'animate-spin' : ''} aria-hidden />
              </button>
            </div>
          </div>

          <div className="flex gap-1 border-b border-line px-3 py-1.5 text-xs">
            <button
              type="button"
              onClick={() => setTab('all')}
              className={`rounded-md px-2.5 py-1 font-medium ${tab === 'all' ? 'bg-primary/10 text-primary' : 'text-muted hover:text-fg'}`}
            >
              Tất cả ({items.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('unread')}
              className={`rounded-md px-2.5 py-1 font-medium ${tab === 'unread' ? 'bg-primary/10 text-primary' : 'text-muted hover:text-fg'}`}
            >
              Chưa đọc ({unreadCount})
            </button>
          </div>

          <div className="max-h-[65vh] divide-y divide-line overflow-y-auto">
            {query.isPending ? (
              <p className="p-4 text-center text-sm text-muted">Đang tải thông báo…</p>
            ) : visible.length === 0 ? (
              <p className="p-6 text-center text-sm text-muted">
                {tab === 'unread' ? 'Không còn thông báo chưa đọc.' : 'Chưa có thông báo cần xử lý.'}
              </p>
            ) : (
              visible.map((it) => (
                <div
                  key={it.key}
                  className={`flex items-start gap-2.5 px-3.5 py-2.5 transition-colors hover:bg-subtle ${
                    it.is_read ? 'opacity-75' : 'bg-primary/[0.03]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleOpenItem(it)}
                    className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
                  >
                    <CategoryIcon category={it.category} severity={it.severity} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start gap-1.5">
                        {!it.is_read && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" aria-hidden />}
                        <p className={`text-sm leading-snug ${it.is_read ? 'font-normal text-fg' : 'font-semibold text-fg'}`}>
                          {it.title}
                        </p>
                      </div>
                      {it.body && <p className="mt-0.5 line-clamp-2 text-xs text-muted">{it.body}</p>}
                      <p className="mt-1 text-[11px] text-muted">{formatDate(it.created_at, { time: true })}</p>
                    </div>
                  </button>
                  {!it.is_read && (
                    <button
                      type="button"
                      aria-label={`Đánh dấu đã đọc: ${it.title}`}
                      title="Đánh dấu đã đọc"
                      onClick={(e) => {
                        e.stopPropagation();
                        markRead.mutate(it.key);
                      }}
                      className="mt-1 shrink-0 rounded-md p-1 text-muted hover:bg-surface hover:text-primary"
                    >
                      <Check size={14} aria-hidden />
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
