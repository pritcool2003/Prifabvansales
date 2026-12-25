import { redirect } from 'next/navigation';

/** Old address, kept so saved links still work. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) { redirect(`/dashboard/invoices/${encodeURIComponent((await params).id)}`); }
