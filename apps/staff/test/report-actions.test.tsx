import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { NextIntlClientProvider } from 'next-intl';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/ro.json';
import { ReportActions } from '../src/app/(panou)/ReportActions';

const router = { refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const DEP_ROADS = '00000000-0000-4000-8000-00000000a101';
const DEP_LIGHT = '00000000-0000-4000-8000-00000000a102';

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  router.refresh.mockReset();
  fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderActions(overrides: Partial<ComponentProps<typeof ReportActions>> = {}) {
  const props: ComponentProps<typeof ReportActions> = {
    reportId: 'r1',
    status: 'new',
    title: null,
    suggestedDepartmentId: DEP_ROADS,
    currentDepartmentId: null,
    currentAssigneeId: null,
    departments: [
      { id: DEP_ROADS, name: 'Drumuri și trotuare' },
      { id: DEP_LIGHT, name: 'Iluminat public' },
    ],
    staff: [{ id: 'u1', name: 'Ana Operator' }],
    templates: [
      { id: 't1', title: 'Informații insuficiente', body: 'Nu am putut identifica problema.' },
    ],
    canRedirect: true,
    ...overrides,
  };
  const result = render(
    <NextIntlClientProvider locale="ro" messages={messages}>
      <ReportActions {...props} />
    </NextIntlClientProvider>,
  );
  return { ...result, user: userEvent.setup() };
}

function sentBody() {
  return JSON.parse(String(fetchMock.mock.calls.at(-1)![1].body));
}

describe('acțiunile operatorului (ecran)', () => {
  it('sesizare nouă: departamentul sugerat e preselectat; „Validează și alocă” trimite alocarea', async () => {
    const { user } = renderActions();
    const dep = screen.getByLabelText('Departament') as HTMLSelectElement;
    expect(dep.value).toBe(DEP_ROADS);
    expect(screen.getByRole('option', { name: 'Drumuri și trotuare (sugerat)' })).toBeTruthy();

    await user.selectOptions(screen.getByLabelText('Responsabil (opțional)'), 'u1');
    await user.type(screen.getByLabelText('Titlu scurt (opțional)'), 'Groapă în carosabil');
    await user.click(screen.getByRole('button', { name: 'Validează și alocă' }));

    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/reports/r1/actions');
    expect(sentBody()).toMatchObject({
      type: 'assign',
      expectedStatus: 'new',
      departmentId: DEP_ROADS,
      assigneeId: 'u1',
      title: 'Groapă în carosabil',
    });
  });

  it('respingerea cere motiv; șablonul completează textul', async () => {
    const { user } = renderActions();
    await user.click(screen.getByRole('button', { name: 'Respinge cu motiv' }));
    await user.click(screen.getByRole('button', { name: 'Respinge sesizarea' }));
    expect(screen.getByRole('alert').textContent).toBe(messages.actions.errors.reasonRequired);
    expect(fetchMock).not.toHaveBeenCalled();

    await user.selectOptions(screen.getByLabelText('Răspuns-șablon'), 't1');
    expect(
      (screen.getByLabelText('Motivul (îl văd cetățeanul și susținătorii)') as HTMLTextAreaElement)
        .value,
    ).toBe('Nu am putut identifica problema.');
    await user.click(screen.getByRole('button', { name: 'Respinge sesizarea' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(sentBody()).toMatchObject({
      type: 'reject',
      expectedStatus: 'new',
      publicNote: 'Nu am putut identifica problema.',
    });
  });

  it('redirecționarea oprită de platformă: butonul nu apare', () => {
    renderActions({ canRedirect: false });
    expect(screen.queryByRole('button', { name: 'Redirecționează' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Respinge cu motiv' })).toBeTruthy();
  });

  it('redirecționarea cere instituția', async () => {
    const { user } = renderActions();
    await user.click(screen.getByRole('button', { name: 'Redirecționează' }));
    await user.type(
      screen.getByLabelText('Motivul (îl văd cetățeanul și susținătorii)'),
      'Ține de rețeaua de apă.',
    );
    await user.click(screen.getByRole('button', { name: 'Redirecționează sesizarea' }));
    expect(screen.getByRole('alert').textContent).toBe(messages.actions.errors.redirectToRequired);
    await user.type(screen.getByLabelText('Instituția către care trimiți'), 'Compania de Apă');
    await user.click(screen.getByRole('button', { name: 'Redirecționează sesizarea' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(sentBody()).toMatchObject({ type: 'redirect', redirectTo: 'Compania de Apă' });
  });

  it('alocată: „Începe lucrul” și „Marchează rezolvată”; fără respingere', async () => {
    const { user } = renderActions({ status: 'assigned', currentDepartmentId: DEP_LIGHT });
    expect(screen.queryByRole('button', { name: 'Respinge cu motiv' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Începe lucrul' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(sentBody()).toEqual({ type: 'start', expectedStatus: 'assigned' });
  });

  it('modificată între timp de un coleg (409): mesaj clar și datele se reîncarcă', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ code: 'stale' }), { status: 409 }),
    );
    const { user } = renderActions({ status: 'assigned' });
    await user.click(screen.getByRole('button', { name: 'Începe lucrul' }));
    expect(await screen.findByText(messages.actions.errors.stale)).toBeTruthy();
    expect(router.refresh).toHaveBeenCalled();
  });

  it('închisă: niciun buton', () => {
    renderActions({ status: 'closed' });
    expect(screen.getByText('Sesizarea este închisă.')).toBeTruthy();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('fără probleme de accesibilitate (axe)', async () => {
    const { container } = renderActions();
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});
