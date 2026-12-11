import { FileUp, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { buttonClass } from '../components/Button';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { DataTable, listProps, type Column } from '../components/DataTable';
import { inputClass } from '../components/Field';
import { PageHeader } from '../components/PageHeader';
import { StatusBadge, statusOptions } from '../components/StatusBadge';
import { useToast } from '../components/Toast';
import { ApiClientError, apiFetch } from '../lib/api';
import { useMe } from '../lib/auth';
import { formatDate, formatVnd } from '../lib/format';
import { CHANNEL_LABELS, TRANSITIONS, type TransitionTarget } from '../lib/orderFlow';
import { useListQuery } from '../lib/queries';
import { OrderRowActions } from './orders/OrderRowActions';
import { PaymentDialog } from './orders/PaymentDialog';
import { ReturnDialog } from './orders/ReturnDialog';
import type { OrderDetailData, OrderRow } from './orders/types';
import { useOrderPaymentMutation, useOrderTransitionMutation } from './orders/useOrderActions';

const BASE_COLUMNS: Column<OrderRow>[] = [
  {
    key: 'order_code',
    header: 'Mã đơn',
    className: '!pl-4 !pr-2.5 2xl:!pr-4 whitespace-nowrap',
    cell: (o) => (
      <div>
        <p className="font-medium text-fg">{o.order_code}</p>
        {o.external_order_id && <p className="text-xs text-muted">{o.external_order_id}</p>}
      </div>
    ),
  },
  {
    key: 'created_at',
    header: 'Ngày tạo',
    className: '!px-2.5 2xl:!px-4 whitespace-nowrap',
    cell: (o) => formatDate(o.created_at, { time: true }),
  },
  {
    key: 'customer',
    header: 'Khách hàng',
    className: '!px-2.5 2xl:!px-4',
    cell: (o) => (
      <div className="min-w-[115px] max-w-[165px]">
        <p className="truncate text-fg">{o.customer_name}</p>
        <p className="text-xs text-muted">{o.customer_phone}</p>
      </div>
    ),
  },
  {
    key: 'channel',
    header: 'Kênh / Nguồn',
    className: '!px-2.5 2xl:!px-4',
    cell: (o) => {
      const sourceText = o.voucher_partner_name || o.voucher_campaign_name;
      const detailText = [o.voucher_label, o.voucher_code].filter(Boolean).join(' · ');
      const fullTooltip = [o.voucher_partner_name, o.voucher_campaign_name, o.voucher_label, o.voucher_code].filter(Boolean).join(' · ');
      return (
        <div className="min-w-[96px]">
          <span className="whitespace-nowrap">{CHANNEL_LABELS[o.channel] ?? o.channel}</span>
          {(sourceText || detailText) && (
            <div className="mt-0.5 flex max-w-[190px] items-center gap-1 truncate text-xs text-muted" title={fullTooltip}>
              {sourceText && (
                <span className="inline-flex shrink-0 items-center rounded bg-violet-50 px-1.5 py-0.5 text-[11px] font-medium text-violet-700 ring-1 ring-inset ring-violet-200 dark:bg-violet-950 dark:text-violet-300 dark:ring-violet-900">
                  {sourceText}
                </span>
              )}
              {detailText && <span className="truncate">{detailText}</span>}
            </div>
          )}
        </div>
      );
    },
  },
  {
    key: 'item_count',
    header: 'Số dòng',
    align: 'right',
    className: '!px-2.5 2xl:!px-4 whitespace-nowrap',
    cell: (o) => o.item_count,
  },
  {
    key: 'total_amount',
    header: 'Tổng tiền',
    align: 'right',
    className: '!px-2.5 2xl:!px-4 whitespace-nowrap',
    cell: (o) => formatVnd(o.total_amount),
  },
  {
    key: 'payment_status',
    header: 'Thanh toán',
    className: '!px-2.5 2xl:!px-4 whitespace-nowrap',
    cell: (o) => <StatusBadge kind="payment" value={o.payment_status} />,
  },
  {
    key: 'order_status',
    header: 'Trạng thái',
    className: '!px-2.5 2xl:!px-4 whitespace-nowrap',
    cell: (o) => <StatusBadge kind="order" value={o.order_status} />,
  },
];

/** Danh sách đơn mọi kênh: lọc kênh, trạng thái, thanh toán, khoảng ngày; tìm theo mã, tên, SĐT. */
export function Orders() {
  const navigate = useNavigate();
  const toast = useToast();
  const { can } = useMe();
  const canManage = can('orders.manage');

  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [channel, setChannel] = useState('');
  const [params, setParams] = useSearchParams();
  const staleWeb = params.get('stale_web') === '1';
  const [status, setStatus] = useState(() => {
    const s = params.get('status') ?? '';
    return statusOptions('order').some((o) => o.value === s) ? s : '';
  });
  const [paymentFilter, setPaymentFilter] = useState('');
  const [voucherFilter, setVoucherFilter] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const [confirmTarget, setConfirmTarget] = useState<{ order: OrderRow; to: TransitionTarget } | null>(null);
  const [payOrder, setPayOrder] = useState<OrderRow | null>(null);
  const [payError, setPayError] = useState('');
  const [returnDetail, setReturnDetail] = useState<OrderDetailData | null>(null);
  const [loadingReturnId, setLoadingReturnId] = useState<number | null>(null);

  const query = useListQuery<OrderRow>('/orders', {
    q,
    page,
    page_size: 50,
    channel,
    status,
    payment_status: paymentFilter,
    voucher_filter: voucherFilter,
    from,
    to,
    stale_web: staleWeb ? '1' : '',
  });
  const reset = (set: (v: string) => void) => (v: string) => {
    set(v);
    setPage(1);
  };

  const transition = useOrderTransitionMutation({
    onSuccess: () => {
      setConfirmTarget(null);
      setReturnDetail(null);
    },
    onError: () => {
      setConfirmTarget(null);
    },
  });

  const paymentMutation = useOrderPaymentMutation({
    onSuccess: () => {
      setPayOrder(null);
      setPayError('');
    },
    onError: (e) => {
      setPayError(e instanceof ApiClientError ? e.message : '');
    },
  });

  const openReturnDialog = async (row: OrderRow) => {
    if (loadingReturnId === row.id) return;
    setLoadingReturnId(row.id);
    try {
      const detail = await apiFetch<OrderDetailData>(`/orders/${row.id}`);
      setReturnDetail(detail);
    } catch (e) {
      toast.error(e);
    } finally {
      setLoadingReturnId(null);
    }
  };

  const columns: Column<OrderRow>[] = [
    ...BASE_COLUMNS,
    {
      key: 'actions',
      header: 'Thao tác',
      align: 'right',
      className: '!pl-2.5 !pr-4 whitespace-nowrap',
      cell: (o) => (
        <OrderRowActions
          order={o}
          canManage={canManage}
          loadingReturnId={loadingReturnId}
          onTransition={(row, targetStatus) => setConfirmTarget({ order: row, to: targetStatus })}
          onPayment={(row) => {
            setPayError('');
            setPayOrder(row);
          }}
          onReturn={(row) => void openReturnDialog(row)}
        />
      ),
    },
  ];

  const payDue = payOrder ? Math.max(0, payOrder.total_amount - payOrder.paid_amount) : 0;

  return (
    <>
      <PageHeader title="Đơn hàng" description="Đơn từ website, sàn thương mại và đơn nhập tay." />
      {staleWeb && (
        <p className="mb-3 flex flex-wrap items-center gap-2 rounded-lg bg-warning/10 px-3 py-2 text-sm text-fg">
          Đang lọc: Đơn web chờ thanh toán quá 48 giờ (chưa thu tiền). Liên hệ khách hoặc huỷ đơn để trả hàng giữ về kho.
          <button
            type="button"
            className="underline"
            onClick={() => {
              const next = new URLSearchParams(params);
              next.delete('stale_web');
              setParams(next);
              setPage(1);
            }}
          >
            Bỏ lọc
          </button>
        </p>
      )}
      <DataTable
        columns={columns}
        {...listProps(query.data)}
        page={page}
        loading={query.isFetching}
        onPageChange={setPage}
        onRowClick={(o) => navigate(`/don-hang/${o.id}`)}
        search={{ value: q, placeholder: 'Tìm mã đơn, tên, SĐT hoặc mã giảm giá', onChange: reset(setQ) }}
        filters={
          <div className="flex flex-wrap gap-2">
            <select aria-label="Kênh" value={channel} onChange={(e) => reset(setChannel)(e.target.value)} className={`${inputClass} sm:w-36`}>
              <option value="">Mọi kênh</option>
              {Object.entries(CHANNEL_LABELS).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
            <select aria-label="Trạng thái đơn" value={status} onChange={(e) => reset(setStatus)(e.target.value)} className={`${inputClass} sm:w-40`}>
              <option value="">Mọi trạng thái</option>
              {statusOptions('order').map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <select aria-label="Thanh toán" value={paymentFilter} onChange={(e) => reset(setPaymentFilter)(e.target.value)} className={`${inputClass} sm:w-44`}>
              <option value="">Mọi thanh toán</option>
              {statusOptions('payment').map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <select aria-label="Mã ưu đãi" value={voucherFilter} onChange={(e) => reset(setVoucherFilter)(e.target.value)} className={`${inputClass} sm:w-40`}>
              <option value="">Mọi ưu đãi</option>
              <option value="USED">Có mã giảm giá</option>
              <option value="NONE">Không dùng mã</option>
            </select>
            <input type="date" aria-label="Từ ngày" value={from} onChange={(e) => reset(setFrom)(e.target.value)} className={`${inputClass} sm:w-40`} />
            <input type="date" aria-label="Đến ngày" value={to} onChange={(e) => reset(setTo)(e.target.value)} className={`${inputClass} sm:w-40`} />
          </div>
        }
        actions={
          canManage ? (
            <>
              <Link to="/don-hang/nhap-file" className={buttonClass('secondary')}>
                <FileUp size={16} aria-hidden />
                Nhập file sàn
              </Link>
              <Link to="/don-hang/moi" className={buttonClass('primary')}>
                <Plus size={16} aria-hidden />
                Tạo đơn
              </Link>
            </>
          ) : undefined
        }
        empty="Chưa có đơn hàng nào"
      />

      {confirmTarget && (
        <ConfirmDialog
          open
          danger={TRANSITIONS[confirmTarget.to].danger}
          title={`${TRANSITIONS[confirmTarget.to].title} · ${confirmTarget.order.order_code}`}
          message={TRANSITIONS[confirmTarget.to].message}
          confirmLabel={TRANSITIONS[confirmTarget.to].label}
          cancelLabel="Không"
          busy={transition.isPending}
          onConfirm={() =>
            transition.mutate({
              orderId: confirmTarget.order.id,
              orderCode: confirmTarget.order.order_code,
              to: confirmTarget.to,
            })
          }
          onCancel={() => setConfirmTarget(null)}
        />
      )}

      {returnDetail && (
        <ReturnDialog
          key={`${returnDetail.id}-${returnDetail.updated_at}`}
          open
          items={returnDetail.items}
          submitting={transition.isPending}
          onClose={() => setReturnDetail(null)}
          onSubmit={(lines) =>
            transition.mutate({
              orderId: returnDetail.id,
              orderCode: returnDetail.order_code,
              to: 'RETURNED',
              lines,
            })
          }
        />
      )}

      <PaymentDialog
        kind={payOrder ? 'RECEIPT' : null}
        defaultAmount={payDue}
        defaultMethod={payOrder?.payment_method ?? 'CASH'}
        submitting={paymentMutation.isPending}
        error={payError}
        maxRefund={0}
        onClose={() => {
          setPayOrder(null);
          setPayError('');
        }}
        onSubmit={(body) => {
          if (!payOrder) return;
          paymentMutation.mutate({ orderId: payOrder.id, body });
        }}
      />
    </>
  );
}
