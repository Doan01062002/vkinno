import {
  Banknote,
  CheckCircle2,
  Eye,
  MoreVertical,
  PackageCheck,
  Printer,
  RotateCcw,
  Truck,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router';
import { Button, buttonClass } from '../../components/Button';
import { formatVnd } from '../../lib/format';
import { nextStatuses, TRANSITIONS, type TransitionTarget } from '../../lib/orderFlow';
import type { OrderRow } from './types';

type ForwardTarget = 'PACKED' | 'SHIPPING' | 'COMPLETED';

const FORWARD_ICONS: Record<ForwardTarget, typeof PackageCheck> = {
  PACKED: PackageCheck,
  SHIPPING: Truck,
  COMPLETED: CheckCircle2,
};

interface Props {
  order: OrderRow;
  canManage: boolean;
  loadingReturnId: number | null;
  onTransition: (order: OrderRow, to: TransitionTarget) => void;
  onPayment: (order: OrderRow) => void;
  onReturn: (order: OrderRow) => void;
}

/**
 * Cột thao tác gọn trên bảng Đơn hàng (Phương án 1):
 * - 1 nút bước kế tiếp rõ ràng (Đóng gói / Giao hàng / Hoàn tất),
 * - nút Thu tiền nhanh khi đơn chưa đóng và còn công nợ,
 * - menu `⋮` (render qua portal để không bị tràn cắt trong DataTable) cho Xem chi tiết, In phiếu, Huỷ đơn, Trả hàng;
 * - với đơn đã đóng hoặc tài khoản chỉ xem (`orders.view`), hiện trực tiếp Xem chi tiết + In phiếu.
 */
export function OrderRowActions({
  order,
  canManage,
  loadingReturnId,
  onTransition,
  onPayment,
  onReturn,
}: Props) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top?: number; bottom?: number; right: number }>({ top: 0, right: 8 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const nexts = nextStatuses(order.order_status);
  const forward = nexts.find(
    (s): s is ForwardTarget => s === 'PACKED' || s === 'SHIPPING' || s === 'COMPLETED',
  );
  const hasCancel = nexts.includes('CANCELLED');
  const hasReturn = nexts.includes('RETURNED');
  const closed = order.order_status === 'CANCELLED' || order.order_status === 'RETURNED';
  const due = Math.max(0, order.total_amount - order.paid_amount);
  const canPay = canManage && !closed && due > 0;
  const hasMoreMenu = canManage && !closed;

  const updatePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    const right = Math.max(8, vw - rect.right);
    const openUpward = rect.bottom + 210 > vh && rect.top > 210;
    setPos(
      openUpward
        ? { bottom: Math.max(8, vh - rect.top + 4), right }
        : { top: rect.bottom + 4, right },
    );
  }, []);

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const close = () => setOpen(false);
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      close();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close();
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [open, updatePosition]);

  const ForwardIcon = forward ? FORWARD_ICONS[forward] : null;
  const isFetchingReturn = loadingReturnId === order.id;

  return (
    <div
      className="inline-flex items-center justify-end gap-1 whitespace-nowrap"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {canManage && forward && ForwardIcon && (
        <Button
          size="sm"
          variant="secondary"
          aria-label={`${TRANSITIONS[forward].label} ${order.order_code}`}
          onClick={() => onTransition(order, forward)}
          className="border-primary/25 text-primary hover:bg-primary/10"
        >
          <ForwardIcon size={14} aria-hidden />
          {TRANSITIONS[forward].label}
        </Button>
      )}

      {canPay && (
        <Button
          size="sm"
          variant="ghost"
          aria-label={`Thu tiền ${order.order_code}`}
          title={`Thu tiền (${formatVnd(due)})`}
          onClick={() => onPayment(order)}
          className="px-2 text-success hover:bg-success/10 hover:text-success"
        >
          <Banknote size={15} aria-hidden />
        </Button>
      )}

      {!hasMoreMenu ? (
        <>
          <Link
            to={`/don-hang/${order.id}`}
            aria-label={`Xem chi tiết ${order.order_code}`}
            title="Xem chi tiết"
            className={`${buttonClass('ghost', 'sm')} px-2`}
          >
            <Eye size={15} aria-hidden />
          </Link>
          <Link
            to={`/don-hang/${order.id}?print=1`}
            aria-label={`In phiếu ${order.order_code}`}
            title="In phiếu (A5/A4)"
            className={`${buttonClass('ghost', 'sm')} px-2`}
          >
            <Printer size={15} aria-hidden />
          </Link>
        </>
      ) : (
        <button
          ref={triggerRef}
          type="button"
          aria-label={`Thao tác khác ${order.order_code}`}
          aria-haspopup="menu"
          aria-expanded={open}
          title="Thao tác khác"
          onClick={() => setOpen((v) => !v)}
          className={`${buttonClass('ghost', 'sm')} px-2`}
        >
          <MoreVertical size={15} aria-hidden />
        </button>
      )}

      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label={`Thao tác đơn ${order.order_code}`}
            style={{ top: pos.top, bottom: pos.bottom, right: pos.right }}
            onClick={(e) => e.stopPropagation()}
            className="fixed z-50 min-w-48 rounded-xl border border-line bg-surface p-1.5 text-sm shadow-xl"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                navigate(`/don-hang/${order.id}`);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-fg hover:bg-subtle"
            >
              <Eye size={14} className="text-muted" aria-hidden />
              Xem chi tiết
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                navigate(`/don-hang/${order.id}?print=1`);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-fg hover:bg-subtle"
            >
              <Printer size={14} className="text-muted" aria-hidden />
              In phiếu (A5/A4)
            </button>

            {canPay && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onPayment(order);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-success hover:bg-success/10"
              >
                <Banknote size={14} aria-hidden />
                <span>Thu tiền ({formatVnd(due)})</span>
              </button>
            )}

            {(hasCancel || hasReturn) && (
              <>
                <div className="my-1 border-t border-line" />
                {hasCancel && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpen(false);
                      onTransition(order, 'CANCELLED');
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-danger hover:bg-danger/10"
                  >
                    <XCircle size={14} aria-hidden />
                    Huỷ đơn
                  </button>
                )}
                {hasReturn && (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={isFetchingReturn}
                    onClick={() => {
                      setOpen(false);
                      onReturn(order);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-danger hover:bg-danger/10 disabled:opacity-50"
                  >
                    <RotateCcw size={14} aria-hidden />
                    {isFetchingReturn ? 'Đang tải…' : 'Trả hàng'}
                  </button>
                )}
              </>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}
