import { redirect } from 'next/navigation';

/** Old address, kept so saved links still work. */
export default function Page() { redirect('/dashboard/invoices'); }
