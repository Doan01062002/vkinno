import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Pencil, Plus, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  DEFAULT_STAFF_PERMISSIONS,
  PERMISSION_DEFS,
  resolveEffectivePermissions,
  type PermissionKey,
} from '../../shared/permissions';
import { Button } from '../components/Button';
import { DataTable, type Column } from '../components/DataTable';
import { Field, inputClass } from '../components/Field';
import { FormDialog } from '../components/FormDialog';
import { useToast } from '../components/Toast';
import { apiFetch, errorMessage, fieldErrors } from '../lib/api';
import { ME_QUERY_KEY, useMe } from '../lib/auth';
import { formatDate } from '../lib/format';

export interface UserRow {
  id: number;
  email: string;
  name: string;
  role: 'ADMIN' | 'STAFF';
  is_active: number | boolean;
  permissions?: PermissionKey[];
  has_custom_permissions?: boolean;
  last_login_at: string | null;
  created_at: string;
}

const ROLE_LABELS = { ADMIN: 'Quản trị', STAFF: 'Nhân viên' } as const;
const MIN_PASSWORD = 10;

type Dialog =
  | { kind: 'create' }
  | { kind: 'edit'; user: UserRow }
  | { kind: 'reset'; user: UserRow }
  | { kind: 'permissions'; user: UserRow }
  | null;

function RoleSelect({
  id,
  value,
  disabled,
  onChange,
}: {
  id: string;
  value: string;
  disabled?: boolean;
  onChange: (v: 'ADMIN' | 'STAFF') => void;
}) {
  return (
    <select
      id={id}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value as 'ADMIN' | 'STAFF')}
      className={inputClass}
    >
      <option value="STAFF">{ROLE_LABELS.STAFF}</option>
      <option value="ADMIN">{ROLE_LABELS.ADMIN}</option>
    </select>
  );
}

function CreateDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState({ email: '', name: '', role: 'STAFF' as 'ADMIN' | 'STAFF', password: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState('');

  useEffect(() => {
    setForm({ email: '', name: '', role: 'STAFF', password: '' });
    setErrors({});
    setServerError('');
  }, [open]);

  const create = useMutation({
    mutationFn: () =>
      apiFetch('/users', { method: 'POST', json: { ...form, email: form.email.trim(), name: form.name.trim() } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['/users'] });
      toast.success('Đã tạo tài khoản.');
      setForm((f) => ({ ...f, password: '' }));
      onClose();
    },
    onError: (e) => {
      setErrors(fieldErrors(e));
      setServerError(errorMessage(e));
    },
  });

  return (
    <FormDialog
      open={open}
      title="Thêm tài khoản"
      submitLabel="Tạo tài khoản"
      submitting={create.isPending}
      onClose={onClose}
      onSubmit={() => {
        const next: Record<string, string> = {};
        if (!form.email.trim()) next.email = 'Nhập email.';
        if (!form.name.trim()) next.name = 'Nhập tên.';
        if (form.password.length < MIN_PASSWORD) next.password = `Mật khẩu tối thiểu ${MIN_PASSWORD} ký tự.`;
        setErrors(next);
        setServerError('');
        if (Object.keys(next).length === 0) create.mutate();
      }}
    >
      {serverError && (
        <p role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">
          {serverError}
        </p>
      )}
      <Field label="Email" htmlFor="u-email" required error={errors.email}>
        <input id="u-email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className={inputClass} aria-invalid={!!errors.email} />
      </Field>
      <Field label="Họ tên" htmlFor="u-name" required error={errors.name}>
        <input id="u-name" value={form.name} maxLength={100} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputClass} aria-invalid={!!errors.name} />
      </Field>
      <Field label="Vai trò" htmlFor="u-role" hint="Nếu chọn Nhân viên, sau khi tạo có thể bấm vào dòng để phân quyền chi tiết.">
        <RoleSelect id="u-role" value={form.role} onChange={(role) => setForm({ ...form, role })} />
      </Field>
      <Field label="Mật khẩu" htmlFor="u-password" required error={errors.password} hint={`Tối thiểu ${MIN_PASSWORD} ký tự.`}>
        <input id="u-password" type="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} className={inputClass} aria-invalid={!!errors.password} />
      </Field>
    </FormDialog>
  );
}

