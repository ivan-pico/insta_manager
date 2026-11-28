import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { z } from 'zod';
import { ApiError, fetchMe } from '../api/client';
import { authApi } from '../api/endpoints';
import { queryKeys, useMe } from '../api/hooks';
import { Field, LoadingState, describedBy } from '../components/ui';
import styles from './LoginPage.module.css';

const schema = z.object({
  username: z.string().trim().min(1, 'Introduce tu usuario.'),
  password: z.string().min(1, 'Introduce tu contraseña.'),
});
type FormValues = z.infer<typeof schema>;

export function LoginPage() {
  const me = useMe();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '/';
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: { username: '', password: '' } });

  if (me.isPending) return <LoadingState label="Comprobando sesión…" />;
  if (me.data) return <Navigate to={from} replace />;

  const onSubmit = async (values: FormValues) => {
    setServerError(null);
    try {
      await authApi.login(values.username, values.password);
      const session = await fetchMe();
      qc.setQueryData(queryKeys.me, session);
      navigate(from, { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'INVALID_CREDENTIALS')
        setServerError('Usuario o contraseña incorrectos.');
      else if (err instanceof ApiError && err.status === 429)
        setServerError('Demasiados intentos. Espera unos minutos antes de volver a probar.');
      else setServerError(err instanceof Error ? err.message : 'No se ha podido iniciar sesión.');
    }
  };

  return (
    <div className={styles.wrap}>
      <main className={`card ${styles.card}`}>
        <h1>Insta Manager</h1>
        <p className="muted">Inicia sesión para gestionar tus cuentas de Instagram.</p>
        {serverError && (
          <div className="alert alert-error" role="alert" data-testid="login-error">
            {serverError}
          </div>
        )}
        <form onSubmit={handleSubmit(onSubmit)} noValidate data-testid="login-form">
          <Field label="Usuario" htmlFor="username" error={errors.username?.message}>
            <input
              className="input"
              autoComplete="username"
              autoFocus
              {...describedBy('username', { error: errors.username?.message })}
              {...register('username')}
              data-testid="login-username"
            />
          </Field>
          <Field label="Contraseña" htmlFor="password" error={errors.password?.message}>
            <input
              className="input"
              type="password"
              autoComplete="current-password"
              {...describedBy('password', { error: errors.password?.message })}
              {...register('password')}
              data-testid="login-password"
            />
          </Field>
          <button
            type="submit"
            className="btn btn-primary"
            style={{ width: '100%' }}
            disabled={isSubmitting}
            data-testid="login-submit"
          >
            {isSubmitting ? 'Entrando…' : 'Entrar'}
          </button>
        </form>
      </main>
    </div>
  );
}
