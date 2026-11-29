import { expect, test } from '@playwright/test';
import {
  apiSend,
  attach,
  createAccount,
  files,
  fillSchedule,
  getPost,
  inMinutes,
  lastPostId,
  madridParts,
  sim,
  TZ,
  uploadMediaApi,
  useAccount,
  waitForStatus,
  type TestAccount,
} from './helpers';

let account: TestAccount;

test.beforeEach(async ({ page }) => {
  await sim.reset(); // también restablece el reloj del servidor
  account = await createAccount(page.request);
  await useAccount(page, account.id);
});

test.afterEach(async () => {
  await sim.clock(0);
});

/** Instante UTC que corresponde a una fecha y hora "de pared" en Madrid. */
function madridToDate(date: string, time: string): Date {
  for (const offsetHours of [1, 2]) {
    const d = new Date(Date.parse(`${date}T${time}:00Z`) - offsetHours * 3600_000);
    const p = madridParts(d);
    if (p.date === date && p.time === time) return d;
  }
  throw new Error(`Fecha no válida en ${TZ}: ${date} ${time}`);
}

async function scheduledViaApi(request: import('@playwright/test').APIRequestContext, scheduledAt: Date, caption: string) {
  const up = await uploadMediaApi(request, files.image, account.id);
  const res = await apiSend<{ post: { id: string } }>(request, 'POST', '/api/posts', {
    accountId: account.id,
    type: 'image',
    caption,
    mediaIds: [up.body.media.id],
    scheduledAt: scheduledAt.toISOString(),
    action: 'schedule',
  });
  expect(res.status).toBe(201);
  return res.body.post.id;
}

