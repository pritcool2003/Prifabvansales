export default function DashboardLoading() {
  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <div className="h-9 w-72 animate-pulse rounded-md bg-white/10" />
        <div className="h-5 w-96 max-w-full animate-pulse rounded-md bg-white/10" />
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="rounded-lg border border-white/10 bg-white/[0.03] p-5">
            <div className="h-4 w-24 animate-pulse rounded bg-white/10" />
            <div className="mt-5 h-8 w-32 animate-pulse rounded bg-white/10" />
            <div className="mt-3 h-3 w-40 animate-pulse rounded bg-white/10" />
          </div>
        ))}
      </div>

      <div className="rounded-lg border border-white/10 bg-white/[0.03] p-5">
        <div className="h-5 w-44 animate-pulse rounded bg-white/10" />
        <div className="mt-5 space-y-3">
          {Array.from({ length: 6 }).map((_, index) => (
            <div key={index} className="h-12 animate-pulse rounded-md bg-white/10" />
          ))}
        </div>
      </div>
    </div>
  );
}
