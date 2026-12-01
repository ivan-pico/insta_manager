import { zodResolver } from '@hookform/resolvers/zod';
import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { ApiError, errorMessage } from '../../api/client';
import { useSaveAccount } from '../../api/hooks';
import type { Account, AccountInput, ApiMode } from '../../api/types';
import { Field, describedBy } from '../../components/ui';
import { useToast } from '../../components/Toast';
import { DEFAULT_TIMEZONE, timezoneOptions } from '../../lib/dates';
import { configDocLink, CONFIG_DOC_ANCHORS } from '../../lib/docs';

const API_MODES: { value: ApiMode; label: string }[] = [
  { value: 'facebook_login', label: 'Facebook / Unified Login (graph.facebook.com)' },
  { value: 'instagram_login', label: 'Instagram Login (graph.instagram.com)' },
];

const FIELDS = ['label', 'apiMode', 'igUserId', 'appId', 'appSecret', 'accessToken', 'timezone'] as const;
type FieldName = (typeof FIELDS)[number];

function makeSchema(account: Account | null) {
  const needSecret = !account?.hasAppSecret;
  const needToken = !account?.hasAccessToken;
  return z
    .object({
      label: z.string().trim().min(1, 'Pon un nombre para reconocer la cuenta.').max(80, 'Máximo 80 caracteres.'),
      apiMode: z.enum(['instagram_login', 'facebook_login']),
      igUserId: z
        .string()
        .trim()
        .min(1, 'Introduce el ID de usuario de Instagram.')
        .regex(/^\d+$/, 'El ID solo contiene números.'),
      appId: z.string().trim().min(1, 'Introduce el App ID.').regex(/^\d+$/, 'El App ID solo contiene números.'),
      appSecret: z.string().trim(),
      accessToken: z.string().trim(),
      timezone: z.string().min(1, 'Elige una zona horaria.'),
    })
    .superRefine((v, ctx) => {
      if (needSecret && !v.appSecret)
        ctx.addIssue({ code: 'custom', path: ['appSecret'], message: 'Introduce el App Secret.' });
      if (needToken && !v.accessToken)
        ctx.addIssue({ code: 'custom', path: ['accessToken'], message: 'Introduce el token de acceso.' });
    });
}
type FormValues = z.infer<ReturnType<typeof makeSchema>>;

function HelpLink({ section }: { section: keyof typeof CONFIG_DOC_ANCHORS }) {
  return (
    <>
      {' '}
      <a href={configDocLink(section)} target="_blank" rel="noreferrer" data-testid={`help-link-${section}`}>
        ¿Dónde encuentro esto?
      </a>
    </>
  );
}

type Props = { account: Account | null; onDone: (account: Account) => void; onCancel: () => void };