function EditDialog({ user, isSelf, onClose }: { user: UserRow | null; isSelf: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState('');
  const [role, setRole] = useState<'ADMIN' | 'STAFF'>('STAFF');
  const [active, setActive] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (user) {
      setName(user.name);
      setRole(user.role);
      setActive(!!user.is_active);
      setError('');
    }
  }, [user]);

  const selfAdminLocked = isSelf && user?.role === 'ADMIN';

  const update = useMutation({
    mutationFn: () =>
      apiFetch(`/users/${user?.id}`, {
        method: 'PUT',
        json: {
          name: name.trim(),
          role: selfAdminLocked ? 'ADMIN' : role,
          is_active: selfAdminLocked ? true : active,
        },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['/users'] });
      void qc.invalidateQueries({ queryKey: ME_QUERY_KEY });
      toast.success('Đã cập nhật tài khoản.');
      onClose();
    },
    onError: (e) => setError(errorMessage(e)),
  });

  return (
    <FormDialog
      open={user !== null}
      title={`Sửa tài khoản ${user?.email ?? ''}`}
      submitting={update.isPending}
      onClose={onClose}
      onSubmit={() => {
        if (!name.trim()) {
          setError('Nhập tên.');
          return;
        }
        setError('');
        update.mutate();
      }}
    >
      {error && (
        <p role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}
      <Field label="Họ tên" htmlFor="ue-name" required>
        <input id="ue-name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} className={inputClass} />
      </Field>
      <Field
        label="Vai trò"
        htmlFor="ue-role"
        hint={
          selfAdminLocked
            ? 'Tài khoản quản trị đang đăng nhập không thể tự đổi xuống Nhân viên hoặc tự khoá.'
            : undefined
        }
      >
        <RoleSelect id="ue-role" value={role} disabled={selfAdminLocked} onChange={setRole} />
      </Field>
      <label className={`flex items-center gap-2 text-sm ${selfAdminLocked ? 'text-muted' : 'text-fg'}`}>
        <input
          type="checkbox"
          checked={active}
          disabled={selfAdminLocked}
          onChange={(e) => setActive(e.target.checked)}
        />
        Đang hoạt động
      </label>
    </FormDialog>
  );
}

