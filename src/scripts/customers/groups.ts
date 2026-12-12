export interface Customer {
	_id: string;
	_new_registration_order?: number | null;
	'Full Name': string;
	_membership_type?: string;
	_membership_end_date?: string;
	_is_punch_card_holder?: boolean;
	_punches_remaining?: number;
	_pt_punches_remaining?: number;
}

function foldedName(name: string) {
	return name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\u0111\u0110]/g, 'd').toLowerCase();
}

export function customerGroups(customers: Customer[], query = '') {
	const terms = foldedName(query.trim()).split(/\s+/).filter(Boolean);
	const newlyRegistered: Customer[] = [];
	const others: Customer[] = [];
	for (const customer of customers) {
		const words = foldedName(customer['Full Name']).split(/\s+/);
		if (!terms.every((term) => words.some((word) => word.startsWith(term)))) continue;
		(typeof customer._new_registration_order === 'number' ? newlyRegistered : others).push(customer);
	}
	newlyRegistered.sort((first, second) => first._new_registration_order! - second._new_registration_order!);
	others.sort((first, second) => Number(!foldedName(first['Full Name']).startsWith(foldedName(query.trim()))) - Number(!foldedName(second['Full Name']).startsWith(foldedName(query.trim()))) || first['Full Name'].localeCompare(second['Full Name']));
	return { newlyRegistered, others };
}
