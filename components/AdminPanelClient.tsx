'use client';

import type React from 'react';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type {
  AdminCertificateRecord,
  CertificateHistoryAction,
  CertificateHistoryEntry,
} from '@/lib/admin-certificates';
import {
  createInitialAdminAuthState,
  INITIAL_ADMIN_LEDGER_STATE,
  INITIAL_ADMIN_MODAL_STATE,
  transitionAdminAuth,
  transitionAdminLedger,
  transitionAdminModal,
  type AdminTab,
  type CertificateFormState,
} from '@/lib/state-machines/admin';
import {
  formatCertificateInput,
  generateRandomCertificateId,
  isCertificateStatusActive,
} from '@/lib/verification';
import { QrGeneratorClient, type QrCertificateSummary } from './QrGeneratorClient';
import { useToast } from './useToast';

interface AdminPanelClientProps {
  initialAuthenticated: boolean;
  initialExpiresAt: number | null;
  initialExpiredNotice: boolean;
}

type StatusFilter = 'all' | 'active' | 'inactive';
type HistoryActionFilter = 'all' | CertificateHistoryAction;
type SortField = 'name' | 'programme' | 'issuedOn' | 'status';
type SortDirection = 'asc' | 'desc';

function formatHistoryTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const STATUS_PRESETS = ['Valid', 'Verified', 'Revoked', 'Expired', 'Suspended'] as const;

