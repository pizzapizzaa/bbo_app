export const prerender = false;

import type { APIRoute } from 'astro';
import { db } from '../../../lib/db';
import { adminOnly, authFromRequest, ok, serverError } from '../../../lib/auth';
import { fetchAllPages } from '../../../lib/paginate';
import { withRentalPctFallback } from '../../../lib/referral';
import { gymToday } from '../../../lib/validate';

// Column map: CSV header → DB column name
const COL_MAP: Record<string, string> = {
  'Full Name':         'full_name',
  'DOB':               'dob',
  'Email':             'email',
  'Telephone no':      'telephone',
  'Emergency contact': 'emergency_contact',
  'Note':              'note',
  'Waiver form (old)': 'waiver_form',
};

// DB column → display header (inverse map)
const DISPLAY_HEADERS = ['Full Name', 'DOB', 'Email', 'Telephone no', 'Emergency contact', 'Note', 'Waiver form (old)', 'Punches', 'PT Punches', 'Membership', 'Member Until', 'Referral Codes'];

/** GET /api/customers — admins receive full records unless requesting view=checkin. */
export const GET: APIRoute = async ({ request }) => {
  try {
  const auth = await authFromRequest(request);
  if (!auth) return new Response(JSON.stringify({ error: 'Unauthorized' }), {
    status: 401,
    headers: { 'Content-Type': 'application/json' },
  });
  const includeAdminFields = auth.role === 'admin' && new URL(request.url).searchParams.get('view') !== 'checkin';

  const { data, error } = await fetchAllPages((from, to) =>
    db.from('customers')
      .select(includeAdminFields
        ? 'id, full_name, dob, email, telephone, emergency_contact, note, waiver_form, is_punch_card_holder, punches_remaining, pt_punches_remaining, membership_type, membership_start_date, membership_end_date, created_at, registration_source'
        : 'id, full_name, is_punch_card_holder, punches_remaining, pt_punches_remaining, membership_type, membership_end_date, created_at, registration_source')
      .order('full_name')
      .range(from, to)
  );

  if (error) return serverError(error.message);

  const total = data.length;
  const today = gymToday();
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
  });
  const registrations = data.flatMap((r: { id: string; created_at?: string | null; registration_source?: string | null }) => {
    const created = Date.parse(r.created_at ?? '');
    return r.registration_source === 'self' && Number.isFinite(created) && formatter.format(new Date(created)) === today
      ? [{ id: r.id, created }]
      : [];
  });
  registrations.sort((a, b) => b.created - a.created || a.id.localeCompare(b.id));
  const registrationOrder = new Map(registrations.map((r, index) => [r.id, index]));

  // Referral codes live in their own table — a customer may hold several.
  // A missing table (migration not run yet) degrades to "no codes" rather
  // than breaking the whole customer list.
  const codesByOwner = new Map<string, any[]>();
  if (includeAdminFields) {
    const codesResult = await withRentalPctFallback((columns) =>
      fetchAllPages((from, to) =>
        db.from('referral_codes')
          .select(columns)
          .not('owner_id', 'is', null)
          .order('created_at', { ascending: true })
          .range(from, to) as PromiseLike<{ data: any[] | null; error: any }>
      ), 'created_at');
    if (!codesResult.error) {
      codesResult.data.forEach((c: any) => {
        const list = codesByOwner.get(c.owner_id) ?? [];
        list.push({
          id:                  c.id,
          code:                c.code ?? '',
          discount_pct:        c.discount_pct ?? 0,
          rental_discount_pct: c.rental_discount_pct ?? 0,
          label:               c.label ?? '',
          is_active:           c.is_active !== false,
        });
        codesByOwner.set(c.owner_id, list);
      });
    }
  }

  const rows = data.map((r: any) => {
    const checkinRow = {
      _id:                  r.id,
      _new_registration_order: registrationOrder.get(r.id) ?? null,
      'Full Name':          r.full_name,
      'Punch Card':         r.is_punch_card_holder ? 'Yes' : 'No',
      'Punches':            r.punches_remaining ?? 0,
      'PT Punches':         r.pt_punches_remaining ?? 0,
      _is_punch_card_holder: r.is_punch_card_holder ?? false,
      _punches_remaining:    r.punches_remaining ?? 0,
      _pt_punches_remaining: r.pt_punches_remaining ?? 0,
      'Membership':          r.membership_type ?? '',
      'Member Until':        r.membership_end_date ?? '',
      _membership_type:      r.membership_type ?? '',
      _membership_end_date:  r.membership_end_date ?? '',
    };
    if (!includeAdminFields) return checkinRow;
    return {
      ...checkinRow,
      _created_at:          r.created_at ?? '',
      _registration_source: r.registration_source ?? 'unknown',
      'DOB':                r.dob,
      'Email':              r.email,
      'Telephone no':       r.telephone,
      'Emergency contact':  r.emergency_contact,
      'Note':               r.note,
      'Waiver form (old)':  r.waiver_form,
      _membership_start_date: r.membership_start_date ?? '',
      // Searchable/sortable text for the column; _referral_codes drives the cell.
      'Referral Codes': (codesByOwner.get(r.id) ?? []).map((c: any) => c.code).join(', '),
      _referral_codes: codesByOwner.get(r.id) ?? [],
    };
  });

  const response = ok({ headers: DISPLAY_HEADERS, rows, total });
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
  } catch (e: any) { return serverError(e?.message ?? String(e)); }
};

