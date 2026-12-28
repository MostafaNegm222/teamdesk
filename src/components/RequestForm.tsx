'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { validateRequestForm, type FieldErrors, type RequestFormValues } from '../lib/validation';

const EMPTY: RequestFormValues = { type: 'VACATION', startDate: '', endDate: '', reason: '' };

export default function RequestForm({ tenantId }: { tenantId: string }) {
  const router = useRouter();
  const [values, setValues] = useState<RequestFormValues>(EMPTY);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const set = (field: keyof RequestFormValues) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setValues((current) => ({ ...current, [field]: event.target.value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
    setNotice(null);
  };

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const local = validateRequestForm(values);
    if (!local.value) {
      setErrors(local.errors);
      return;
    }

    setBusy(true);
    try {
      const response = await fetch('/api/leave-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantId, ...values }),
      });
      const body = (await response.json()) as { ok?: boolean; errors?: FieldErrors; message?: string };
      if (!response.ok || !body.ok) {
        setErrors(body.errors ?? {});
        setNotice(body.message ?? 'That request could not be saved.');
        return;
      }
      setValues(EMPTY);
      setErrors({});
      setNotice('Request sent for approval.');
      router.refresh();
    } catch {
      setNotice('The request could not be sent. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      <input type="hidden" name="tenantId" value={tenantId} />

      <label htmlFor="type">
        Type
        <select id="type" name="type" value={values.type} onChange={set('type')}>
          <option value="VACATION">Vacation</option>
          <option value="SICK">Sick leave</option>
        </select>
      </label>
      {errors.type && <p className="field-error">{errors.type}</p>}

      <div className="row">
        <div className="field">
          <label htmlFor="startDate">
            First day
            <input
              id="startDate"
              name="startDate"
              type="date"
              value={values.startDate}
              onChange={set('startDate')}
              aria-invalid={Boolean(errors.startDate)}
              aria-describedby={errors.startDate ? 'startDate-error' : undefined}
            />
          </label>
          {errors.startDate && (
            <p className="field-error" id="startDate-error">
              {errors.startDate}
            </p>
          )}
        </div>
        <div className="field">
          <label htmlFor="endDate">
            Last day
            <input
              id="endDate"
              name="endDate"
              type="date"
              value={values.endDate}
              onChange={set('endDate')}
              aria-invalid={Boolean(errors.endDate)}
              aria-describedby={errors.endDate ? 'endDate-error' : undefined}
            />
          </label>
          {errors.endDate && (
            <p className="field-error" id="endDate-error">
              {errors.endDate}
            </p>
          )}
        </div>
      </div>

      <label htmlFor="reason">
        Note (optional)
        <input
          id="reason"
          name="reason"
          type="text"
          maxLength={200}
          value={values.reason}
          onChange={set('reason')}
          placeholder="Anything the approver should know"
          aria-invalid={Boolean(errors.reason)}
        />
      </label>
      {errors.reason && <p className="field-error">{errors.reason}</p>}

      <button type="submit" disabled={busy}>
        {busy ? 'Sending…' : 'Send request'}
      </button>
      {notice && (
        <p className={errors && Object.keys(errors).length ? 'field-error' : 'hint'} role="status">
          {notice}
        </p>
      )}
    </form>
  );
}