export function AccountForm({ account, onDone, onCancel }: Props) {
  const isNew = !account;
  const save = useSaveAccount();
  const toast = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const schema = useMemo(() => makeSchema(account), [account]);
  const timezones = useMemo(() => timezoneOptions(), []);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    mode: 'onTouched',
    defaultValues: {
      label: account?.label ?? '',
      apiMode: account?.apiMode ?? 'facebook_login',
      igUserId: account?.igUserId ?? '',
      appId: account?.appId ?? '',
      appSecret: '',
      accessToken: '',
      timezone: account?.timezone ?? DEFAULT_TIMEZONE,
    },
  });

  const onSubmit = async (values: FormValues) => {
    setFormError(null);
    const input: Partial<AccountInput> = {
      label: values.label.trim(),
      apiMode: values.apiMode,
      igUserId: values.igUserId.trim(),
      appId: values.appId.trim(),
      timezone: values.timezone,
    };
    // Los secretos solo se envían si se han escrito (vacío = no cambiar).
    if (values.appSecret) input.appSecret = values.appSecret;
    if (values.accessToken) input.accessToken = values.accessToken;
    try {
      const saved = await save.mutateAsync({ id: account?.id, input });
      toast.success(isNew ? 'Cuenta añadida. Prueba la conexión para verificarla.' : 'Cambios guardados.');
      onDone(saved);
    } catch (err) {
      if (err instanceof ApiError && err.details.length) {
        for (const d of err.details) {
          if ((FIELDS as readonly string[]).includes(d.field)) setError(d.field as FieldName, { message: d.message });
        }
      }
      setFormError(errorMessage(err));
    }
  };

  const secretHelp = (has: boolean | undefined, text: string) =>
    has ? `Guardado ••••. Déjalo vacío para mantenerlo; escribe uno nuevo para sustituirlo. ${text}` : text;

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="card" data-testid="account-form">
      <h2>{isNew ? 'Añadir cuenta de Instagram' : `Editar «${account.label}»`}</h2>
      {formError && (
        <div className="alert alert-error" role="alert" data-testid="account-form-error">
          {formError}
        </div>
      )}
      <div className="form-grid">
        <Field
          label="Nombre interno"
          htmlFor="acc-label"
          error={errors.label?.message}
          help={
            <>
              Solo lo ves tú, p. ej. «Cuenta principal».
              <HelpLink section="label" />
            </>
          }
        >
          <input
            className="input"
            {...describedBy('acc-label', { help: true, error: errors.label?.message })}
            {...register('label')}
            data-testid="account-label"
          />
        </Field>
        <Field
          label="Tipo de conexión"
          htmlFor="acc-apiMode"
          error={errors.apiMode?.message}
          help={
            <>
              Lo normal es Facebook / Unified Login, que es el que Meta ofrece en las apps nuevas. Elige Instagram Login
              solo si tu app es antigua y ya lo tenía configurado.
              <HelpLink section="apiMode" />
            </>
          }
        >
          <select
            className="select"
            {...describedBy('acc-apiMode', { help: true, error: errors.apiMode?.message })}
            {...register('apiMode')}
            data-testid="account-apiMode"
          >
            {API_MODES.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </Field>
        <Field
          label="ID de usuario de Instagram"
          htmlFor="acc-igUserId"
          error={errors.igUserId?.message}
          help={
            <>
              Número largo de la cuenta profesional (p. ej. 17841400000000000). En Unified Login sale de me/assigned_instagram_accounts en graph.facebook.com.
              <HelpLink section="igUserId" />
            </>
          }
        >
          <input
            className="input"
            inputMode="numeric"
            autoComplete="off"
            {...describedBy('acc-igUserId', { help: true, error: errors.igUserId?.message })}
            {...register('igUserId')}
            data-testid="account-igUserId"
          />
        </Field>
        <Field
          label="App ID"
          htmlFor="acc-appId"
          error={errors.appId?.message}
          help={
            <>
              Identificador de tu app de Meta (Configuración de la app → Básica).
              <HelpLink section="appId" />
            </>
          }
        >
          <input
            className="input"
            inputMode="numeric"
            autoComplete="off"
            {...describedBy('acc-appId', { help: true, error: errors.appId?.message })}
            {...register('appId')}
            data-testid="account-appId"
          />
        </Field>
        <Field
          label="App Secret"
          htmlFor="acc-appSecret"
          error={errors.appSecret?.message}
          help={
            <>
              {secretHelp(account?.hasAppSecret, 'Clave secreta de tu app de Meta (Configuración de la app → Básica); nunca se muestra de nuevo.')}
              <HelpLink section="appSecret" />
            </>
          }
        >
          <input
            className="input"
            type="password"
            autoComplete="new-password"
            placeholder={account?.hasAppSecret ? 'guardado ••••' : ''}
            {...describedBy('acc-appSecret', { help: true, error: errors.appSecret?.message })}
            {...register('appSecret')}
            data-testid="account-appSecret"
          />
        </Field>
        <Field
          label="Token de acceso"
          htmlFor="acc-accessToken"
          error={errors.accessToken?.message}
          help={
            <>
              {secretHelp(account?.hasAccessToken, 'Token de acceso de usuario del sistema con permisos de publicación; normalmente no caduca. (En Instagram Login es un token de larga duración que hay que renovar.)')}
              <HelpLink section="accessToken" />
            </>
          }
        >
          <input
            className="input"
            type="password"
            autoComplete="new-password"
            placeholder={account?.hasAccessToken ? 'guardado ••••' : ''}
            {...describedBy('acc-accessToken', { help: true, error: errors.accessToken?.message })}
            {...register('accessToken')}
            data-testid="account-accessToken"
          />
        </Field>
        <Field
          label="Zona horaria"
          htmlFor="acc-timezone"
          error={errors.timezone?.message}
          help={
            <>
              Las fechas de programación se interpretan en esta zona.
              <HelpLink section="timezone" />
            </>
          }
        >
          <select
            className="select"
            {...describedBy('acc-timezone', { help: true, error: errors.timezone?.message })}
            {...register('timezone')}
            data-testid="account-timezone"
          >
            {timezones.map((tz) => (
              <option key={tz} value={tz}>
                {tz}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="btn-row">
        <button type="submit" className="btn btn-primary" disabled={isSubmitting} data-testid="account-save">
          {isSubmitting ? 'Guardando…' : isNew ? 'Añadir cuenta' : 'Guardar cambios'}
        </button>
        <button type="button" className="btn" onClick={onCancel} data-testid="account-cancel">
          Cancelar
        </button>
      </div>
    </form>
  );
}
