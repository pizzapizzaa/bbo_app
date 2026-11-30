import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { makeBuilder } from './_utils';

const mockFrom = vi.hoisted(() => vi.fn());
vi.mock('../lib/db', () => ({ db: { from: mockFrom } }));
vi.mock('../lib/auth', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/auth')>(),
  adminOnly: vi.fn(async () => null),
}));

import { PATCH } from '../pages/api/customers/[id]';

const customerId = '123e4567-e89b-12d3-a456-426614174000';

beforeEach(() => mockFrom.mockReset());

describe('PATCH /api/customers/:id', () => {
  it('updates all editable profile fields for an admin', async () => {
    const updates = {
      full_name: 'Updated Name',
      dob: '01/02/1990',
      email: 'updated@example.com',
      telephone: '0123456789',
      emergency_contact: 'Emergency Person',
      note: 'Updated note',
      waiver_form: 'Signed',
    };
    const builder = makeBuilder({ data: { id: customerId, ...updates }, error: null });
    mockFrom.mockReturnValue(builder);

    const response = await PATCH({
      params: { id: customerId },
      request: new Request(`http://localhost/api/customers/${customerId}`, {
        method: 'PATCH',
        body: JSON.stringify(updates),
      }),
    } as any);

    expect(response.status).toBe(200);
    expect(builder.update).toHaveBeenCalledWith(updates);
    expect((await response.json()).row).toMatchObject(updates);
  });

  describe('customer details modal', () => {
    it.each(['Signed', ''])('opens and populates the profile with waiver %j', (waiver) => {
      const source = readFileSync(new URL('../pages/pos/customers.astro', import.meta.url), 'utf8');
      const elements = new Map(Array.from(source.matchAll(/\bid="(edit-customer-[^"]+)"/g), ([, id]) => [
        id,
        {
          value: '',
          textContent: '',
          reset: vi.fn(),
          focus: vi.fn(),
          classList: { add: vi.fn(), remove: vi.fn() },
        },
      ]));
      const profile = {
        'Full Name': 'Test Customer',
        'DOB': '01/02/1990',
        'Email': 'customer@example.com',
        'Telephone no': '0123456789',
        'Emergency contact': 'Emergency Person',
        'Note': 'Test note',
        'Waiver form (old)': waiver,
      };
      const script = source.slice(
        source.indexOf('var editCustomerId = null;'),
        source.indexOf('// ── Edit Membership Modal'),
      );

      runInNewContext(script + '\nopenEditCustomer("customer-id");', {
        customerRows: [{ _id: 'customer-id', ...profile }],
        document: { getElementById: (id: string) => elements.get(id) ?? null },
        setTimeout: (callback: () => void) => callback(),
      });

      for (const [id, value] of [
        ['full-name', profile['Full Name']],
        ['dob', profile.DOB],
        ['email', profile.Email],
        ['telephone', profile['Telephone no']],
        ['emergency-contact', profile['Emergency contact']],
        ['note', profile.Note],
        ['waiver-form', waiver],
      ]) {
        expect(elements.get('edit-customer-' + id)?.value).toBe(value);
      }
      expect(elements.get('edit-customer-modal')?.classList.remove).toHaveBeenCalledWith('hidden');
      expect(elements.get('edit-customer-full-name')?.focus).toHaveBeenCalled();
    });
  });

  it('rejects a blank customer name without writing to the database', async () => {
    const response = await PATCH({
      params: { id: customerId },
      request: new Request(`http://localhost/api/customers/${customerId}`, {
        method: 'PATCH',
        body: JSON.stringify({ full_name: '  ' }),
      }),
    } as any);

    expect(response.status).toBe(400);
    expect(mockFrom).not.toHaveBeenCalled();
  });
});