/** POST /api/customers — merge CSV into existing records (additive, no deletes) */
export const POST: APIRoute = async ({ request }) => {
  const denied = await adminOnly(request);
  if (denied) return denied;

  try {
  let body: { rows: Record<string, string>[] };
  try { body = await request.json(); }
  catch { return new Response(JSON.stringify({ error: 'Invalid JSON' }), { status: 400 }); }

  const csvRows = body.rows ?? [];
  if (!csvRows.length) return ok({ added: 0, skipped: 0 });

  // Fetch all existing emails and names so we can deduplicate.
  const existing = await fetchAllPages((from, to) =>
    db.from('customers').select('email, full_name').range(from, to)
  );
  if (existing.error) return serverError(existing.error.message);

  const existingEmails = new Set(
    (existing.data ?? [])
      .map((r: any) => (r.email ?? '').trim().toLowerCase())
      .filter(Boolean)
  );
  const existingNames = new Set(
    (existing.data ?? [])
      .map((r: any) => (r.full_name ?? '').trim().toLowerCase())
      .filter(Boolean)
  );

  // Keep only rows not already in the DB (match by email, fall back to name).
  const newRows = csvRows.filter((r) => {
    const email = (r['Email'] ?? '').trim().toLowerCase();
    const name  = (r['Full Name'] ?? '').trim().toLowerCase();
    if (email && email !== 'na' && email !== 'n/a') return !existingEmails.has(email);
    return name ? !existingNames.has(name) : false;
  });

  const skipped = csvRows.length - newRows.length;

  // Insert genuinely new records in batches of 500.
  const BATCH = 500;
  for (let i = 0; i < newRows.length; i += BATCH) {
    const batch = newRows.slice(i, i + BATCH).map((r) => ({
      full_name:         r['Full Name']         ?? '',
      dob:               r['DOB']               ?? '',
      email:             r['Email']             ?? '',
      telephone:         r['Telephone no']      ?? '',
      emergency_contact: r['Emergency contact'] ?? '',
      note:              r['Note']              ?? '',
      waiver_form:       r['Waiver form (old)'] ?? '',
      registration_source: 'import',
    }));
    const { error } = await db.from('customers').insert(batch);
    if (error) return serverError(error.message);
  }

  return ok({ added: newRows.length, skipped });
  } catch (e: any) { return serverError(e?.message ?? String(e)); }
};

/** DELETE /api/customers — wipe all customer records.
 *  Requires body: { "confirm": "DELETE ALL CUSTOMERS" } to prevent accidental wipes. */
export const DELETE: APIRoute = async ({ request }) => {
  const denied = await adminOnly(request);
  if (denied) return denied;

  try {
  let body: { confirm?: string } = {};
  try { body = await request.json(); } catch { /* body is optional */ }
  if (body.confirm !== 'DELETE ALL CUSTOMERS') {
    return new Response(
      JSON.stringify({ error: 'Confirmation required. Send { "confirm": "DELETE ALL CUSTOMERS" }.' }),
      { status: 400, headers: { 'Content-Type': 'application/json' } }
    );
  }
  const { error } = await db
    .from('customers')
    .delete()
    .not('id', 'is', null);
  if (error) return serverError(error.message);
  return ok({ cleared: true });
  } catch (e: any) { return serverError(e?.message ?? String(e)); }
};

/** PUT /api/customers — insert a single new customer */
export const PUT: APIRoute = async ({ request }) => {
  const denied = await adminOnly(request);
  if (denied) return denied;

  try {
  let body: { row: Record<string, string> };
  try { body = await request.json(); }
  catch { return new Response(JSON.stringify({ error: 'Invalid JSON' }), { status: 400 }); }

  const r = body.row ?? {};

  const { data, error } = await db
    .from('customers')
    .insert({
      full_name:            r['Full Name']         ?? '',
      dob:                  r['DOB']               ?? '',
      email:                r['Email']             ?? '',
      telephone:            r['Telephone no']      ?? '',
      emergency_contact:    r['Emergency contact'] ?? '',
      note:                 r['Note']              ?? '',
      waiver_form:          r['Waiver form (old)'] ?? '',
      registration_source:  'staff',
      is_punch_card_holder:  false,
      punches_remaining:     0,
      membership_type:       '',
      membership_start_date: null,
      membership_end_date:   null,
    })
    .select('id, full_name, dob, email, telephone, emergency_contact, note, waiver_form, is_punch_card_holder, punches_remaining, membership_type, membership_start_date, membership_end_date, created_at, registration_source')
    .single();

  if (error) return serverError(error.message);

  const newRow = {
    _id:                    data.id,
    _created_at:            data.created_at ?? '',
    _registration_source:   data.registration_source ?? 'staff',
    'Full Name':            data.full_name,
    'DOB':                  data.dob,
    'Email':                data.email,
    'Telephone no':         data.telephone,
    'Emergency contact':    data.emergency_contact,
    'Note':                 data.note,
    'Waiver form (old)':    data.waiver_form,
    'Punch Card':           'No',
    'Punches':              0,
    _is_punch_card_holder:  false,
    _punches_remaining:     0,
    'Membership':           '',
    'Member Until':         '',
    _membership_type:       '',
    _membership_start_date: '',
    _membership_end_date:   '',
    'Referral Codes':       '',
    _referral_codes:        [],
  };

  return ok({ row: newRow });
  } catch (e: any) { return serverError(e?.message ?? String(e)); }
};