test.describe('Programación', () => {
  test('QA-030 programar para dentro de unos minutos: aparece en el calendario y se publica sola', async ({ page, request }) => {
    const when = inMinutes(5);
    await page.goto('/publicaciones/nueva');
    await attach(page, files.image);
    await page.getByTestId('editor-caption').fill('Programada desde la interfaz');
    await fillSchedule(page, when);
    await expect(page.getByTestId('editor-schedule-summary')).toContainText('Se publicará el');
    await page.getByTestId('editor-schedule').click();

    // Tras programar se va al calendario, donde aparece como «programada».
    await expect(page).toHaveURL(/\/calendario$/);
    const id = await lastPostId(request, account.id);
    const chip = page.getByTestId(`calendar-post-${id}`);
    await expect(chip).toHaveAttribute('data-status', 'scheduled');
    await expect(chip).toHaveAttribute('draggable', 'true');
    const post = await getPost(request, id);
    // La hora se guarda en UTC y es la elegida (a nivel de minuto).
    expect(Math.abs(Date.parse(post.scheduledAt!) - when.getTime())).toBeLessThan(60_000);

    // Aún no es la hora: el programador no la toca.
    await new Promise((r) => setTimeout(r, 2500));
    expect((await getPost(request, id)).status).toBe('scheduled');
    expect((await sim.state()).published).toHaveLength(0);

    // Se adelanta el reloj del servidor 6 minutos: el programador (cada 1 s) la publica.
    await sim.clock(6 * 60_000);
    const done = await waitForStatus(request, id, 'published', 20_000);
    expect(done.permalink).toMatch(/instagram\.com\/p\/SIM/);
    expect((await sim.state()).published).toHaveLength(1);

    await page.reload();
    await expect(page.getByTestId(`calendar-post-${id}`)).toHaveAttribute('data-status', 'published');
  });

  test('QA-031 reprogramar arrastrando en el calendario (mantiene la hora)', async ({ page, request }) => {
    // Lunes de la semana que viene, 10:00 en Madrid.
    const today = madridParts(new Date()).date;
    const dow = new Date(`${today}T12:00:00Z`).getUTCDay(); // 0 = domingo
    const daysToMonday = dow === 0 ? 1 : 8 - dow;
    const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
    const monday = addDays(today, daysToMonday);
    const tuesday = addDays(monday, 1);
    const id = await scheduledViaApi(request, madridToDate(monday, '10:00'), 'Para reprogramar');

    await page.goto('/calendario');
    await page.getByTestId('calendar-view-week').click();
    await page.getByTestId('calendar-next').click();
    const chip = page.getByTestId(`calendar-post-${id}`);
    await expect(page.getByTestId(`calendar-cell-${monday}`).getByTestId(`calendar-post-${id}`)).toBeVisible();
    await chip.dragTo(page.getByTestId(`calendar-cell-${tuesday}`));
    await expect(page.getByTestId('toast-success').filter({ hasText: 'Reprogramada' })).toBeVisible();
    await expect(page.getByTestId(`calendar-cell-${tuesday}`).getByTestId(`calendar-post-${id}`)).toBeVisible();

    const post = await getPost(request, id);
    expect(post.status).toBe('scheduled');
    expect(madridParts(new Date(post.scheduledAt!))).toEqual({ date: tuesday, time: '10:00' });
  });

  test('QA-032 cancelar una programada: no se publica', async ({ page, request }) => {
    const id = await scheduledViaApi(request, inMinutes(5), 'Se cancelará');
    await page.goto('/publicaciones');
    await expect(page.getByTestId(`post-row-${id}`)).toHaveAttribute('data-status', 'scheduled');
    await page.getByTestId(`post-cancel-${id}`).click();
    await expect(page.getByTestId(`post-row-${id}`)).toHaveAttribute('data-status', 'cancelled');

    await sim.clock(10 * 60_000);
    await new Promise((r) => setTimeout(r, 3000));
    expect((await getPost(request, id)).status).toBe('cancelled');
    expect((await sim.state()).published).toHaveLength(0);
    // Una cancelada no se puede reprogramar ni editar.
    const patch = await apiSend<{ error: { code: string } }>(request, 'PATCH', `/api/posts/${id}`, { caption: 'x' });
    expect(patch.status).toBe(409);
    expect(patch.body.error.code).toBe('POST_NOT_EDITABLE');
  });

  test('QA-033 cancelar un borrador es posible; cancelar dos veces devuelve 409', async ({ request }) => {
    const draft = await apiSend<{ post: { id: string } }>(request, 'POST', '/api/posts', {
      accountId: account.id,
      type: 'image',
      caption: 'borrador',
      action: 'draft',
    });
    expect(draft.status).toBe(201);
    const c1 = await apiSend<{ post: { status: string } }>(request, 'POST', `/api/posts/${draft.body.post.id}/cancel`);
    expect(c1.status).toBe(200);
    expect(c1.body.post.status).toBe('cancelled');
    const again = await apiSend<{ error: { code: string } }>(request, 'POST', `/api/posts/${draft.body.post.id}/cancel`);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('INVALID_STATUS');
  });

  test('QA-034 editar una programada desde el editor cambia la fecha', async ({ page, request }) => {
    const id = await scheduledViaApi(request, inMinutes(30), 'Editar fecha');
    await page.goto(`/publicaciones/${id}`);
    const later = inMinutes(180);
    await fillSchedule(page, later);
    await page.getByTestId('editor-caption').fill('Editar fecha (editada)');
    await page.getByTestId('editor-schedule').click();
    await expect(page).toHaveURL(/\/calendario$/);
    const post = await getPost(request, id);
    expect(post.caption).toBe('Editar fecha (editada)');
    expect(Math.abs(Date.parse(post.scheduledAt!) - later.getTime())).toBeLessThan(60_000);
    expect(post.status).toBe('scheduled');
  });

  test('QA-035 el servidor rechaza una fecha que el navegador aún considera válida (reloj del servidor adelantado)', async ({ page }) => {
    await sim.clock(60 * 60_000); // el servidor "va" una hora por delante
    await page.goto('/publicaciones/nueva');
    await attach(page, files.image);
    await fillSchedule(page, inMinutes(30));
    await page.getByTestId('editor-schedule').click();
    await expect(page.getByTestId('error-scheduledAt')).toContainText('2 minutos');
    await expect(page).toHaveURL(/\/publicaciones\/nueva$/);
  });

  test('QA-036 la hora del editor se interpreta en la zona horaria de la cuenta, no en la del navegador', async ({ page, request }) => {
    const canarias = await createAccount(request, { timezone: 'Atlantic/Canary' });
    await useAccount(page, canarias.id);
    const when = inMinutes(90);
    await page.goto('/publicaciones/nueva');
    await attach(page, files.image);
    // El navegador está en Europe/Madrid (1 h más que Canarias): se escribe la hora de Canarias.
    await fillSchedule(page, when, 'Atlantic/Canary');
    await expect(page.getByTestId('editor-schedule-summary')).toContainText('Atlantic/Canary');
    await expect(page.getByTestId('editor-local-time')).toBeVisible();
    await page.getByTestId('editor-schedule').click();
    await expect(page).toHaveURL(/\/calendario$/);
    const id = await lastPostId(request, canarias.id);
    const post = await getPost(request, id);
    expect(Math.abs(Date.parse(post.scheduledAt!) - when.getTime())).toBeLessThan(60_000);
  });
});