function PermissionsDialog({ user, onClose }: { user: UserRow | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [selected, setSelected] = useState<Set<PermissionKey>>(new Set());
  const [resetDefault, setResetDefault] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (user) {
      const effective = resolveEffectivePermissions(user.role, user.permissions ?? null);
      setSelected(new Set(effective));
      setResetDefault(!user.has_custom_permissions);
      setError('');
    }
  }, [user]);

  const groups = [...new Set(PERMISSION_DEFS.map((p) => p.group))];

  const save = useMutation({
    mutationFn: () =>
      apiFetch(`/users/${user?.id}/permissions`, {
        method: 'PUT',
        json: { permissions: resetDefault ? null : [...selected] },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['/users'] });
      void qc.invalidateQueries({ queryKey: ME_QUERY_KEY });
      toast.success('Đã lưu phân quyền cho nhân viên.');
      onClose();
    },
    onError: (e) => setError(errorMessage(e)),
  });

  const toggle = (key: PermissionKey) => {
    setResetDefault(false);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <FormDialog
      open={user !== null}
      title={`Phân quyền thao tác: ${user?.name ?? ''}`}
      submitLabel="Lưu phân quyền"
      submitting={save.isPending}
      onClose={onClose}
      onSubmit={() => {
        setError('');
        save.mutate();
      }}
    >
      {error && (
        <p role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-subtle px-3 py-2 text-xs text-muted">
          <span>
            Đang bật <strong className="text-fg">{selected.size}</strong> / {PERMISSION_DEFS.length} quyền. Các mục hệ thống lõi (Tài khoản, Cài đặt, Sao lưu) chỉ dành cho Quản trị.
          </span>
          <div className="flex flex-wrap gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => {
                setSelected(new Set(DEFAULT_STAFF_PERMISSIONS));
                setResetDefault(true);
              }}
            >
              Mặc định nhân viên
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => {
                setSelected(new Set(PERMISSION_DEFS.filter((p) => p.key !== 'costs.view').map((p) => p.key)));
                setResetDefault(false);
              }}
            >
              Chọn hết nghiệp vụ
            </Button>
          </div>
        </div>

        <div className="max-h-[52vh] space-y-4 overflow-y-auto pr-1">
          {groups.map((group) => (
            <fieldset key={group} className="space-y-2 rounded-lg border border-line p-3">
              <legend className="px-1 text-xs font-semibold tracking-wide text-muted uppercase">{group}</legend>
              <div className="space-y-2">
                {PERMISSION_DEFS.filter((p) => p.group === group).map((p) => (
                  <label
                    key={p.key}
                    className="flex cursor-pointer items-start gap-2.5 rounded-md p-1.5 text-sm hover:bg-subtle/60"
                  >
                    <input
                      type="checkbox"
                      className="mt-0.5 shrink-0"
                      checked={selected.has(p.key)}
                      onChange={() => toggle(p.key)}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-1.5 font-medium text-fg">
                        {p.label}
                        {p.sensitive && (
                          <span className="rounded bg-warning/15 px-1.5 py-0.5 text-[11px] font-medium text-warning">
                            Nhạy cảm
                          </span>
                        )}
                      </span>
                      <span className="block text-xs text-muted">{p.description}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
        </div>
      </div>
    </FormDialog>
  );
}

function ResetDialog({ user, onClose }: { user: UserRow | null; onClose: () => void }) {
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    setPassword('');
    setError('');
  }, [user]);

  const reset = useMutation({
    mutationFn: () => apiFetch(`/users/${user?.id}/reset-password`, { method: 'POST', json: { password } }),
    onSuccess: () => {
      toast.success('Đã đặt lại mật khẩu.');
      setPassword('');
      onClose();
    },
    onError: (e) => setError(errorMessage(e)),
  });

  return (
    <FormDialog
      open={user !== null}
      title={`Đặt lại mật khẩu cho ${user?.name ?? ''}`}
      submitLabel="Đặt lại mật khẩu"
      submitting={reset.isPending}
      onClose={onClose}
      onSubmit={() => {
        if (password.length < MIN_PASSWORD) {
          setError(`Mật khẩu tối thiểu ${MIN_PASSWORD} ký tự.`);
          return;
        }
        setError('');
        reset.mutate();
      }}
    >
      <Field
        label="Mật khẩu mới"
        htmlFor="ur-password"
        required
        error={error}
        hint={`Tối thiểu ${MIN_PASSWORD} ký tự. Hãy báo mật khẩu cho người dùng.`}
      >
        <input
          id="ur-password"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className={inputClass}
          aria-invalid={!!error}
        />
      </Field>
    </FormDialog>
  );
}

/** Quản lý tài khoản: danh sách, thêm, sửa tên/vai trò/trạng thái, phân quyền STAFF và đặt lại mật khẩu. */
export function Users() {
  const { user: me } = useMe();
  const [dialog, setDialog] = useState<Dialog>(null);
  const q = useQuery({ queryKey: ['/users'], queryFn: () => apiFetch<{ items: UserRow[] }>('/users') });
  const rows = q.data?.items ?? [];
  const close = () => setDialog(null);

  const columns: Column<UserRow>[] = [
    {
      key: 'name',
      header: 'Họ tên',
      cell: (u) => (
        <div className="min-w-0">
          <span className="font-medium text-fg">
            {u.name}
            {u.id === me?.id ? ' (bạn)' : ''}
          </span>
          {u.role === 'STAFF' && (
            <p className="text-xs text-muted">Bấm vào dòng để cấp/thu hồi quyền thao tác</p>
          )}
        </div>
      ),
    },
    { key: 'email', header: 'Email' },
    {
      key: 'role',
      header: 'Vai trò & Quyền',
      cell: (u) => {
        if (u.role === 'ADMIN') return <span className="font-medium text-primary">Quản trị (Toàn quyền)</span>;
        const count = resolveEffectivePermissions('STAFF', u.permissions ?? null).length;
        return (
          <span className="text-fg">
            Nhân viên{' '}
            <span className="text-xs text-muted">
              · {count} quyền{u.has_custom_permissions ? ' (tuỳ chỉnh)' : ''}
            </span>
          </span>
        );
      },
    },
    {
      key: 'is_active',
      header: 'Trạng thái',
      cell: (u) => (u.is_active ? 'Hoạt động' : <span className="text-danger">Đã khoá</span>),
    },
    {
      key: 'last_login_at',
      header: 'Đăng nhập gần nhất',
      cell: (u) => (u.last_login_at ? formatDate(u.last_login_at, { time: true }) : '—'),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      cell: (u) => (
        <span className="inline-flex flex-wrap justify-end gap-1">
          {u.role === 'STAFF' && (
            <Button
              size="sm"
              variant="secondary"
              aria-label={`Phân quyền ${u.email}`}
              onClick={(e) => {
                e.stopPropagation();
                setDialog({ kind: 'permissions', user: u });
              }}
            >
              <ShieldCheck size={14} aria-hidden /> Phân quyền
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            aria-label={`Sửa ${u.email}`}
            onClick={(e) => {
              e.stopPropagation();
              setDialog({ kind: 'edit', user: u });
            }}
          >
            <Pencil size={14} aria-hidden /> Sửa
          </Button>
          <Button
            size="sm"
            variant="ghost"
            aria-label={`Đặt lại mật khẩu ${u.email}`}
            onClick={(e) => {
              e.stopPropagation();
              setDialog({ kind: 'reset', user: u });
            }}
          >
            <KeyRound size={14} aria-hidden /> Mật khẩu
          </Button>
        </span>
      ),
    },
  ];

  return (
    <>
      {q.isError && (
        <p role="alert" className="mb-3 rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">
          {errorMessage(q.error)}{' '}
          <button type="button" className="underline" onClick={() => void q.refetch()}>
            Thử lại
          </button>
        </p>
      )}
      <DataTable
        columns={columns}
        rows={rows}
        total={rows.length}
        page={1}
        loading={q.isLoading}
        onPageChange={() => {}}
        onRowClick={(u) => setDialog(u.role === 'STAFF' ? { kind: 'permissions', user: u } : { kind: 'edit', user: u })}
        actions={
          <Button onClick={() => setDialog({ kind: 'create' })}>
            <Plus size={16} aria-hidden /> Thêm tài khoản
          </Button>
        }
        empty="Chưa có tài khoản"
      />
      <CreateDialog open={dialog?.kind === 'create'} onClose={close} />
      <EditDialog
        user={dialog?.kind === 'edit' ? dialog.user : null}
        isSelf={dialog?.kind === 'edit' && dialog.user.id === me?.id}
        onClose={close}
      />
      <PermissionsDialog
        user={dialog?.kind === 'permissions' ? dialog.user : null}
        onClose={close}
      />
      <ResetDialog user={dialog?.kind === 'reset' ? dialog.user : null} onClose={close} />
    </>
  );
}
