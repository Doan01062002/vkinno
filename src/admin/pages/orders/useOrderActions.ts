import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useToast } from '../../components/Toast';
import { ApiClientError, apiFetch } from '../../lib/api';
import { formatVnd } from '../../lib/format';
import { TRANSITIONS, type TransitionTarget } from '../../lib/orderFlow';
import type { PaymentBody } from './PaymentDialog';
import type { ReturnLine } from './ReturnDialog';
import { orderKey, type OrderDetailData } from './types';

export interface OrderTransitionVars {
  orderId: number;
  orderCode: string;
  to: TransitionTarget;
  lines?: ReturnLine[];
}

export interface OrderPaymentVars {
  orderId: number;
  body: PaymentBody;
}

/** Làm mới toàn bộ cache đơn hàng, kho, công nợ và chuông thông báo sau khi đơn thay đổi. */
export function invalidateOrderRelatedCaches(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: ['/orders'] });
  void qc.invalidateQueries({ queryKey: ['/notifications'] });
  void qc.invalidateQueries({ queryKey: ['/products'] });
  void qc.invalidateQueries({ queryKey: ['/reports/stock-movement'] });
  void qc.invalidateQueries({ queryKey: ['product-picker'] });
  void qc.invalidateQueries({
    predicate: (q) =>
      typeof q.queryKey[0] === 'string' &&
      (q.queryKey[0].startsWith('/inventory') || q.queryKey[0].startsWith('/debts')),
  });
}

/** Mutation chuyển trạng thái đơn dùng chung giữa danh sách đơn và trang chi tiết. */
export function useOrderTransitionMutation(opts?: {
  onSuccess?: (updated: OrderDetailData, vars: OrderTransitionVars) => void;
  onError?: (error: unknown, retry: () => void, vars: OrderTransitionVars) => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();

  const mutation = useMutation({
    mutationFn: (v: OrderTransitionVars) =>
      apiFetch<OrderDetailData>(`/orders/${v.orderId}/transition`, {
        method: 'POST',
        json: v.lines ? { to: v.to, lines: v.lines } : { to: v.to },
      }),
    onSuccess: (updated, v) => {
      qc.setQueryData(orderKey(v.orderId), updated);
      invalidateOrderRelatedCaches(qc);
      toast.success(`Đơn ${updated.order_code || v.orderCode}: ${TRANSITIONS[v.to].label.toLowerCase()} thành công.`);
      opts?.onSuccess?.(updated, v);
    },
    onError: (e, v) => {
      // Xung đột kho/trạng thái: làm mới để giao diện phản ánh trạng thái mới nhất từ máy chủ.
      void qc.invalidateQueries({ queryKey: orderKey(v.orderId) });
      void qc.invalidateQueries({ queryKey: ['/orders'] });
      const retry = () => mutation.mutate(v);
      opts?.onError?.(e, retry, v);
      if (e instanceof ApiClientError && e.status === 0) {
        toast.error(e, { action: { label: 'Thử lại', onClick: retry } });
      } else {
        toast.error(e);
      }
    },
  });

  return mutation;
}

/** Mutation thu / hoàn tiền đơn hàng dùng chung giữa danh sách đơn và trang chi tiết. */
export function useOrderPaymentMutation(opts?: {
  onSuccess?: (res: { overpaid_vnd?: number }, vars: OrderPaymentVars) => void;
  onError?: (error: unknown, retry: () => void, vars: OrderPaymentVars) => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();

  const mutation = useMutation({
    mutationFn: (v: OrderPaymentVars) =>
      apiFetch<{ overpaid_vnd?: number }>(`/orders/${v.orderId}/payments`, {
        method: 'POST',
        json: v.body,
      }),
    onSuccess: (res, v) => {
      void qc.invalidateQueries({ queryKey: orderKey(v.orderId) });
      invalidateOrderRelatedCaches(qc);
      toast.success(v.body.kind === 'REFUND' ? 'Đã ghi nhận hoàn tiền.' : 'Đã ghi nhận thu tiền.');
      if (res?.overpaid_vnd) toast.info(`Đơn đang thu dư ${formatVnd(res.overpaid_vnd)}.`);
      opts?.onSuccess?.(res, v);
    },
    onError: (e, v) => {
      const retry = () => mutation.mutate(v);
      opts?.onError?.(e, retry, v);
      if (e instanceof ApiClientError && e.status === 0) {
        toast.error(e, { action: { label: 'Thử lại', onClick: retry } });
      } else {
        toast.error(e);
      }
    },
  });

  return mutation;
}