function formatStatusLabel(status: string): string {
  const trimmed = status.trim();
  if (!trimmed) return 'Unknown';
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

function emptyFormState(): CertificateFormState {
  return {
    certId: generateRandomCertificateId(),
    name: '',
    programme: '',
    term: '',
    issuedOn: new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
    statusPreset: 'Valid',
    customStatus: '',
    notes: '',
  };
}

function initialEmptyFormPlaceholder(): CertificateFormState {
  return {
    certId: '',
    name: '',
    programme: '',
    term: '',
    issuedOn: '',
    statusPreset: 'Valid',
    customStatus: '',
    notes: '',
  };
}

function recordToFormState(rec: AdminCertificateRecord): CertificateFormState {
  const matchedPreset = STATUS_PRESETS.find(
    (preset) => preset.toLowerCase() === rec.status.trim().toLowerCase()
  );
  return {
    certId: rec.certId ?? '',
    name: rec.name,
    programme: rec.programme,
    term: rec.term,
    issuedOn: rec.issuedOn,
    statusPreset: matchedPreset ?? '__custom__',
    customStatus: matchedPreset ? '' : rec.status,
    notes: rec.notes,
  };
}

function resolveStatusValue(form: CertificateFormState): string {
  return form.statusPreset === '__custom__'
    ? form.customStatus.trim()
    : form.statusPreset;
}

function formatCountdown(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function AdminPanelClient({
  initialAuthenticated,
  initialExpiresAt,
  initialExpiredNotice,
}: AdminPanelClientProps) {
  const [authState, dispatchAuth] = useReducer(
    transitionAdminAuth,
    undefined,
    () =>
      createInitialAdminAuthState(
        initialAuthenticated,
        initialExpiresAt,
        initialExpiredNotice
      )
  );
  const authenticated = authState.status === 'authenticated';
  const expiresAt = authState.status === 'authenticated' ? authState.expiresAt : null;
  const remainingMs = authState.status === 'authenticated' ? authState.remainingMs : 0;
  const expiredNotice =
    authState.status === 'unauthenticated' && authState.expiredNotice;
  const loginLoading = authState.status === 'authenticating';
  const loginError = authState.status === 'unauthenticated' ? authState.error : '';

  // Login form inputs
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Dashboard & Ledger state
  const [activeTab, setActiveTab] = useState<AdminTab>('certificates');
  const [ledgerState, dispatchLedger] = useReducer(
    transitionAdminLedger,
    INITIAL_ADMIN_LEDGER_STATE
  );
  const certificates = ledgerState.certificates;
  const loadingList = ledgerState.status === 'loading';
  const listError =
    ledgerState.status === 'error' || ledgerState.status === 'unconfigured'
      ? ledgerState.errorMessage
      : '';
  const serviceRoleConfigured = ledgerState.status !== 'unconfigured';
  const schemaNeedsMigration = ledgerState.schemaNeedsMigration;
  const lookupLoading = ledgerState.lookupStatus === 'looking_up';

  // Search, Filter, Sort & Lookup
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [sortField, setSortField] = useState<SortField | null>(null);
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');
  const [lookupIdInput, setLookupIdInput] = useState('');

  // Add Certificate form
  const [addForm, setAddForm] = useState<CertificateFormState>(initialEmptyFormPlaceholder);
  const [addFormError, setAddFormError] = useState('');

  useEffect(() => {
    setAddForm((prev) =>
      prev.certId || prev.issuedOn ? prev : emptyFormState()
    );
  }, []);

  // Edit & Mandatory "confirm" Modal Workflow
  const editDialogRef = useRef<HTMLDialogElement | null>(null);
  const confirmDialogRef = useRef<HTMLDialogElement | null>(null);
  const confirmInputRef = useRef<HTMLInputElement | null>(null);
  const [modalState, dispatchModal] = useReducer(
    transitionAdminModal,
    INITIAL_ADMIN_MODAL_STATE
  );
  const editingRecord = modalState.status === 'editing' ? modalState.record : null;
  const editForm = modalState.status === 'editing' ? modalState.form : null;
  const editFormError = modalState.status === 'editing' ? modalState.error : '';
  const pendingAction =
    modalState.status === 'confirming' || modalState.status === 'submitting'
      ? modalState.action
      : null;
  const confirmText =
    modalState.status === 'confirming' || modalState.status === 'submitting'
      ? modalState.confirmText
      : '';
  const confirmSubmitting = modalState.status === 'submitting';
  const confirmError = modalState.status === 'confirming' ? modalState.error : '';

  // QR Tab target
  const [qrTargetId, setQrTargetId] = useState('');
  const [qrTargetSummary, setQrTargetSummary] = useState<QrCertificateSummary | null>(null);

  // Edit History Tab state
  const [historyEntries, setHistoryEntries] = useState<CertificateHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [historyAvailable, setHistoryAvailable] = useState(true);
  const [historyActionFilter, setHistoryActionFilter] = useState<HistoryActionFilter>('all');
  const [historySearch, setHistorySearch] = useState('');
  const [historyCertFilter, setHistoryCertFilter] = useState<{ id: string; label: string } | null>(null);

  // Toast
  const { toastMessage, toastVisible, showToast } = useToast(3200);

  // Keep native <dialog> elements synchronized with modalState
  useEffect(() => {
    const editDialog = editDialogRef.current;
    const confirmDialog = confirmDialogRef.current;
    const isEditing = modalState.status === 'editing';
    const isConfirming =
      modalState.status === 'confirming' || modalState.status === 'submitting';

    if (editDialog) {
      if (isEditing && !editDialog.open) {
        editDialog.showModal();
      } else if (!isEditing && editDialog.open) {
        editDialog.close();
      }
    }

    if (confirmDialog) {
      if (isConfirming && !confirmDialog.open) {
        confirmDialog.showModal();
        requestAnimationFrame(() => confirmInputRef.current?.focus());
      } else if (!isConfirming && confirmDialog.open) {
        confirmDialog.close();
      }
    }
  }, [modalState.status]);

  const expireSessionLocally = useCallback((showExpiredBanner: boolean) => {
    dispatchAuth({ type: 'EXPIRE_SESSION', showExpiredBanner });
    dispatchLedger({ type: 'RESET' });
    dispatchModal({ type: 'FORCE_CLOSE' });
    fetch('/api/admin/logout', { method: 'POST' }).catch(() => {});
  }, []);

  // Live 30-minute session countdown & auto-expiration
  useEffect(() => {
    if (!authenticated || !expiresAt) return;

    const tick = () => {
      const now = Date.now();
      if (expiresAt - now <= 0) {
        expireSessionLocally(true);
      } else {
        dispatchAuth({ type: 'SESSION_TICK', nowMs: now });
      }
    };

    tick();
    const interval = setInterval(tick, 1000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        tick();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [authenticated, expiresAt, expireSessionLocally]);

  const fetchCertificates = useCallback(async () => {
    dispatchLedger({ type: 'FETCH_START' });
    try {
      const res = await fetch('/api/admin/certificates', { cache: 'no-store' });
      const data = (await res.json()) as {
        success?: boolean;
        expired?: boolean;
        serviceRoleConfigured?: boolean;
        schemaNeedsMigration?: boolean;
        certificates?: AdminCertificateRecord[];
        message?: string;
      };

      if (res.status === 401) {
        expireSessionLocally(Boolean(data.expired));
        return;
      }

      if (res.status === 503 && data.serviceRoleConfigured === false) {
        dispatchLedger({
          type: 'FETCH_UNCONFIGURED',
          message: data.message || 'Server service role key is not configured.',
        });
        return;
      }

      if (!res.ok || !data.success) {
        dispatchLedger({
          type: 'FETCH_FAILED',
          message: data.message || 'Could not load certificates.',
        });
        return;
      }

      dispatchLedger({
        type: 'FETCH_SUCCEEDED',
        certificates: data.certificates || [],
        schemaNeedsMigration: Boolean(data.schemaNeedsMigration),
      });
    } catch {
      dispatchLedger({
        type: 'FETCH_FAILED',
        message: 'Network error while loading certificates.',
      });
    }
  }, [expireSessionLocally]);

  useEffect(() => {
    if (authenticated) {
      fetchCertificates();
    }
  }, [authenticated, fetchCertificates]);

  const fetchHistory = useCallback(
    async (certificateHash?: string | null) => {
      setHistoryLoading(true);
      setHistoryError('');
      try {
        const qs = new URLSearchParams({ history: '1' });
        if (certificateHash) {
          qs.set('certificateId', certificateHash);
        }
        const res = await fetch(`/api/admin/certificates?${qs.toString()}`, {
          cache: 'no-store',
        });
        const data = (await res.json()) as {
          success?: boolean;
          expired?: boolean;
          historyAvailable?: boolean;
          schemaNeedsMigration?: boolean;
          history?: CertificateHistoryEntry[];
          message?: string;
        };

        if (res.status === 401) {
          expireSessionLocally(Boolean(data.expired));
          return;
        }

        if (!res.ok || !data.success) {
          setHistoryError(data.message || 'Could not load edit history.');
          return;
        }

        if (data.schemaNeedsMigration) {
          dispatchLedger({ type: 'MARK_SCHEMA_NEEDS_MIGRATION' });
        }

        setHistoryAvailable(data.historyAvailable !== false);
        setHistoryEntries(data.history || []);
      } catch {
        setHistoryError('Network error while loading edit history.');
      } finally {
        setHistoryLoading(false);
      }
    },
    [expireSessionLocally]
  );

  useEffect(() => {
    if (authenticated && activeTab === 'history') {
      fetchHistory(historyCertFilter?.id ?? null);
    }
  }, [authenticated, activeTab, historyCertFilter?.id, fetchHistory]);

  const handleLoginSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!password) return;
    dispatchAuth({ type: 'LOGIN_SUBMIT' });

    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });

      const data = (await res.json()) as {
        success?: boolean;
        expiresAt?: number;
        message?: string;
      };

      if (!res.ok || !data.success || !data.expiresAt) {
        dispatchAuth({
          type: 'LOGIN_FAILED',
          message: data.message || 'Authentication failed.',
        });
        return;
      }

      setPassword('');
      setShowPassword(false);
      dispatchAuth({
        type: 'LOGIN_SUCCEEDED',
        expiresAt: data.expiresAt,
        nowMs: Date.now(),
      });
      showToast('Signed in to Admin Console (30-minute session).');
    } catch {
      dispatchAuth({
        type: 'LOGIN_FAILED',
        message: 'Unable to reach authentication server.',
      });
    }
  };

  const handleLogout = async () => {
    await fetch('/api/admin/logout', { method: 'POST' }).catch(() => {});
    dispatchAuth({ type: 'LOGOUT' });
    dispatchLedger({ type: 'RESET' });
    dispatchModal({ type: 'FORCE_CLOSE' });
    showToast('Signed out of Admin Console.');
  };

  const closeConfirmModal = () => {
    dispatchModal({ type: 'CLOSE_MODAL' });
  };

  const openEditModal = (rec: AdminCertificateRecord) => {
    dispatchModal({
      type: 'OPEN_EDIT',
      record: rec,
      form: recordToFormState(rec),
    });
  };

  const closeEditModal = () => {
    dispatchModal({ type: 'CLOSE_MODAL' });
  };

  const handleLookupById = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const cleaned = lookupIdInput.trim().toUpperCase();
    if (!cleaned) return;
    dispatchLedger({ type: 'LOOKUP_START' });
    try {
      const res = await fetch(
        `/api/admin/certificates?certId=${encodeURIComponent(cleaned)}`,
        { cache: 'no-store' }
      );
      const data = (await res.json()) as {
        success?: boolean;
        expired?: boolean;
        certificate?: AdminCertificateRecord;
        message?: string;
      };
      if (res.status === 401) {
        expireSessionLocally(Boolean(data.expired));
        return;
      }
      if (!res.ok || !data.success || !data.certificate) {
        dispatchLedger({
          type: 'LOOKUP_FAILED',
          message: data.message || `No record found for ${cleaned}.`,
        });
        return;
      }
      dispatchLedger({ type: 'LOOKUP_SUCCEEDED' });
      openEditModal(data.certificate);
    } catch {
      dispatchLedger({
        type: 'LOOKUP_FAILED',
        message: 'Failed to look up Certificate ID.',
      });
    }
  };

  const handleAddSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setAddFormError('');
    const status = resolveStatusValue(addForm);
    if (!addForm.certId.trim() || !addForm.name.trim() || !addForm.programme.trim() || !addForm.issuedOn.trim() || !status) {
      setAddFormError('Please fill in Certificate ID, Candidate Name, Programme, Issued Date, and Status.');
      return;
    }

    const cleanCertId = addForm.certId.trim().toUpperCase();
    dispatchModal({
      type: 'OPEN_CONFIRM',
      action: {
        type: 'create',
        title: 'Confirm New Certificate',
        description: 'Review the details below and type "confirm" to add this certificate to the verification ledger.',
        payload: {
          certId: cleanCertId,
          name: addForm.name.trim(),
          programme: addForm.programme.trim(),
          term: addForm.term.trim(),
          issuedOn: addForm.issuedOn.trim(),
          status,
          notes: addForm.notes.trim(),
        },
        changes: [
          { label: 'Certificate ID', to: cleanCertId },
          { label: 'Candidate Name', to: addForm.name.trim() },
          { label: 'Programme', to: addForm.programme.trim() },
          { label: 'Term', to: addForm.term.trim() || '—' },
          { label: 'Issued Date', to: addForm.issuedOn.trim() },
          { label: 'Status', to: status },
          ...(addForm.notes.trim() ? [{ label: 'Notes', to: addForm.notes.trim() }] : []),
        ],
      },
    });
  };

  const handleEditSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!editingRecord || !editForm) return;
    dispatchModal({ type: 'SET_EDIT_ERROR', message: '' });
    const status = resolveStatusValue(editForm);
    if (!editForm.name.trim() || !editForm.programme.trim() || !editForm.issuedOn.trim() || !status) {
      dispatchModal({
        type: 'SET_EDIT_ERROR',
        message: 'Candidate Name, Programme, Issued Date, and Status are required.',
      });
      return;
    }

    const nextCertId = editForm.certId.trim().toUpperCase();
    const changes: Array<{ label: string; from?: string; to: string }> = [];
    if (nextCertId !== (editingRecord.certId ?? '')) {
      changes.push({ label: 'Certificate ID', from: editingRecord.certId || 'Not stored', to: nextCertId || '—' });
    }
    if (editForm.name.trim() !== editingRecord.name) {
      changes.push({ label: 'Candidate Name', from: editingRecord.name, to: editForm.name.trim() });
    }
    if (editForm.programme.trim() !== editingRecord.programme) {
      changes.push({ label: 'Programme', from: editingRecord.programme, to: editForm.programme.trim() });
    }
    if (editForm.term.trim() !== editingRecord.term) {
      changes.push({ label: 'Term', from: editingRecord.term || '—', to: editForm.term.trim() || '—' });
    }
    if (editForm.issuedOn.trim() !== editingRecord.issuedOn) {
      changes.push({ label: 'Issued Date', from: editingRecord.issuedOn, to: editForm.issuedOn.trim() });
    }
    if (status !== editingRecord.status) {
      changes.push({ label: 'Status', from: editingRecord.status, to: status });
    }
    if (editForm.notes.trim() !== editingRecord.notes) {
      changes.push({ label: 'Notes', from: editingRecord.notes || '—', to: editForm.notes.trim() || '—' });
    }

    if (changes.length === 0) {
      dispatchModal({ type: 'SET_EDIT_ERROR', message: 'No fields were modified.' });
      return;
    }

    dispatchModal({
      type: 'OPEN_CONFIRM',
      action: {
        type: 'update',
        title: 'Confirm Certificate Changes',
        description: 'Review your edits below and type "confirm" to save them to the database.',
        payload: {
          id: editingRecord.id,
          certId: nextCertId,
          name: editForm.name.trim(),
          programme: editForm.programme.trim(),
          term: editForm.term.trim(),
          issuedOn: editForm.issuedOn.trim(),
          status,
          notes: editForm.notes.trim(),
        },
        changes,
      },
    });
  };

  const handleRequestDelete = (rec: AdminCertificateRecord) => {
    dispatchModal({
      type: 'OPEN_CONFIRM',
      action: {
        type: 'delete',
        title: 'Confirm Certificate Deletion',
        description: 'This permanently removes the record from the verification ledger. Type "confirm" to proceed.',
        payload: { id: rec.id },
        changes: [
          ...(rec.certId ? [{ label: 'Certificate ID', to: rec.certId }] : []),
          { label: 'Candidate Name', to: rec.name },
          { label: 'Programme', to: rec.programme },
          { label: 'Status', to: rec.status },
        ],
      },
    });
  };

  const handleConfirmExecute = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!pendingAction) return;
    if (confirmText.trim().toLowerCase() !== 'confirm') {
      dispatchModal({
        type: 'SET_CONFIRM_ERROR',
        message: 'Please type the exact word "confirm" to proceed.',
      });
      return;
    }

    const actionSnapshot = pendingAction;
    const confirmationSnapshot = confirmText;
    dispatchModal({ type: 'SUBMIT_CONFIRM' });

    const method =
      actionSnapshot.type === 'create'
        ? 'POST'
        : actionSnapshot.type === 'update'
        ? 'PATCH'
        : 'DELETE';

    try {
      const res = await fetch('/api/admin/certificates', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...actionSnapshot.payload,
          confirmation: confirmationSnapshot,
        }),
      });

      const data = (await res.json()) as {
        success?: boolean;
        expired?: boolean;
        schemaNeedsMigration?: boolean;
        certificate?: AdminCertificateRecord;
        message?: string;
      };

      if (res.status === 401) {
        expireSessionLocally(Boolean(data.expired));
        return;
      }

      if (!res.ok || !data.success) {
        dispatchModal({
          type: 'SUBMIT_FAILED',
          message: data.message || 'Operation failed.',
        });
        return;
      }

      if (data.schemaNeedsMigration) {
        dispatchLedger({ type: 'MARK_SCHEMA_NEEDS_MIGRATION' });
      }

      const savedCert = data.certificate;
      dispatchModal({ type: 'SUBMIT_SUCCEEDED' });

      if (actionSnapshot.type === 'create') {
        setAddForm(emptyFormState());
        if (savedCert?.certId) {
          setQrTargetId(savedCert.certId);
          setQrTargetSummary({
            certId: savedCert.certId,
            name: savedCert.name,
            programme: savedCert.programme,
            term: savedCert.term,
            issuedOn: savedCert.issuedOn,
            status: savedCert.status,
            qrSvg: savedCert.qrSvg,
          });
        }
        setActiveTab('certificates');
        showToast(data.message || 'New certificate added.');
      } else if (actionSnapshot.type === 'update') {
        if (
          savedCert &&
          savedCert.certId &&
          qrTargetSummary?.certId?.trim().toUpperCase() === savedCert.certId.trim().toUpperCase()
        ) {
          setQrTargetSummary({
            certId: savedCert.certId,
            name: savedCert.name,
            programme: savedCert.programme,
            term: savedCert.term,
            issuedOn: savedCert.issuedOn,
            status: savedCert.status,
            qrSvg: savedCert.qrSvg,
          });
        }
        showToast(data.message || 'Certificate updated.');
      } else {
        const deletedRecord = certificates.find((item) => item.id === actionSnapshot.payload.id);
        if (
          deletedRecord?.certId &&
          qrTargetSummary?.certId?.trim().toUpperCase() === deletedRecord.certId.trim().toUpperCase()
        ) {
          setQrTargetSummary(null);
        }
        showToast(data.message || 'Certificate deleted.');
      }

      await fetchCertificates();
      if (activeTab === 'history') {
        await fetchHistory(historyCertFilter?.id ?? null);
      }
    } catch {
      dispatchModal({
        type: 'SUBMIT_FAILED',
        message: 'Network error while applying change.',
      });
    }
  };

  const openQrForRecord = (rec: AdminCertificateRecord) => {
    setQrTargetId(rec.certId || '');
    setQrTargetSummary({
      certId: rec.certId,
      name: rec.name,
      programme: rec.programme,
      term: rec.term,
      issuedOn: rec.issuedOn,
      status: rec.status,
      qrSvg: rec.qrSvg,
    });
    setActiveTab('qr');
  };

  const openHistoryForRecord = (rec: AdminCertificateRecord) => {
    closeEditModal();
    setHistoryCertFilter({
      id: rec.id,
      label: rec.certId || rec.name,
    });
    setHistoryActionFilter('all');
    setActiveTab('history');
  };

  const ledgerCounts = useMemo(() => {
    let active = 0;
    let inactive = 0;
    for (const item of certificates) {
      if (isCertificateStatusActive(item.status)) {
        active += 1;
      } else {
        inactive += 1;
      }
    }
    return { total: certificates.length, active, inactive };
  }, [certificates]);

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      if (sortDirection === 'asc') {
        setSortDirection('desc');
      } else {
        setSortField(null);
        setSortDirection('asc');
      }
    } else {
      setSortField(field);
      setSortDirection('asc');
    }
  };

  const showCertIdColumn = useMemo(
    () => certificates.some((item) => Boolean(item.certId)),
    [certificates]
  );

  const filteredCertificates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = certificates.filter((item) => {
      const isActive = isCertificateStatusActive(item.status);
      if (statusFilter === 'active' && !isActive) return false;
      if (statusFilter === 'inactive' && isActive) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        (item.certId || '').toLowerCase().includes(q) ||
        item.programme.toLowerCase().includes(q) ||
        item.term.toLowerCase().includes(q) ||
        item.issuedOn.toLowerCase().includes(q) ||
        item.status.toLowerCase().includes(q)
      );
    });

    if (!sortField) return filtered;

    return [...filtered].sort((a, b) => {
      const valA = a[sortField].trim().toLowerCase();
      const valB = b[sortField].trim().toLowerCase();
      const cmp = valA.localeCompare(valB);
      return sortDirection === 'asc' ? cmp : -cmp;
    });
  }, [certificates, searchQuery, statusFilter, sortField, sortDirection]);

  const filteredHistoryEntries = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return historyEntries.filter((entry) => {
      if (historyActionFilter !== 'all' && entry.action !== historyActionFilter) return false;
      if (!q) return true;
      return (
        (entry.certId || '').toLowerCase().includes(q) ||
        entry.snapshot.name.toLowerCase().includes(q) ||
        entry.snapshot.programme.toLowerCase().includes(q) ||
        entry.action.toLowerCase().includes(q) ||
        entry.changes.some(
          (ch) =>
            ch.label.toLowerCase().includes(q) ||
            (ch.from || '').toLowerCase().includes(q) ||
            ch.to.toLowerCase().includes(q)
        )
      );
    });
  }, [historyEntries, historyActionFilter, historySearch]);

  // Unauthenticated view: ONLY render the password gate
  if (!authenticated) {
    return (
      <section className="admin-login-section">
        <div className="ui-card admin-login-card">
          <div className="card-header">
            <div className="doc-icon">
              <svg
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                <path d="M7 11V7a5 5 0 0 1 10 0v4" />
              </svg>
            </div>
            <h1>Admin Sign In</h1>
            <p>Restricted to CR&amp;PC administrators. Sessions expire every 30 minutes.</p>
          </div>

          {expiredNotice ? (
            <div className="admin-banner admin-banner-warn" role="status">
              Your 30-minute admin session has expired. Sign in again to continue.
            </div>
          ) : null}

          <form className="admin-login-form" onSubmit={handleLoginSubmit}>
            <div className="qr-gen-field">
              <label htmlFor="admin-password-input" className="qr-gen-label">
                Admin Password
              </label>
              <div className="input-group admin-password-group">
                <svg
                  className="input-icon"
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#64748b"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4" />
                </svg>
                <input
                  id="admin-password-input"
                  type={showPassword ? 'text' : 'password'}
                  placeholder="Enter admin password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => {
                    dispatchAuth({ type: 'CLEAR_LOGIN_ERROR' });
                    setPassword(e.target.value);
                  }}
                />
                <button
                  type="button"
                  className="admin-password-toggle"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
            </div>

            {loginError ? (
              <p className="qr-gen-error" role="alert">
                {loginError}
              </p>
            ) : null}

            <button type="submit" className="btn-primary" disabled={loginLoading}>
              {loginLoading ? 'Verifying...' : 'Unlock Admin Panel'}
            </button>
          </form>
        </div>
      </section>
    );
  }

  const isLowSession = remainingMs < 5 * 60 * 1000;
  const addPreviewStatus = resolveStatusValue(addForm) || 'Valid';
  const addPreviewActive = isCertificateStatusActive(addPreviewStatus);

  const renderSortIcon = (field: SortField) => {
    const active = sortField === field;
    return (
      <span className={`admin-sort-indicator ${active ? 'is-active' : ''}`} aria-hidden="true">
        {active ? (sortDirection === 'asc' ? '▲' : '▼') : '↕'}
      </span>
    );
  };

  return (
    <section className="admin-console">
      <header className="admin-topbar">
        <div className="admin-topbar-title">
          <h1>CR&amp;PC Admin Console</h1>
          <p>Certificate verification ledger, issuance, and QR credential tools.</p>
        </div>

        <div className="admin-topbar-right">
          <div className="admin-kpi-strip" aria-label="Ledger summary">
            <div className="admin-kpi-item">
              <span className="admin-kpi-value">{ledgerCounts.total}</span>
              <span className="admin-kpi-label">Total</span>
            </div>
            <div className="admin-kpi-divider" aria-hidden="true" />
            <div className="admin-kpi-item is-active">
              <span className="admin-kpi-value">{ledgerCounts.active}</span>
              <span className="admin-kpi-label">Active</span>
            </div>
            <div className="admin-kpi-divider" aria-hidden="true" />
            <div className="admin-kpi-item is-inactive">
              <span className="admin-kpi-value">{ledgerCounts.inactive}</span>
              <span className="admin-kpi-label">Inactive</span>
            </div>
          </div>

          <div className="admin-topbar-controls">
            <div
              className={`admin-session-pill ${isLowSession ? 'is-warning' : ''}`}
              title="Admin login expires automatically every 30 minutes"
            >
              <span className="admin-session-dot" aria-hidden="true" />
              <span>{formatCountdown(remainingMs)}</span>
            </div>
            <button type="button" className="action-btn admin-signout-btn" onClick={handleLogout}>
              Sign Out
            </button>
          </div>
        </div>
      </header>

      {!serviceRoleConfigured ? (
        <div className="admin-banner admin-banner-error" role="alert">
          <strong>Database Write Access Not Configured:</strong> Add{' '}
          <code>SUPABASE_SERVICE_ROLE_KEY</code> to your server environment variables (
          <code>.env.local</code> / Vercel) to list, add, and edit records. The QR Studio tab
          below works immediately.
        </div>
      ) : null}

      {schemaNeedsMigration ? (
        <div className="admin-banner admin-banner-warn" role="status">
          <strong>Schema Update Recommended:</strong> Your Supabase schema is missing newer
          columns or tables. Run the updated <code>schema.sql</code> in Supabase SQL Editor to
          persist <code>term</code>, <code>cert_id</code>, <code>notes</code>,{' '}
          <code>qr_svg</code>, and <code>certificate_history</code>.
        </div>
      ) : null}

      <div className="admin-tabs" role="tablist" aria-label="Admin sections">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'certificates'}
          className={`admin-tab-btn ${activeTab === 'certificates' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('certificates')}
        >
          <span>Certificates</span>
          <span className="admin-tab-count">{certificates.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'add'}
          className={`admin-tab-btn ${activeTab === 'add' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('add')}
        >
          <span>+ Issue Certificate</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'qr'}
          className={`admin-tab-btn ${activeTab === 'qr' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('qr')}
        >
          <span>QR Studio</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'history'}
          className={`admin-tab-btn ${activeTab === 'history' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('history')}
        >
          <span>Edit History</span>
        </button>
      </div>

      {activeTab === 'certificates' ? (
        <div className="ui-card admin-panel-card">
          <div className="admin-toolbar">
            <div className="admin-toolbar-left">
              <div className="admin-search-box">
                <svg
                  className="admin-search-icon"
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <circle cx="11" cy="11" r="8" />
                  <line x1="21" y1="21" x2="16.65" y2="16.65" />
                </svg>
                <label htmlFor="admin-search-input" className="sr-only">
                  Filter certificates
                </label>
                <input
                  id="admin-search-input"
                  type="search"
                  placeholder="Search name, ID, programme, date..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
                {searchQuery ? (
                  <button
                    type="button"
                    className="admin-search-clear"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search"
                  >
                    &times;
                  </button>
                ) : null}
              </div>

              <div className="admin-filter-pills" role="group" aria-label="Filter by status">
                <button
                  type="button"
                  className={`admin-filter-pill ${statusFilter === 'all' ? 'is-active' : ''}`}
                  onClick={() => setStatusFilter('all')}
                >
                  All
                </button>
                <button
                  type="button"
                  className={`admin-filter-pill ${statusFilter === 'active' ? 'is-active' : ''}`}
                  onClick={() => setStatusFilter('active')}
                >
                  Active
                </button>
                <button
                  type="button"
                  className={`admin-filter-pill ${statusFilter === 'inactive' ? 'is-active' : ''}`}
                  onClick={() => setStatusFilter('inactive')}
                >
                  Inactive
                </button>
              </div>
            </div>

            <form className="admin-lookup-form" onSubmit={handleLookupById}>
              <label htmlFor="admin-lookup-id" className="sr-only">
                Lookup Certificate ID
              </label>
              <input
                id="admin-lookup-id"
                type="text"
                placeholder="Lookup ID (CRC-...)"
                value={lookupIdInput}
                onChange={(e) => setLookupIdInput(formatCertificateInput(e.target.value))}
                spellCheck={false}
              />
              <button type="submit" className="action-btn" disabled={lookupLoading}>
                {lookupLoading ? 'Finding...' : 'Lookup'}
              </button>
              <button
                type="button"
                className="action-btn"
                onClick={fetchCertificates}
                disabled={loadingList}
              >
                {loadingList ? 'Refreshing...' : 'Refresh'}
              </button>
            </form>
          </div>

          {listError ? (
            <p className="qr-gen-error" role="alert">
              {listError}
            </p>
          ) : null}

          {loadingList && certificates.length === 0 ? (
            <p className="admin-empty-state">Loading certificate records...</p>
          ) : filteredCertificates.length === 0 ? (
            <div className="admin-empty-state">
              <p>
                {certificates.length === 0
                  ? 'No certificates loaded. Issue a new certificate or check your database configuration.'
                  : 'No certificates match your current search or status filter.'}
              </p>
              {(searchQuery || statusFilter !== 'all') && certificates.length > 0 ? (
                <button
                  type="button"
                  className="action-btn admin-empty-reset"
                  onClick={() => {
                    setSearchQuery('');
                    setStatusFilter('all');
                  }}
                >
                  Clear filters
                </button>
              ) : null}
            </div>
          ) : (
            <>
              <h2 id="admin-ledger-heading" className="sr-only">
                Certificate verification ledger
              </h2>
              <div
                tabIndex={0}
                role="region"
                aria-labelledby="admin-ledger-heading"
                className="admin-table-wrap"
              >
                <table className="admin-table">
                  <thead>
                    <tr>
                      {showCertIdColumn ? <th scope="col">Certificate ID</th> : null}
                      <th
                        scope="col"
                        aria-sort={
                          sortField === 'name'
                            ? sortDirection === 'asc'
                              ? 'ascending'
                              : 'descending'
                            : 'none'
                        }
                      >
                        <button
                          type="button"
                          className="admin-sort-btn"
                          onClick={() => toggleSort('name')}
                        >
                          Candidate {renderSortIcon('name')}
                        </button>
                      </th>
                      <th
                        scope="col"
                        aria-sort={
                          sortField === 'programme'
                            ? sortDirection === 'asc'
                              ? 'ascending'
                              : 'descending'
                            : 'none'
                        }
                      >
                        <button
                          type="button"
                          className="admin-sort-btn"
                          onClick={() => toggleSort('programme')}
                        >
                          Programme {renderSortIcon('programme')}
                        </button>
                      </th>
                      <th scope="col">Term</th>
                      <th
                        scope="col"
                        aria-sort={
                          sortField === 'issuedOn'
                            ? sortDirection === 'asc'
                              ? 'ascending'
                              : 'descending'
                            : 'none'
                        }
                      >
                        <button
                          type="button"
                          className="admin-sort-btn"
                          onClick={() => toggleSort('issuedOn')}
                        >
                          Issued {renderSortIcon('issuedOn')}
                        </button>
                      </th>
                      <th
                        scope="col"
                        aria-sort={
                          sortField === 'status'
                            ? sortDirection === 'asc'
                              ? 'ascending'
                              : 'descending'
                            : 'none'
                        }
                      >
                        <button
                          type="button"
                          className="admin-sort-btn"
                          onClick={() => toggleSort('status')}
                        >
                          Status {renderSortIcon('status')}
                        </button>
                      </th>
                      <th scope="col" className="admin-th-actions">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredCertificates.map((rec) => {
                      const active = isCertificateStatusActive(rec.status);
                      return (
                        <tr key={rec.id}>
                          {showCertIdColumn ? (
                            <td data-label="Certificate ID">
                              {rec.certId ? (
                                <code className="admin-id-code">{rec.certId}</code>
                              ) : (
                                <span className="admin-cell-muted">—</span>
                              )}
                            </td>
                          ) : null}
                          <th scope="row" data-label="Candidate" className="admin-cell-strong">
                            {rec.name}
                          </th>
                          <td data-label="Programme">{rec.programme}</td>
                          <td data-label="Term" className="admin-cell-muted">
                            {rec.term || '—'}
                          </td>
                          <td data-label="Issued" className="admin-cell-tabular">
                            {rec.issuedOn}
                          </td>
                          <td data-label="Status">
                            <span
                              className={`admin-status-pill ${active ? 'is-valid' : 'is-inactive'}`}
                            >
                              <span className="admin-status-dot" aria-hidden="true" />
                              {formatStatusLabel(rec.status)}
                            </span>
                          </td>
                          <td data-label="Actions">
                            <div className="admin-row-actions">
                              <button
                                type="button"
                                className="admin-mini-btn"
                                onClick={() => openEditModal(rec)}
                                aria-label={`Edit ${rec.name}`}
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                className="admin-mini-btn"
                                onClick={() => openQrForRecord(rec)}
                                aria-label={`Generate QR for ${rec.name}`}
                              >
                                QR
                              </button>
                              <button
                                type="button"
                                className="admin-mini-btn is-danger"
                                onClick={() => handleRequestDelete(rec)}
                                aria-label={`Delete ${rec.name}`}
                              >
                                Delete
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="admin-table-footer">
                <span>
                  Showing <strong>{filteredCertificates.length}</strong> of{' '}
                  <strong>{certificates.length}</strong> certificates
                </span>
                {(searchQuery || statusFilter !== 'all') ? (
                  <button
                    type="button"
                    className="admin-link-btn"
                    onClick={() => {
                      setSearchQuery('');
                      setStatusFilter('all');
                    }}
                  >
                    Reset filters
                  </button>
                ) : null}
              </div>
            </>
          )}
        </div>
      ) : null}

      {activeTab === 'add' ? (
        <div className="admin-split-layout">
          <div className="ui-card admin-panel-card admin-form-card">
            <div className="admin-section-head">
              <h2>Issue New Certificate</h2>
              <p>
                Records are PBKDF2-SHA-256 hashed before storage and require typing{' '}
                <code>confirm</code> to commit.
              </p>
            </div>

            <form className="admin-edit-form" onSubmit={handleAddSubmit}>
              <div className="admin-form-grid">
                <div className="qr-gen-field admin-span-2">
                  <label htmlFor="add-cert-id" className="qr-gen-label">
                    Certificate ID
                  </label>
                  <div className="admin-inline-field">
                    <input
                      id="add-cert-id"
                      type="text"
                      required
                      placeholder="CRC-20261208-A7K9P"
                      spellCheck={false}
                      value={addForm.certId}
                      onChange={(e) =>
                        setAddForm((prev) => ({
                          ...prev,
                          certId: formatCertificateInput(e.target.value),
                        }))
                      }
                    />
                    <button
                      type="button"
                      className="action-btn admin-helper-btn"
                      onClick={() =>
                        setAddForm((prev) => ({
                          ...prev,
                          certId: generateRandomCertificateId(),
                        }))
                      }
                    >
                      Generate ID
                    </button>
                  </div>
                </div>

                <div className="qr-gen-field">
                  <label htmlFor="add-name" className="qr-gen-label">
                    Candidate Name
                  </label>
                  <input
                    id="add-name"
                    type="text"
                    required
                    placeholder="Full name"
                    value={addForm.name}
                    onChange={(e) => setAddForm((prev) => ({ ...prev, name: e.target.value }))}
                  />
                </div>

                <div className="qr-gen-field">
                  <label htmlFor="add-programme" className="qr-gen-label">
                    Programme
                  </label>
                  <input
                    id="add-programme"
                    type="text"
                    required
                    placeholder="e.g. Career Readiness Workshop"
                    value={addForm.programme}
                    onChange={(e) => setAddForm((prev) => ({ ...prev, programme: e.target.value }))}
                  />
                </div>

                <div className="qr-gen-field">
                  <label htmlFor="add-term" className="qr-gen-label">
                    Term / Batch
                  </label>
                  <input
                    id="add-term"
                    type="text"
                    placeholder="e.g. 2026-2027 or Spring 2026"
                    value={addForm.term}
                    onChange={(e) => setAddForm((prev) => ({ ...prev, term: e.target.value }))}
                  />
                </div>

                <div className="qr-gen-field">
                  <label htmlFor="add-issued-on" className="qr-gen-label">
                    Issued Date
                  </label>
                  <input
                    id="add-issued-on"
                    type="text"
                    required
                    placeholder="e.g. December 2026"
                    value={addForm.issuedOn}
                    onChange={(e) => setAddForm((prev) => ({ ...prev, issuedOn: e.target.value }))}
                  />
                </div>

                <div className="qr-gen-field">
                  <label htmlFor="add-status" className="qr-gen-label">
                    Status
                  </label>
                  <select
                    id="add-status"
                    className="qr-gen-select"
                    value={addForm.statusPreset}
                    onChange={(e) =>
                      setAddForm((prev) => ({ ...prev, statusPreset: e.target.value }))
                    }
                  >
                    {STATUS_PRESETS.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                    <option value="__custom__">Custom status...</option>
                  </select>
                </div>

                {addForm.statusPreset === '__custom__' ? (
                  <div className="qr-gen-field">
                    <label htmlFor="add-custom-status" className="qr-gen-label">
                      Custom Status Value
                    </label>
                    <input
                      id="add-custom-status"
                      type="text"
                      required
                      placeholder="e.g. Provisional"
                      value={addForm.customStatus}
                      onChange={(e) =>
                        setAddForm((prev) => ({ ...prev, customStatus: e.target.value }))
                      }
                    />
                  </div>
                ) : null}

                <div className="qr-gen-field admin-span-2">
                  <label htmlFor="add-notes" className="qr-gen-label">
                    Notes / Remarks (optional)
                  </label>
                  <input
                    id="add-notes"
                    type="text"
                    placeholder="Internal note or extra credential info"
                    value={addForm.notes}
                    onChange={(e) => setAddForm((prev) => ({ ...prev, notes: e.target.value }))}
                  />
                </div>
              </div>

              {addFormError ? (
                <p className="qr-gen-error" role="alert">
                  {addFormError}
                </p>
              ) : null}

              <div className="admin-form-actions">
                <button type="submit" className="btn-primary">
                  Review &amp; Add Certificate
                </button>
              </div>
            </form>
          </div>

          <aside className="ui-card admin-panel-card admin-preview-card" aria-label="Live credential preview">
            <div className="admin-section-head">
              <h2>Credential Preview</h2>
              <p>How this record will appear in the verification ledger.</p>
            </div>

            <div className="admin-preview-sheet">
              <div className="admin-preview-top">
                <code className="admin-id-code">{addForm.certId || 'CRC-YYYYMMDD-XXXXX'}</code>
                <span
                  className={`admin-status-pill ${addPreviewActive ? 'is-valid' : 'is-inactive'}`}
                >
                  <span className="admin-status-dot" aria-hidden="true" />
                  {formatStatusLabel(addPreviewStatus)}
                </span>
              </div>

              <dl className="admin-preview-dl">
                <div>
                  <dt>Candidate</dt>
                  <dd className="admin-preview-name">
                    {addForm.name.trim() || 'Candidate full name'}
                  </dd>
                </div>
                <div>
                  <dt>Programme</dt>
                  <dd>{addForm.programme.trim() || 'Programme or workshop title'}</dd>
                </div>
                <div className="admin-preview-row-2">
                  <div>
                    <dt>Term / Batch</dt>
                    <dd>{addForm.term.trim() || '—'}</dd>
                  </div>
                  <div>
                    <dt>Issued Date</dt>
                    <dd>{addForm.issuedOn.trim() || '—'}</dd>
                  </div>
                </div>
                {addForm.notes.trim() ? (
                  <div>
                    <dt>Notes</dt>
                    <dd>{addForm.notes.trim()}</dd>
                  </div>
                ) : null}
              </dl>
            </div>

            <div className="admin-security-note">
              <strong>Cryptographic Ledger Integrity</strong>
              <p>
                Upon confirmation, the Certificate ID is hashed with PBKDF2-SHA-256 and a direct
                verification QR code is prepared automatically.
              </p>
            </div>
          </aside>
        </div>
      ) : null}

      {activeTab === 'qr' ? (
        <div className="ui-card admin-panel-card admin-qr-card">
          <div className="admin-section-head">
            <h2>QR Studio</h2>
            <p>
              Generate direct verification QR codes for any Certificate ID or select a record from
              the Certificates tab.
            </p>
          </div>
          <QrGeneratorClient
            embedded
            externalValue={qrTargetId}
            certificateSummary={qrTargetSummary}
            onCopySuccess={showToast}
          />
        </div>
      ) : null}

      {activeTab === 'history' ? (
        <div className="ui-card admin-panel-card">
          <div className="admin-section-head">
            <h2>Edit History</h2>
            <p>
              Audit log of every certificate creation, field edit, and deletion saved in Supabase.
            </p>
          </div>

          <div className="admin-toolbar">
            <div className="admin-toolbar-left">
              <div className="admin-search-box">
                <svg
                  className="admin-search-icon"
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <circle cx="11" cy="11" r="8" />
                  <line x1="21" y1="21" x2="16.65" y2="16.65" />
                </svg>
                <label htmlFor="admin-history-search" className="sr-only">
                  Filter edit history
                </label>
                <input
                  id="admin-history-search"
                  type="search"
                  placeholder="Search ID, candidate, field..."
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                />
                {historySearch ? (
                  <button
                    type="button"
                    className="admin-search-clear"
                    onClick={() => setHistorySearch('')}
                    aria-label="Clear history search"
                  >
                    &times;
                  </button>
                ) : null}
              </div>

              <div className="admin-filter-pills" role="group" aria-label="Filter by action">
                {(['all', 'created', 'updated', 'deleted'] as const).map((action) => (
                  <button
                    key={action}
                    type="button"
                    className={`admin-filter-pill ${
                      historyActionFilter === action ? 'is-active' : ''
                    }`}
                    onClick={() => setHistoryActionFilter(action)}
                  >
                    {action === 'all'
                      ? 'All'
                      : action.charAt(0).toUpperCase() + action.slice(1)}
                  </button>
                ))}
              </div>
            </div>

            <div className="admin-history-toolbar-right">
              {historyCertFilter ? (
                <button
                  type="button"
                  className="action-btn"
                  onClick={() => setHistoryCertFilter(null)}
                >
                  {historyCertFilter.label} &times;
                </button>
              ) : null}
              <button
                type="button"
                className="action-btn"
                onClick={() => fetchHistory(historyCertFilter?.id ?? null)}
                disabled={historyLoading}
              >
                {historyLoading ? 'Refreshing...' : 'Refresh'}
              </button>
            </div>
          </div>

          {!historyAvailable ? (
            <div className="admin-banner admin-banner-warn" role="status">
              <strong>Edit History Table Missing:</strong> Run the updated{' '}
              <code>schema.sql</code> in Supabase SQL Editor to create{' '}
              <code>public.certificate_history</code>.
            </div>
          ) : null}

          {historyError ? (
            <p className="qr-gen-error" role="alert">
              {historyError}
            </p>
          ) : null}

          {historyLoading && historyEntries.length === 0 ? (
            <p className="admin-empty-state">Loading edit history...</p>
          ) : filteredHistoryEntries.length === 0 ? (
            <div className="admin-empty-state">
              <p>
                {historyEntries.length === 0
                  ? 'No edit history recorded yet. Create, edit, or delete a certificate to log changes.'
                  : 'No history entries match your current filter.'}
              </p>
            </div>
          ) : (
            <ul className="admin-history-list">
              {filteredHistoryEntries.map((entry) => (
                <li key={entry.id} className="admin-history-item">
                  <div className="admin-history-head">
                    <div className="admin-history-meta">
                      <span className={`admin-history-badge is-${entry.action}`}>
                        {entry.action.charAt(0).toUpperCase() + entry.action.slice(1)}
                      </span>
                      <code className="admin-id-code">
                        {entry.certId || `${entry.certificateId.slice(0, 12)}…`}
                      </code>
                      {entry.snapshot.name ? (
                        <strong className="admin-history-name">{entry.snapshot.name}</strong>
                      ) : null}
                    </div>
                    <time className="admin-history-time" dateTime={entry.createdAt}>
                      {formatHistoryTimestamp(entry.createdAt)}
                    </time>
                  </div>

                  {entry.changes.length > 0 ? (
                    <ul className="admin-diff-list">
                      {entry.changes.map((item) => (
                        <li key={`${entry.id}-${item.field}`} className="admin-diff-item">
                          <span className="admin-diff-label">{item.label}</span>
                          <span className="admin-diff-val">
                            {item.from !== undefined ? (
                              <>
                                <del>{item.from}</del> &rarr; <strong>{item.to}</strong>
                              </>
                            ) : (
                              <strong>{item.to}</strong>
                            )}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}

      {/* Edit Certificate Dialog */}
      <dialog
        ref={editDialogRef}
        className="qr-modal admin-dialog"
        aria-labelledby="edit-cert-dialog-title"
        onCancel={(e) => {
          e.preventDefault();
          closeEditModal();
        }}
      >
        <div className="qr-modal-content">
          <div className="qr-modal-header">
            <div className="qr-modal-title-wrap">
              <h1 id="edit-cert-dialog-title" className="admin-dialog-title">
                Edit Certificate
              </h1>
            </div>
            <button
              type="button"
              className="qr-close-btn"
              onClick={closeEditModal}
              aria-label="Close edit dialog"
            >
              &times;
            </button>
          </div>

          <form className="admin-dialog-body" onSubmit={handleEditSubmit}>
            {editingRecord && editForm ? (
              <div className="admin-form-grid">
                <div className="qr-gen-field admin-span-2">
                  <label htmlFor="edit-cert-id" className="qr-gen-label">
                    Certificate ID {editingRecord.certId ? '(verified)' : '(optional: link plaintext ID)'}
                  </label>
                  <input
                    id="edit-cert-id"
                    type="text"
                    readOnly={Boolean(editingRecord.certId)}
                    placeholder="CRC-YYYYMMDD-XXXXX"
                    value={editForm.certId}
                    onChange={(e) =>
                      dispatchModal({
                        type: 'UPDATE_EDIT_FORM',
                        updater: (prev) => ({
                          ...prev,
                          certId: formatCertificateInput(e.target.value),
                        }),
                      })
                    }
                  />
                </div>

                <div className="qr-gen-field">
                  <label htmlFor="edit-name" className="qr-gen-label">
                    Candidate Name
                  </label>
                  <input
                    id="edit-name"
                    type="text"
                    required
                    value={editForm.name}
                    onChange={(e) =>
                      dispatchModal({
                        type: 'UPDATE_EDIT_FORM',
                        updater: (prev) => ({ ...prev, name: e.target.value }),
                      })
                    }
                  />
                </div>

                <div className="qr-gen-field">
                  <label htmlFor="edit-programme" className="qr-gen-label">
                    Programme
                  </label>
                  <input
                    id="edit-programme"
                    type="text"
                    required
                    value={editForm.programme}
                    onChange={(e) =>
                      dispatchModal({
                        type: 'UPDATE_EDIT_FORM',
                        updater: (prev) => ({ ...prev, programme: e.target.value }),
                      })
                    }
                  />
                </div>

                <div className="qr-gen-field">
                  <label htmlFor="edit-term" className="qr-gen-label">
                    Term / Batch
                  </label>
                  <input
                    id="edit-term"
                    type="text"
                    value={editForm.term}
                    onChange={(e) =>
                      dispatchModal({
                        type: 'UPDATE_EDIT_FORM',
                        updater: (prev) => ({ ...prev, term: e.target.value }),
                      })
                    }
                  />
                </div>

                <div className="qr-gen-field">
                  <label htmlFor="edit-issued-on" className="qr-gen-label">
                    Issued Date
                  </label>
                  <input
                    id="edit-issued-on"
                    type="text"
                    required
                    value={editForm.issuedOn}
                    onChange={(e) =>
                      dispatchModal({
                        type: 'UPDATE_EDIT_FORM',
                        updater: (prev) => ({ ...prev, issuedOn: e.target.value }),
                      })
                    }
                  />
                </div>

                <div className="qr-gen-field">
                  <label htmlFor="edit-status" className="qr-gen-label">
                    Status
                  </label>
                  <select
                    id="edit-status"
                    className="qr-gen-select"
                    value={editForm.statusPreset}
                    onChange={(e) =>
                      dispatchModal({
                        type: 'UPDATE_EDIT_FORM',
                        updater: (prev) => ({ ...prev, statusPreset: e.target.value }),
                      })
                    }
                  >
                    {STATUS_PRESETS.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                    <option value="__custom__">Custom status...</option>
                  </select>
                </div>

                {editForm.statusPreset === '__custom__' ? (
                  <div className="qr-gen-field">
                    <label htmlFor="edit-custom-status" className="qr-gen-label">
                      Custom Status
                    </label>
                    <input
                      id="edit-custom-status"
                      type="text"
                      required
                      value={editForm.customStatus}
                      onChange={(e) =>
                        dispatchModal({
                          type: 'UPDATE_EDIT_FORM',
                          updater: (prev) => ({ ...prev, customStatus: e.target.value }),
                        })
                      }
                    />
                  </div>
                ) : null}

                <div className="qr-gen-field admin-span-2">
                  <label htmlFor="edit-notes" className="qr-gen-label">
                    Notes / Remarks
                  </label>
                  <input
                    id="edit-notes"
                    type="text"
                    value={editForm.notes}
                    onChange={(e) =>
                      dispatchModal({
                        type: 'UPDATE_EDIT_FORM',
                        updater: (prev) => ({ ...prev, notes: e.target.value }),
                      })
                    }
                  />
                </div>
              </div>
            ) : null}

            {editFormError ? (
              <p className="qr-gen-error" role="alert">
                {editFormError}
              </p>
            ) : null}

            <div className="admin-dialog-footer admin-edit-dialog-footer">
              {editingRecord ? (
                <button
                  type="button"
                  className="action-btn admin-history-link-btn"
                  onClick={() => openHistoryForRecord(editingRecord)}
                >
                  View History
                </button>
              ) : null}
              <div className="admin-dialog-footer-actions">
                <button type="button" className="action-btn" onClick={closeEditModal}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary admin-dialog-submit">
                  Review Changes
                </button>
              </div>
            </div>
          </form>
        </div>
      </dialog>

      {/* Mandatory Type-"confirm" Dialog */}
      <dialog
        ref={confirmDialogRef}
        className="qr-modal admin-dialog"
        aria-labelledby="confirm-dialog-title"
        onCancel={(e) => {
          e.preventDefault();
          closeConfirmModal();
        }}
      >
        <div className="qr-modal-content">
          <div className="qr-modal-header">
            <div className="qr-modal-title-wrap">
              <h1 id="confirm-dialog-title" className="admin-dialog-title">
                {pendingAction?.title || 'Confirm Change'}
              </h1>
            </div>
            <button
              type="button"
              className="qr-close-btn"
              onClick={closeConfirmModal}
              aria-label="Close confirmation dialog"
            >
              &times;
            </button>
          </div>

          <form className="admin-dialog-body" onSubmit={handleConfirmExecute}>
            <p className="admin-confirm-desc">{pendingAction?.description}</p>

            {pendingAction?.changes.length ? (
              <ul className="admin-diff-list">
                {pendingAction.changes.map((item) => (
                  <li key={item.label} className="admin-diff-item">
                    <span className="admin-diff-label">{item.label}</span>
                    <span className="admin-diff-val">
                      {item.from !== undefined ? (
                        <>
                          <del>{item.from}</del> &rarr; <strong>{item.to}</strong>
                        </>
                      ) : (
                        <strong>{item.to}</strong>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}

            <div className="qr-gen-field">
              <label htmlFor="admin-confirm-input" className="qr-gen-label">
                Type <code>confirm</code> to apply this change
              </label>
              <input
                ref={confirmInputRef}
                id="admin-confirm-input"
                type="text"
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                placeholder="confirm"
                value={confirmText}
                onChange={(e) => {
                  dispatchModal({ type: 'SET_CONFIRM_TEXT', text: e.target.value });
                }}
              />
            </div>

            {confirmError ? (
              <p className="qr-gen-error" role="alert">
                {confirmError}
              </p>
            ) : null}

            <div className="admin-dialog-footer">
              <button
                type="button"
                className="action-btn"
                onClick={closeConfirmModal}
                disabled={confirmSubmitting}
              >
                Cancel
              </button>
              <button
                type="submit"
                className={`btn-primary admin-dialog-submit ${
                  pendingAction?.type === 'delete' ? 'is-danger-btn' : ''
                }`}
                disabled={
                  confirmSubmitting || confirmText.trim().toLowerCase() !== 'confirm'
                }
              >
                {confirmSubmitting ? 'Applying...' : 'Confirm & Save'}
              </button>
            </div>
          </form>
        </div>
      </dialog>

      <div
        className={toastVisible ? 'toast-notice show' : 'toast-notice'}
        role="status"
        aria-live="polite"
      >
        {toastMessage}
      </div>
    </section>
  );
}
