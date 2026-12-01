import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useNavigate } from 'react-router';
import { z } from 'zod';
import { ApiError, errorMessage, setCsrfToken } from '../api/client';
import { authApi } from '../api/endpoints';
import { queryKeys, useMe } from '../api/hooks';
import { useToast } from '../components/Toast';
import { Field, describedBy } from '../components/ui';
import { StorageSection } from './settings/StorageSection';

const MIN_PASSWORD = 8;

const schema = z
  .object({
    currentPassword: z.string().min(1, 'Introduce tu contraseña actual.'),
    newPassword: z.string().min(MIN_PASSWORD, `La nueva contraseña debe tener al menos ${MIN_PASSWORD} caracteres.`),
    confirmPassword: z.string(),
  })
  .refine((v) => v.newPassword === v.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Las contraseñas no coinciden.',
  })
  .refine((v) => v.newPassword !== v.currentPassword, {
    path: ['newPassword'],
    message: 'La nueva contraseña debe ser distinta de la actual.',
  });
type FormValues = z.infer<typeof schema>;

function PasswordForm() {
  const toast = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { currentPassword: '', newPassword: '', confirmPassword: '' },
  });

  const onSubmit = async (v: FormValues) => {
    setFormError(null);
    try {
      await authApi.changePassword(v.currentPassword, v.newPassword);
      reset();
      toast.success('Contraseña actualizada.');
    } catch (err) {
      if (err instanceof ApiError && (err.status === 400 || err.status === 401 || err.status === 403) && !err.details.length)
        setError('currentPassword', { message: err.message || 'La contraseña actual no es correcta.' });
      else if (err instanceof ApiError && err.details.length) {
        for (const d of err.details)
          if (d.field === 'currentPassword' || d.field === 'newPassword') setError(d.field, { message: d.message });
      } else setFormError(errorMessage(err));
    }
  };

  return (
    <form className="card" onSubmit={handleSubmit(onSubmit)} noValidate data-testid="password-form">
      <h2>Cambiar contraseña</h2>
      {formError && (
        <div className="alert alert-error" role="alert">
          {formError}
        </div>
      )}
      <Field label="Contraseña actual" htmlFor="pw-current" error={errors.currentPassword?.message}>
        <input
          className="input"
          type="password"
          autoComplete="current-password"
          {...describedBy('pw-current', { error: errors.currentPassword?.message })}
          {...register('currentPassword')}
          data-testid="password-current"
        />
      </Field>
      <Field
        label="Nueva contraseña"
        htmlFor="pw-new"
        help={`Al menos ${MIN_PASSWORD} caracteres.`}
        error={errors.newPassword?.message}
      >
        <input
          className="input"
          type="password"
          autoComplete="new-password"
          {...describedBy('pw-new', { help: true, error: errors.newPassword?.message })}
          {...register('newPassword')}
          data-testid="password-new"
        />
      </Field>
      <Field label="Repite la nueva contraseña" htmlFor="pw-confirm" error={errors.confirmPassword?.message}>
        <input
          className="input"
          type="password"
          autoComplete="new-password"
          {...describedBy('pw-confirm', { error: errors.confirmPassword?.message })}
          {...register('confirmPassword')}
          data-testid="password-confirm"
        />
      </Field>
      <button type="submit" className="btn btn-primary" disabled={isSubmitting} data-testid="password-submit">
        {isSubmitting ? 'Guardando…' : 'Cambiar contraseña'}
      </button>
    </form>
  );
}

export function SettingsPage() {
  const me = useMe();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const [loggingOut, setLoggingOut] = useState(false);

  const logout = async () => {
    setLoggingOut(true);
    try {
      await authApi.logout();
    } catch (err) {
      // Aunque falle, se descarta la sesión local.
      if (!(err instanceof ApiError && err.status === 401)) toast.error(errorMessage(err));
    }
    setCsrfToken(null);
    qc.clear();
    qc.setQueryData(queryKeys.me, null);
    navigate('/login', { replace: true });
  };

  return (
    <>
      <div className="page-header">
        <h1>Ajustes</h1>
      </div>
      <div style={{ maxWidth: 640 }}>
        <StorageSection />
        <PasswordForm />
        <section className="card" aria-labelledby="session-title">
          <h2 id="session-title">Sesión</h2>
          <p className="muted">
            Has iniciado sesión como <strong>{me.data?.user.username}</strong>.
          </p>
          <button
            type="button"
            className="btn btn-danger"
            onClick={logout}
            disabled={loggingOut}
            data-testid="logout-button"
          >
            {loggingOut ? 'Cerrando sesión…' : 'Cerrar sesión'}
          </button>
        </section>
      </div>
    </>
  );
}
